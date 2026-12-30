import { describe, expect, it, vi } from 'vitest';
import { SelfbotClient } from '../../src/account/selfbotClient.js';
import { InteractionBus } from '../../src/core/interactionBus.js';
import {
  SingleGuildGuardError,
  UserAccountNotReadyError,
  type IncomingSelfbotMessageEvent,
  type SelfbotDiagnosticEvent,
  type SelfbotTransportClient,
} from '../../src/types/phase2.js';

const OWNER_ID = '610106151060635649';
const SELF_ID = '111111111111111111';
const OTHER_ID = '999999999999999999';
const TARGET_GUILD_ID = '1424000843795136645';
const FOREIGN_GUILD_ID = '222222222222222222';
const USER_TOKEN = 'secret-user-token-987654321';

function createFakeTransport() {
  let readyListeners: Array<() => void> = [];
  let messageListeners: Array<(e: IncomingSelfbotMessageEvent) => void> = [];
  let disconnectListeners: Array<(reason: string) => void> = [];
  let errorListeners: Array<(err: unknown) => void> = [];
  let currentUserId: string | null = null;

  const dmSend = vi.fn(async () => ({ id: 'dm-msg-1' }));
  const openDmChannel = vi.fn(async () => ({ id: 'dm-ch-1', send: dmSend }));
  const destroy = vi.fn();

  const client: SelfbotTransportClient = {
    get userId() {
      return currentUserId;
    },
    login: vi.fn(async () => {
      currentUserId = SELF_ID;
      for (const fn of [...readyListeners]) fn();
    }),
    destroy,
    openDmChannel,
    onReady(listener) {
      readyListeners.push(listener);
      return () => {
        readyListeners = readyListeners.filter((l) => l !== listener);
      };
    },
    onMessageCreate(listener) {
      messageListeners.push(listener);
      return () => {
        messageListeners = messageListeners.filter((l) => l !== listener);
      };
    },
    onDisconnect(listener) {
      disconnectListeners.push(listener);
      return () => {
        disconnectListeners = disconnectListeners.filter((l) => l !== listener);
      };
    },
    onError(listener) {
      errorListeners.push(listener);
      return () => {
        errorListeners = errorListeners.filter((l) => l !== listener);
      };
    },
  };

  return {
    client,
    dmSend,
    openDmChannel,
    destroy,
    emitMessage: (e: IncomingSelfbotMessageEvent) => {
      for (const fn of [...messageListeners]) fn(e);
    },
    emitDisconnect: (reason: string) => {
      for (const fn of [...disconnectListeners]) fn(reason);
    },
    emitError: (err: unknown) => {
      for (const fn of [...errorListeners]) fn(err);
    },
  };
}

describe('SelfbotClient', () => {
  it('manages lifecycle startup, idempotency, guarded calls, shutdown, and restart', async () => {
    const fake = createFakeTransport();
    const bus = new InteractionBus({ ownerUserId: OWNER_ID });
    const diagnostics: SelfbotDiagnosticEvent[] = [];

    const selfbot = new SelfbotClient({
      userToken: USER_TOKEN,
      ownerUserId: OWNER_ID,
      targetGuildId: TARGET_GUILD_ID,
      interactionBus: bus,
      onDiagnostic: (e) => diagnostics.push(e),
      pacingOptions: { sleep: async () => {} },
      clientFactory: () => fake.client,
    });

    expect(selfbot.getReadinessStatus().state).toBe('disconnected');
    expect(JSON.stringify(selfbot)).not.toContain(USER_TOKEN);

    await expect(
      selfbot.executeGuardedServerCall(TARGET_GUILD_ID, 'list', async () => 'ok'),
    ).rejects.toThrow(UserAccountNotReadyError);

    await selfbot.start();
    await selfbot.start(); // idempotent
    expect(selfbot.getReadinessStatus().isReady).toBe(true);
    expect(selfbot.getReadinessStatus().selfUserId).toBe(SELF_ID);

    // Foreign guild blocked BEFORE hitting Discord
    const foreignFn = vi.fn(async () => 'never');
    await expect(
      selfbot.executeGuardedServerCall(FOREIGN_GUILD_ID, 'read', foreignFn),
    ).rejects.toThrow(SingleGuildGuardError);
    expect(foreignFn).not.toHaveBeenCalled();

    // Target guild allowed
    const res = await selfbot.executeGuardedServerCall(
      TARGET_GUILD_ID,
      'read',
      async () => 'guild-ok',
    );
    expect(res).toBe('guild-ok');

    // Unexpected disconnect clears cache & emits sanitized diagnostic with 0 automated DMs
    fake.emitDisconnect(`closed with ${USER_TOKEN}`);
    expect(selfbot.getReadinessStatus().state).toBe('disconnected');
    expect(fake.dmSend).not.toHaveBeenCalled();
    expect(diagnostics[0]?.event).toBe('unexpected_disconnect');
    expect(diagnostics[0]?.message).not.toContain(USER_TOKEN);

    // Restart after shutdown reopens PacingMiddleware cleanly
    await selfbot.start();
    await selfbot.shutdown();
    await selfbot.shutdown(); // idempotent
    expect(selfbot.getReadinessStatus().state).toBe('disconnected');

    await selfbot.start();
    const afterRestart = await selfbot.executeGuardedServerCall(
      TARGET_GUILD_ID,
      'read',
      async () => 'restarted-ok',
    );
    expect(afterRestart).toBe('restarted-ok');
    await selfbot.shutdown();
  });

  it('routes Owner DMs strictly (interaction first, then cancel/enqueue) and ignores non-DM/self/unauthorized/empty', async () => {
    const fake = createFakeTransport();
    const bus = new InteractionBus({ ownerUserId: OWNER_ID, defaultTimeoutMs: 5_000 });
    const onCancelTask = vi.fn();
    const onEnqueueTask = vi.fn();

    const selfbot = new SelfbotClient({
      userToken: USER_TOKEN,
      ownerUserId: OWNER_ID,
      targetGuildId: TARGET_GUILD_ID,
      interactionBus: bus,
      onCancelTask,
      onEnqueueTask,
      pacingOptions: { sleep: async () => {} },
      clientFactory: () => fake.client,
    });

    await selfbot.start();

    expect(
      await selfbot.handleIncomingMessage({
        id: '1',
        channelId: 'c1',
        channelType: 'GUILD_TEXT',
        authorId: OWNER_ID,
        content: 'hello',
      }),
    ).toEqual({ decision: 'ignored_non_dm' });

    expect(
      await selfbot.handleIncomingMessage({
        id: '2',
        channelId: 'dm1',
        channelType: 'DM',
        authorId: SELF_ID,
        content: 'my own dm',
      }),
    ).toEqual({ decision: 'ignored_self' });

    expect(
      await selfbot.handleIncomingMessage({
        id: '3',
        channelId: 'dm1',
        channelType: 'DM',
        authorId: OTHER_ID,
        content: 'intruder',
      }),
    ).toEqual({ decision: 'ignored_unauthorized' });

    expect(
      await selfbot.handleIncomingMessage({
        id: '4',
        channelId: 'dm1',
        channelType: 'DM',
        authorId: OWNER_ID,
        content: '   ',
        hasAttachments: true,
      }),
    ).toEqual({ decision: 'ignored_empty' });

    // Route to pending InteractionBus first
    const waitPromise = bus.waitForOwnerReply({
      taskId: 7,
      mode: 'ask_owner',
      prompt: 'Which category?',
    });
    const routed = await selfbot.handleIncomingMessage({
      id: '5',
      channelId: 'dm1',
      channelType: 'DM',
      authorId: OWNER_ID,
      content: 'Tickets category',
    });
    expect(routed).toEqual({
      decision: 'routed_to_interaction',
      taskId: 7,
      interactionOutcome: 'replied',
    });
    expect(await waitPromise).toMatchObject({
      status: 'replied',
      replyText: 'Tickets category',
      source: 'user_dm',
    });
    expect(onEnqueueTask).not.toHaveBeenCalled();

    // Idle cancel keyword triggers onCancelTask
    const cancelRes = await selfbot.handleIncomingMessage({
      id: '6',
      channelId: 'dm1',
      channelType: 1,
      authorId: OWNER_ID,
      content: ' الغ ',
    });
    expect(cancelRes).toEqual({ decision: 'triggered_cancel' });
    expect(onCancelTask).toHaveBeenCalledWith({
      senderId: OWNER_ID,
      text: 'الغ',
      source: 'user_dm',
    });

    // Idle normal prompt triggers onEnqueueTask
    const enqueueRes = await selfbot.handleIncomingMessage({
      id: '7',
      channelId: 'dm1',
      channelType: 'DM',
      authorId: OWNER_ID,
      content: 'شوف التذاكر',
    });
    expect(enqueueRes).toEqual({ decision: 'enqueued_task' });
    expect(onEnqueueTask).toHaveBeenCalledWith({
      senderId: OWNER_ID,
      text: 'شوف التذاكر',
      source: 'user_dm',
    });

    await selfbot.shutdown();
  });
});
