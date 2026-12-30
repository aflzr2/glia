import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SingleGuildGuard } from '../../src/account/guildGuard.js';
import { BotClient } from '../../src/bot/botClient.js';
import { InteractionBus } from '../../src/core/interactionBus.js';
import { TaskQueue } from '../../src/core/taskQueue.js';
import { MemoryRepository } from '../../src/db/memoryRepository.js';
import { openDatabase, type SqliteDatabase } from '../../src/db/sqlite.js';
import { TaskRepository } from '../../src/db/taskRepository.js';
import { WatcherRepository } from '../../src/db/watcherRepository.js';
import { createGliaRuntime } from '../../src/index.js';
import type { GliaConfig } from '../../src/types/phase1.js';
import type { SelfbotTransportClient } from '../../src/types/phase2.js';
import type {
  BotDirectMessageEvent,
  BotTransportClient,
} from '../../src/types/phase4.js';

const OWNER_ID = '610106151060635649';
const OTHER_ID = '999999999999999999';
const BOT_ID = '888888888888888888';
const TARGET_GUILD_ID = '1424000843795136645';

function createFakeBotTransport() {
  let readyFn: (() => void) | null = null;
  let dmFn: ((e: BotDirectMessageEvent) => void) | null = null;
  const destroy = vi.fn();

  const client: BotTransportClient = {
    get userId() {
      return BOT_ID;
    },
    login: vi.fn(async () => {
      readyFn?.();
    }),
    destroy,
    onReady(fn) {
      readyFn = fn;
      return () => {
        readyFn = null;
      };
    },
    onSlashCommand: () => () => {},
    onButtonInteraction: () => () => {},
    onDirectMessage(fn) {
      dmFn = fn;
      return () => {
        dmFn = null;
      };
    },
    onDisconnect: () => () => {},
    onError: () => () => {},
  };

  return { client, destroy, emitDm: (e: BotDirectMessageEvent) => dmFn?.(e) };
}

function createFakeSelfbotTransport() {
  let readyFn: (() => void) | null = null;
  const sentDms: string[] = [];

  const client: SelfbotTransportClient = {
    get userId() {
      return '111111111111111111';
    },
    login: vi.fn(async () => {
      readyFn?.();
    }),
    destroy: vi.fn(),
    openDmChannel: vi.fn(async () => ({
      id: 'owner-dm',
      send: vi.fn(async (payload) => {
        sentDms.push(payload.content ?? '');
        return { id: `dm-${sentDms.length}` };
      }),
    })),
    onReady(fn) {
      readyFn = fn;
      return () => {
        readyFn = null;
      };
    },
    onMessageCreate: () => () => {},
    onDisconnect: () => () => {},
    onError: () => () => {},
  };

  return { client, sentDms };
}

describe('BotClient & GliaRuntime', () => {
  const openDbs: SqliteDatabase[] = [];

  afterEach(() => {
    while (openDbs.length > 0) {
      openDbs.pop()?.close();
    }
  });

  it('routes Bot DMs strictly from OWNER_USER_ID to InteractionBus first, then cancel/enqueue', async () => {
    const sqlite = openDatabase(':memory:');
    openDbs.push(sqlite);
    const memoryRepository = new MemoryRepository(sqlite.db);
    const taskRepository = new TaskRepository(sqlite.db);
    const watcherRepository = new WatcherRepository(sqlite.db);
    const interactionBus = new InteractionBus({ ownerUserId: OWNER_ID, defaultTimeoutMs: 5_000 });
    const taskQueue = new TaskQueue({
      taskRepository,
      interactionBus,
      executor: async () => ({ summary: 'done' }),
    });

    const fakeBot = createFakeBotTransport();
    const bot = new BotClient({
      botToken: 'bot-secret-123',
      ownerUserId: OWNER_ID,
      targetGuildId: TARGET_GUILD_ID,
      guildGuard: new SingleGuildGuard(TARGET_GUILD_ID),
      taskQueue,
      interactionBus,
      memoryRepository,
      watcherRepository,
      getUserAccountReadiness: () => ({
        state: 'ready',
        isReady: true,
        selfUserId: '111111111111111111',
        targetGuildId: TARGET_GUILD_ID,
        ownerUserId: OWNER_ID,
      }),
      clientFactory: () => fakeBot.client,
    });

    await bot.start();
    expect(bot.getReadinessStatus().isReady).toBe(true);
    expect(JSON.stringify(bot)).not.toContain('bot-secret-123');

    // Unauthorized DM silently ignored
    const unauthReply = vi.fn();
    expect(
      await bot.handleIncomingDirectMessage({
        id: '1',
        channelId: 'dm1',
        isDm: true,
        authorId: OTHER_ID,
        authorIsBot: false,
        content: 'hello',
        replyPlainText: unauthReply,
      }),
    ).toEqual({ decision: 'ignored_unauthorized' });
    expect(unauthReply).not.toHaveBeenCalled();

    // Pending InteractionBus resolved via bot_dm
    const waitP = interactionBus.waitForOwnerReply({
      taskId: 42,
      mode: 'need-approval',
      prompt: 'Approve?',
    });
    const botReplies: string[] = [];
    const routed = await bot.handleIncomingDirectMessage({
      id: '2',
      channelId: 'dm1',
      isDm: true,
      authorId: OWNER_ID,
      authorIsBot: false,
      content: 'اعتمد',
      replyPlainText: async (c) => {
        botReplies.push(c);
      },
    });
    expect(routed).toEqual({
      decision: 'routed_to_interaction',
      taskId: 42,
      interactionOutcome: 'replied',
    });
    expect(await waitP).toMatchObject({
      status: 'replied',
      replyText: 'اعتمد',
      source: 'bot_dm',
    });
    expect(botReplies[0]).toContain('#42');

    // Idle DM enqueues a new task
    const enq = await bot.handleIncomingDirectMessage({
      id: '3',
      channelId: 'dm1',
      isDm: true,
      authorId: OWNER_ID,
      authorIsBot: false,
      content: 'شوف التذاكر',
      replyPlainText: async (c) => {
        botReplies.push(c);
      },
    });
    expect(enq.decision).toBe('enqueued_task');

    await taskQueue.whenIdle();
    await bot.shutdown();
  });

  it('starts GliaRuntime cleanly, delivers fallback Arabic Owner DM, and shuts down idempotently', async () => {
    const fakeSelfbot = createFakeSelfbotTransport();
    const fakeBot = createFakeBotTransport();

    const config: GliaConfig = {
      botToken: 'bot-token-runtime',
      botClientId: '123456789012345678',
      userToken: 'user-token-runtime',
      ownerUserId: OWNER_ID,
      targetGuildId: TARGET_GUILD_ID,
      sqliteDbPath: ':memory:',
      interactionTimeoutMs: 5_000,
      copilotCliPath: 'copilot',
      copilotCliTimeoutMs: 5_000,
      toJSON: () => ({}),
    };

    const runtime = createGliaRuntime({
      config,
      skipCommandRegistration: true,
      pacingOptions: { sleep: async () => {} },
      selfbotClientFactory: () => fakeSelfbot.client,
      botClientFactory: () => fakeBot.client,
      watcherEventSourceFactory: () => ({
        onGuildMessageCreate: () => () => {},
        onGuildChannelCreate: () => () => {},
      }),
      processSpawner: () => {
        const stdout = new PassThrough();
        const stderr = new PassThrough();
        stdout.end('All done cleanly');
        stderr.end();
        return {
          pid: 100,
          stdout,
          stderr,
          exitPromise: Promise.resolve({ code: 0, signal: null }),
          kill: () => true,
        };
      },
    });

    await runtime.start();
    expect(runtime.getState()).toBe('running');
    expect(runtime.watcherListener.isAttached()).toBe(true);

    // Enqueue a task where Copilot didn't call dm_owner -> fallback Arabic DM delivered via User Account
    runtime.taskQueue.enqueue({ prompt: 'test fallback' });
    await runtime.taskQueue.whenIdle();

    expect(fakeSelfbot.sentDms.length).toBe(1);
    expect(fakeSelfbot.sentDms[0]).toContain('تم إكمال المهمة #1');

    await runtime.shutdown();
    await runtime.shutdown(); // idempotent
    expect(runtime.getState()).toBe('stopped');
    expect(runtime.database.isOpen()).toBe(false);
  });
});
