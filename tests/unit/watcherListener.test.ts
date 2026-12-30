import { afterEach, describe, expect, it } from 'vitest';
import { SingleGuildGuard } from '../../src/account/guildGuard.js';
import { OwnerDmSender } from '../../src/account/ownerDmSender.js';
import { PacingMiddleware } from '../../src/account/pacingMiddleware.js';
import { PlainTextGuard } from '../../src/account/plainTextGuard.js';
import {
  WatcherListener,
  evaluateWatcherRule,
  normalizeWatchText,
} from '../../src/account/watcherListener.js';
import { openDatabase, type SqliteDatabase } from '../../src/db/sqlite.js';
import { WatcherRepository } from '../../src/db/watcherRepository.js';
import type {
  WatcherChannelTriggerEvent,
  WatcherEventSource,
  WatcherMessageTriggerEvent,
} from '../../src/types/phase4.js';

const OWNER_ID = '610106151060635649';
const SELF_ID = '111111111111111111';
const TARGET_GUILD_ID = '1424000843795136645';
const FOREIGN_GUILD_ID = '999999999999999999';
const CHANNEL_ID = '1424000843795136700';
const MESSAGE_ID = '1424000843795136800';

describe('WatcherListener', () => {
  const openDbs: SqliteDatabase[] = [];

  afterEach(() => {
    while (openDbs.length > 0) {
      openDbs.pop()?.close();
    }
  });

  function setupHarness() {
    const sqlite = openDatabase(':memory:');
    openDbs.push(sqlite);
    const watcherRepository = new WatcherRepository(sqlite.db);
    const pacing = new PacingMiddleware({ sleep: async () => {} });
    const sentDms: string[] = [];

    const ownerDmSender = new OwnerDmSender({
      ownerUserId: OWNER_ID,
      pacingMiddleware: pacing,
      plainTextGuard: new PlainTextGuard(),
      transport: {
        assertReady: () => {},
        openOwnerDmChannel: async () => ({
          id: 'dm-owner',
          send: async (payload) => {
            sentDms.push(payload.content ?? '');
            return { id: `dm-${sentDms.length}` };
          },
        }),
      },
    });

    let msgListener: ((e: WatcherMessageTriggerEvent) => void) | null = null;
    let chListener: ((e: WatcherChannelTriggerEvent) => void) | null = null;
    const eventSource: WatcherEventSource = {
      onGuildMessageCreate(l) {
        msgListener = l;
        return () => {
          msgListener = null;
        };
      },
      onGuildChannelCreate(l) {
        chListener = l;
        return () => {
          chListener = null;
        };
      },
    };

    const listener = new WatcherListener({
      targetGuildId: TARGET_GUILD_ID,
      guildGuard: new SingleGuildGuard(TARGET_GUILD_ID),
      watcherRepository,
      ownerDmSender,
      eventSource,
      getSelfUserId: () => SELF_ID,
    });

    return {
      listener,
      watcherRepository,
      sentDms,
      getMsgListener: () => msgListener,
      getChListener: () => chListener,
    };
  }

  it('normalizes Arabic/English text and evaluates rules deterministically', () => {
    expect(normalizeWatchText('إشعار تَذكِرَة عاجلة!')).toBe('اشعار تذكره عاجله');

    const msgEvent: WatcherMessageTriggerEvent = {
      kind: 'message_create',
      guildId: TARGET_GUILD_ID,
      channelId: CHANNEL_ID,
      channelName: 'ticket-support',
      parentName: 'Tickets',
      messageId: MESSAGE_ID,
      authorId: '555555555555555555',
      authorUsername: 'alice',
      authorDisplayName: 'Alice',
      content: 'Need urgent help with billing!',
    };

    expect(evaluateWatcherRule('watch urgent billing', msgEvent)).toBe(true);
    expect(evaluateWatcherRule('urgent refund', msgEvent)).toBe(false);
  });

  it('ignores foreign guilds, self-authored messages, and paused watchers', async () => {
    const { listener, watcherRepository, sentDms } = setupHarness();
    const w1 = watcherRepository.create('urgent');
    watcherRepository.setActive(w1.id, false);

    const foreign = await listener.handleEvent({
      kind: 'message_create',
      guildId: FOREIGN_GUILD_ID,
      channelId: CHANNEL_ID,
      channelName: 'general',
      parentName: null,
      messageId: MESSAGE_ID,
      authorId: '555555555555555555',
      authorUsername: 'bob',
      authorDisplayName: 'Bob',
      content: 'urgent!',
    });
    expect(foreign).toEqual({ status: 'ignored_foreign_guild' });

    const selfMsg = await listener.handleEvent({
      kind: 'message_create',
      guildId: TARGET_GUILD_ID,
      channelId: CHANNEL_ID,
      channelName: 'general',
      parentName: null,
      messageId: MESSAGE_ID,
      authorId: SELF_ID,
      authorUsername: 'self',
      authorDisplayName: 'Self',
      content: 'urgent!',
    });
    expect(selfMsg).toEqual({ status: 'ignored_self_author' });

    const pausedRes = await listener.handleEvent({
      kind: 'message_create',
      guildId: TARGET_GUILD_ID,
      channelId: CHANNEL_ID,
      channelName: 'general',
      parentName: null,
      messageId: MESSAGE_ID,
      authorId: '555555555555555555',
      authorUsername: 'bob',
      authorDisplayName: 'Bob',
      content: 'urgent!',
    });
    expect(pausedRes).toEqual({ status: 'no_match', evaluatedCount: 0 });
    expect(sentDms).toHaveLength(0);
  });

  it('consolidates multiple matching watchers into a single plain-text Arabic DM with clickable link', async () => {
    const { listener, watcherRepository, sentDms } = setupHarness();
    const w1 = watcherRepository.create('ticket');
    const w2 = watcherRepository.create('support');

    const res = await listener.handleEvent({
      kind: 'channel_create',
      guildId: TARGET_GUILD_ID,
      channelId: CHANNEL_ID,
      channelName: 'ticket-042',
      parentName: 'Support',
      channelType: 'GUILD_TEXT',
    });

    expect(res.status).toBe('alert_sent');
    if (res.status === 'alert_sent') {
      expect(res.matchedWatcherIds).toEqual([w1.id, w2.id]);
      expect(res.url).toBe(`https://discord.com/channels/${TARGET_GUILD_ID}/${CHANNEL_ID}`);
    }
    expect(sentDms).toHaveLength(1);
    expect(sentDms[0]).toContain('تطابق 2 قواعد');
    expect(sentDms[0]).toContain(`https://discord.com/channels/${TARGET_GUILD_ID}/${CHANNEL_ID}`);
  });

  it('attaches/detaches cleanly and ignores events after detach', async () => {
    const { listener, getMsgListener, getChListener } = setupHarness();
    listener.attach();
    expect(listener.isAttached()).toBe(true);
    expect(getMsgListener()).not.toBeNull();
    expect(getChListener()).not.toBeNull();

    listener.detach();
    expect(listener.isAttached()).toBe(false);
    expect(getMsgListener()).toBeNull();
    expect(getChListener()).toBeNull();

    const afterDetach = await listener.handleEvent({
      kind: 'channel_create',
      guildId: TARGET_GUILD_ID,
      channelId: CHANNEL_ID,
      channelName: 'ticket-999',
      parentName: null,
      channelType: 'GUILD_TEXT',
    });
    expect(afterDetach).toEqual({ status: 'ignored_shutting_down' });
  });
});
