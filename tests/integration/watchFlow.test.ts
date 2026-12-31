import { afterEach, describe, expect, it } from 'vitest';
import { buildWatchButtonCustomId } from '../../src/bot/commands/watchCommand.js';
import {
  assertPlainTextOwnerPayload,
  createIntegrationHarness,
  FOREIGN_GUILD_ID,
  MESSAGE_ID,
  OTHER_ID,
  OWNER_ID,
  SECOND_CHANNEL_ID,
  SELF_ID,
  SUPPORT_CHANNEL_ID,
  TARGET_GUILD_ID,
  USER_TOKEN,
  waitForCondition,
  type IntegrationHarness,
} from './support.js';

async function addWatcher(
  harness: IntegrationHarness,
  rule: string,
): Promise<{ readonly content: string }> {
  const before = harness.ephemeralReplies.length;
  harness.emitSlash({ commandName: 'watch', strings: { rule } });
  await waitForCondition(
    () => harness.ephemeralReplies.length === before + 1,
  );
  const reply = harness.ephemeralReplies[harness.ephemeralReplies.length - 1]!;
  expect(reply.kind).toBe('slash');
  return { content: reply.payload.content };
}

describe('Glia end-to-end watch flows', () => {
  let harness: IntegrationHarness | null = null;

  afterEach(async () => {
    if (harness) {
      await harness.shutdown();
      harness = null;
    }
  });

  it(
    'handles /watch add, Ephemeral list with interactive Pause/Resume/Delete buttons, overflow bounds and owner-only guards',
    async () => {
      const h = createIntegrationHarness({ skipCommandRegistration: true });
      harness = h;
      await h.runtime.start();

      const first = await addWatcher(h, 'urgent');
      expect(first.content).toContain('#1');
      expect(h.runtime.watcherRepository.getById(1)).toMatchObject({
        ruleText: 'urgent',
        isActive: true,
      });

      const second = await addWatcher(h, 'billing');
      expect(second.content).toContain('#2');
      expect(h.runtime.watcherRepository.listAll()).toHaveLength(2);

      // Whitespace-only rule rejected Ephemerally with no new record.
      h.emitSlash({ commandName: 'watch', strings: { rule: '   ' } });
      await waitForCondition(() => h.ephemeralReplies.length === 3);
      expect(h.ephemeralReplies[2]?.payload.content).toContain('غير فارغة');
      expect(h.runtime.watcherRepository.listAll()).toHaveLength(2);

      // List ordered ascending by ID with paired Pause + Delete buttons.
      h.emitSlash({ commandName: 'watch' });
      await waitForCondition(() => h.ephemeralReplies.length === 4);
      const listPayload = h.ephemeralReplies[3]!;
      expect(listPayload.kind).toBe('slash');
      expect(listPayload.payload.content.indexOf('#1')).toBeLessThan(
        listPayload.payload.content.indexOf('#2'),
      );
      expect(listPayload.payload.content.length).toBeLessThanOrEqual(2000);
      expect(listPayload.payload.components).toHaveLength(2);
      expect(listPayload.payload.components?.[0]?.buttons).toEqual([
        {
          customId: buildWatchButtonCustomId('toggle', 1),
          label: 'Pause',
          style: 'secondary',
        },
        {
          customId: buildWatchButtonCustomId('delete', 1),
          label: 'Delete',
          style: 'danger',
        },
      ]);

      // Pause / Resume toggling updates SQLite and Ephemeral view in place.
      h.emitButton({ customId: buildWatchButtonCustomId('toggle', 1) });
      await waitForCondition(() => h.ephemeralReplies.length === 5);
      expect(h.ephemeralReplies[4]?.kind).toBe('button_update');
      expect(h.runtime.watcherRepository.getById(1)?.isActive).toBe(false);
      expect(
        h.ephemeralReplies[4]?.payload.components?.[0]?.buttons[0]?.label,
      ).toBe('Resume');

      h.emitButton({ customId: buildWatchButtonCustomId('toggle', 1) });
      await waitForCondition(() => h.ephemeralReplies.length === 6);
      expect(h.ephemeralReplies[5]?.kind).toBe('button_update');
      expect(h.runtime.watcherRepository.getById(1)?.isActive).toBe(true);
      expect(
        h.ephemeralReplies[5]?.payload.components?.[0]?.buttons[0]?.label,
      ).toBe('Pause');

      // Delete removes watcher #2 and refreshes Ephemeral list.
      h.emitButton({ customId: buildWatchButtonCustomId('delete', 2) });
      await waitForCondition(() => h.ephemeralReplies.length === 7);
      expect(h.ephemeralReplies[6]?.kind).toBe('button_update');
      expect(h.runtime.watcherRepository.getById(2)).toBeNull();
      expect(h.ephemeralReplies[6]?.payload.components).toHaveLength(1);
      expect(h.ephemeralReplies[6]?.payload.content).toContain(
        'تم حذف المراقب #2',
      );
      expect(
        h.ephemeralReplies[6]?.payload.content
          .split('\n')
          .filter((line) => /^#\d+ \[/.test(line)),
      ).toHaveLength(1);

      // Unauthorized button and slash interactions are rejected Ephemerally with zero DB changes.
      const beforeUnauthorized = h.runtime.watcherRepository.listAll().length;
      h.emitButton({
        customId: buildWatchButtonCustomId('toggle', 1),
        userId: OTHER_ID,
      });
      await waitForCondition(() => h.ephemeralReplies.length === 8);
      expect(h.ephemeralReplies[7]?.kind).toBe('button_reply');
      expect(h.ephemeralReplies[7]?.payload.content).toContain('للمالك فقط');
      expect(h.runtime.watcherRepository.getById(1)?.isActive).toBe(true);

      h.emitSlash({ commandName: 'watch', userId: OTHER_ID });
      await waitForCondition(() => h.ephemeralReplies.length === 9);
      expect(h.ephemeralReplies[8]?.kind).toBe('slash');
      expect(h.ephemeralReplies[8]?.payload.content).toContain('للمالك فقط');
      expect(h.runtime.watcherRepository.listAll()).toHaveLength(
        beforeUnauthorized,
      );

      // Stale delete recovers gracefully and refreshes the Ephemeral list.
      h.emitButton({ customId: buildWatchButtonCustomId('delete', 999) });
      await waitForCondition(() => h.ephemeralReplies.length === 10);
      expect(h.ephemeralReplies[9]?.kind).toBe('button_update');
      expect(h.ephemeralReplies[9]?.payload.content).toContain('غير موجود');
      expect(h.runtime.watcherRepository.listAll()).toHaveLength(
        beforeUnauthorized,
      );

      // Overflow keeps <=5 interactive rows and <=2000 characters, with total count.
      for (let i = 1; i <= 5; i += 1) {
        h.runtime.watcherRepository.create(`extra-rule-${i}`);
      }
      expect(h.runtime.watcherRepository.listAll()).toHaveLength(6);

      h.emitSlash({ commandName: 'watch' });
      await waitForCondition(() => h.ephemeralReplies.length === 11);
      const overflowView = h.ephemeralReplies[10]!;
      expect(overflowView.payload.components?.length).toBeLessThanOrEqual(5);
      expect(overflowView.payload.components).toHaveLength(5);
      expect(overflowView.payload.content.length).toBeLessThanOrEqual(2000);
      expect(overflowView.payload.content).toContain('6');

      for (const reply of h.ephemeralReplies) {
        expect(reply.payload.content.length).toBeLessThanOrEqual(2000);
        expect((reply.payload.components ?? []).length).toBeLessThanOrEqual(5);
      }
      expect(h.ownerDmPayloads).toHaveLength(0);
    },
    20_000,
  );

  it(
    'delivers consolidated plain-text Arabic alerts via User Account DM and enforces single-guild, DM, self-author and paused-watcher guards',
    async () => {
      const h = createIntegrationHarness({ skipCommandRegistration: true });
      harness = h;
      await h.runtime.start();

      await addWatcher(h, 'urgent');
      await addWatcher(h, 'billing');
      await addWatcher(h, 'pausedkeyword');

      // Pause watcher #3 via the /watch Ephemeral button.
      const beforePause = h.ephemeralReplies.length;
      h.emitButton({ customId: buildWatchButtonCustomId('toggle', 3) });
      await waitForCondition(
        () => h.ephemeralReplies.length === beforePause + 1,
      );
      expect(h.runtime.watcherRepository.getById(3)?.isActive).toBe(false);

      // A matching target-guild message matching watchers #1 and #2 (and paused #3)
      // must produce ONE consolidated alert and skip the paused watcher.
      h.emitWatcherMessage({
        kind: 'message_create',
        guildId: TARGET_GUILD_ID,
        channelId: SUPPORT_CHANNEL_ID,
        channelName: 'ticket-support',
        parentName: 'Tickets',
        messageId: MESSAGE_ID,
        authorId: '555555555555555555',
        authorUsername: 'alice',
        authorDisplayName: 'Alice',
        content: 'urgent billing issue with pausedkeyword',
      });
      await waitForCondition(() => h.ownerDmPayloads.length === 1);

      const alert = h.ownerDmPayloads[0]!;
      assertPlainTextOwnerPayload(alert.payload);
      expect(alert.recipientUserId).toBe(OWNER_ID);
      expect(alert.payload.content).toContain('تطابق 2 قواعد');
      expect(alert.payload.content).toContain('#1');
      expect(alert.payload.content).toContain('#2');
      expect(alert.payload.content).not.toContain('#3');
      expect(alert.payload.content).not.toContain('- #3:');
      expect(alert.payload.content).toContain(
        `https://discord.com/channels/${TARGET_GUILD_ID}/${SUPPORT_CHANNEL_ID}/${MESSAGE_ID}`,
      );
      expect(h.sentServerMessages).toHaveLength(0);

      // Foreign guild, DM/private (guildId null), and self-authored events are ignored.
      const foreign = await h.runtime.watcherListener.handleEvent({
        kind: 'message_create',
        guildId: FOREIGN_GUILD_ID,
        channelId: SUPPORT_CHANNEL_ID,
        channelName: 'ticket-support',
        parentName: 'Tickets',
        messageId: MESSAGE_ID,
        authorId: '555555555555555555',
        authorUsername: 'alice',
        authorDisplayName: 'Alice',
        content: 'urgent billing',
      });
      expect(foreign).toEqual({ status: 'ignored_foreign_guild' });

      const dm = await h.runtime.watcherListener.handleEvent({
        kind: 'message_create',
        guildId: null,
        channelId: SUPPORT_CHANNEL_ID,
        channelName: 'ticket-support',
        parentName: null,
        messageId: MESSAGE_ID,
        authorId: OWNER_ID,
        authorUsername: 'owner',
        authorDisplayName: 'Owner',
        content: 'urgent billing',
      });
      expect(dm).toEqual({ status: 'ignored_foreign_guild' });

      const selfAuthored = await h.runtime.watcherListener.handleEvent({
        kind: 'message_create',
        guildId: TARGET_GUILD_ID,
        channelId: SUPPORT_CHANNEL_ID,
        channelName: 'ticket-support',
        parentName: null,
        messageId: MESSAGE_ID,
        authorId: SELF_ID,
        authorUsername: 'glia',
        authorDisplayName: 'Glia',
        content: 'urgent billing',
      });
      expect(selfAuthored).toEqual({ status: 'ignored_self_author' });
      expect(h.ownerDmPayloads).toHaveLength(1);

      // Paused watcher skipped until resumed.
      const pausedOnly = await h.runtime.watcherListener.handleEvent({
        kind: 'message_create',
        guildId: TARGET_GUILD_ID,
        channelId: SUPPORT_CHANNEL_ID,
        channelName: 'ticket-support',
        parentName: null,
        messageId: MESSAGE_ID,
        authorId: '555555555555555555',
        authorUsername: 'alice',
        authorDisplayName: 'Alice',
        content: 'pausedkeyword',
      });
      expect(pausedOnly).toMatchObject({ status: 'no_match' });
      expect(h.ownerDmPayloads).toHaveLength(1);

      const beforeResume = h.ephemeralReplies.length;
      h.emitButton({ customId: buildWatchButtonCustomId('toggle', 3) });
      await waitForCondition(
        () => h.ephemeralReplies.length === beforeResume + 1,
      );
      expect(h.runtime.watcherRepository.getById(3)?.isActive).toBe(true);

      h.emitWatcherMessage({
        kind: 'message_create',
        guildId: TARGET_GUILD_ID,
        channelId: SUPPORT_CHANNEL_ID,
        channelName: 'ticket-support',
        parentName: null,
        messageId: MESSAGE_ID,
        authorId: '555555555555555555',
        authorUsername: 'alice',
        authorDisplayName: 'Alice',
        content: 'pausedkeyword now active',
      });
      await waitForCondition(() => h.ownerDmPayloads.length === 2);
      assertPlainTextOwnerPayload(h.ownerDmPayloads[1]!.payload);
      expect(h.ownerDmPayloads[1]!.payload.content).toContain('#3');

      // Channel creation event delivers channel link alert.
      h.emitWatcherChannel({
        kind: 'channel_create',
        guildId: TARGET_GUILD_ID,
        channelId: SECOND_CHANNEL_ID,
        channelName: 'urgent-ticket',
        parentName: 'Support',
        channelType: 'GUILD_TEXT',
      });
      await waitForCondition(() => h.ownerDmPayloads.length === 3);
      const channelAlert = h.ownerDmPayloads[2]!;
      assertPlainTextOwnerPayload(channelAlert.payload);
      expect(channelAlert.payload.content).toContain('#1');
      expect(channelAlert.payload.content).toContain(
        `https://discord.com/channels/${TARGET_GUILD_ID}/${SECOND_CHANNEL_ID}`,
      );

      // Delivery failure emits a redacted outcome without crashing or sending health DMs.
      h.setOwnerDmFailure(true);
      const failedAlert = await h.runtime.watcherListener.handleEvent({
        kind: 'message_create',
        guildId: TARGET_GUILD_ID,
        channelId: SUPPORT_CHANNEL_ID,
        channelName: 'ticket-support',
        parentName: null,
        messageId: MESSAGE_ID,
        authorId: '555555555555555555',
        authorUsername: 'alice',
        authorDisplayName: 'Alice',
        content: 'urgent delivery failure check',
      });
      expect(failedAlert.status).toBe('alert_failed');
      if (failedAlert.status === 'alert_failed') {
        expect(failedAlert.errorMessage).toContain('[REDACTED]');
        expect(failedAlert.errorMessage).not.toContain(USER_TOKEN);
      }
      expect(h.ownerDmPayloads).toHaveLength(3);
      h.setOwnerDmFailure(false);

      h.emitWatcherMessage({
        kind: 'message_create',
        guildId: TARGET_GUILD_ID,
        channelId: SUPPORT_CHANNEL_ID,
        channelName: 'ticket-support',
        parentName: null,
        messageId: MESSAGE_ID,
        authorId: '555555555555555555',
        authorUsername: 'alice',
        authorDisplayName: 'Alice',
        content: 'urgent after recovery',
      });
      await waitForCondition(() => h.ownerDmPayloads.length === 4);
      assertPlainTextOwnerPayload(h.ownerDmPayloads[3]!.payload);
      expect(h.ownerDmPayloads[3]!.payload.content).toContain('#1');

      for (const dmPayload of h.ownerDmPayloads) {
        assertPlainTextOwnerPayload(dmPayload.payload);
        expect(JSON.stringify(dmPayload.payload)).not.toContain(USER_TOKEN);
      }
    },
    20_000,
  );
});
