import { describe, expect, it, vi } from 'vitest';
import { SingleGuildGuard } from '../../src/account/guildGuard.js';
import { PacingMiddleware } from '../../src/account/pacingMiddleware.js';
import { PlainTextGuard } from '../../src/account/plainTextGuard.js';
import {
  ServerActions,
  type ServerActionsTransport,
} from '../../src/account/serverActions.js';
import { ValidationError } from '../../src/types/phase1.js';
import {
  PlainTextGuardError,
  SingleGuildGuardError,
  UserAccountNotReadyError,
} from '../../src/types/phase2.js';
import {
  type ChannelInfo,
  type ChannelSummary,
  type MemberInfo,
  type MessageSnapshot,
  type ResolvedChannelGuild,
  type ServerManageChannelResult,
} from '../../src/types/phase3.js';

const GUILD_ID = '1424000843795136645';
const FOREIGN_GUILD_ID = '222222222222222222';
const CHANNEL_ID = '1424000843795136646';
const FOREIGN_CHANNEL_ID = '222222222222222223';
const PARENT_ID = '1424000843795136647';
const MESSAGE_ID = '1424000843795136648';
const USER_ID = '1424000843795136649';
const BOT_ID = '1424000843795136650';
const ROLE_ID = '1424000843795136651';
const SELF_ID = '1424000843795136652';
const OTHER_ID = '1424000843795136653';

const resolvedChannel: ResolvedChannelGuild = {
  id: CHANNEL_ID,
  guildId: GUILD_ID,
  type: 'text',
};

const channelSummary: ChannelSummary = {
  id: CHANNEL_ID,
  name: 'general',
  type: 'text',
  parentId: PARENT_ID,
  parentName: 'Community',
  archived: false,
  locked: false,
  url: `https://discord.com/channels/${GUILD_ID}/${CHANNEL_ID}`,
};

const channelInfo: ChannelInfo = {
  ...channelSummary,
  topic: 'General chat',
  position: 1,
  memberCount: 12,
  createdAt: '2025-01-01T00:00:00.000Z',
};

const memberInfo: MemberInfo = {
  id: USER_ID,
  username: 'glia',
  displayName: 'Glia',
  nickname: 'Copilot',
  bot: false,
  joinedAt: '2025-01-01T00:00:00.000Z',
  roleIds: [ROLE_ID],
  roleNames: ['Member'],
};

const messageSnapshot: MessageSnapshot = {
  id: MESSAGE_ID,
  channelId: CHANNEL_ID,
  guildId: GUILD_ID,
  url: `https://discord.com/channels/${GUILD_ID}/${CHANNEL_ID}/${MESSAGE_ID}`,
  createdAt: '2025-01-01T00:00:00.000Z',
  editedAt: null,
  author: {
    id: USER_ID,
    username: 'glia',
    displayName: 'Glia',
    bot: false,
  },
  content: 'hello',
  embeds: [],
  components: [],
  attachmentCount: 1,
  attachments: [
    { filename: 'notes.txt', contentType: 'text/plain', sizeBytes: 10 },
  ],
};

function createTransport(
  overrides: Partial<ServerActionsTransport> = {},
): ServerActionsTransport {
  return {
    resolveChannelGuild: vi.fn(async (channelId: string) =>
      channelId === FOREIGN_CHANNEL_ID
        ? { id: channelId, guildId: FOREIGN_GUILD_ID, type: 'text' }
        : channelId === PARENT_ID
          ? { id: PARENT_ID, guildId: GUILD_ID, type: 'category' }
          : channelId === CHANNEL_ID
            ? resolvedChannel
            : null,
    ),
    listChannels: vi.fn(async () => [channelSummary]),
    readMessages: vi.fn(async () => [messageSnapshot]),
    searchMessages: vi.fn(async () => ({
      totalMatched: 1,
      messages: [messageSnapshot],
    })),
    getChannelInfo: vi.fn(async () => channelInfo),
    getMemberInfo: vi.fn(async () => memberInfo),
    sendMessage: vi.fn(async () => ({ id: MESSAGE_ID })),
    replyMessage: vi.fn(async () => ({ id: '1424000843795136654' })),
    getMessageAuthorId: vi.fn(async () => SELF_ID),
    editMessage: vi.fn(async () => ({
      id: MESSAGE_ID,
      editedAt: '2025-01-01T00:01:00.000Z',
    })),
    deleteMessage: vi.fn(async () => undefined),
    addReaction: vi.fn(async () => undefined),
    getMessageComponents: vi.fn(async () => [
      {
        kind: 'button',
        rowIndex: 0,
        componentIndex: 0,
        customId: 'approve',
        label: 'Approve',
        style: 'primary',
        disabled: false,
        url: null,
      },
      {
        kind: 'select_menu',
        rowIndex: 0,
        componentIndex: 1,
        customId: 'priority',
        menuType: 'string',
        placeholder: null,
        minValues: 1,
        maxValues: 2,
        disabled: false,
        options: [
          { label: 'Low', value: 'low', description: null, default: false },
          { label: 'High', value: 'high', description: null, default: false },
        ],
      },
    ]),
    clickButton: vi.fn(async () => undefined),
    selectMenu: vi.fn(async () => undefined),
    sendSlashCommand: vi.fn(async () => undefined),
    manageChannel: vi.fn(async (_guildId, input) => ({
      action: input.action,
      guildId: GUILD_ID,
      channelId: input.action === 'create' ? '1424000843795136655' : input.channelId,
      name: input.action === 'create' || input.action === 'rename' ? input.name : null,
      parentId: input.action === 'create' || input.action === 'move_category'
        ? input.parentId ?? PARENT_ID
        : null,
      archived:
        input.action === 'archive'
          ? true
          : input.action === 'unarchive'
            ? false
            : null,
      locked:
        input.action === 'lock'
          ? true
          : input.action === 'unlock'
            ? false
            : null,
      deleted: input.action === 'delete',
      url: `https://discord.com/channels/${GUILD_ID}/${CHANNEL_ID}`,
    } satisfies ServerManageChannelResult)),
    manageRoles: vi.fn(async () => undefined),
    ...overrides,
  };
}

function createHarness(
  transportOverrides: Partial<ServerActionsTransport> = {},
  assertReady: () => void = () => undefined,
) {
  let time = 0;
  const pacing = new PacingMiddleware({
    now: () => time,
    random: () => 0,
    sleep: async (ms) => {
      time += ms;
    },
  });
  const transport = createTransport(transportOverrides);
  const actions = new ServerActions({
    guildGuard: new SingleGuildGuard(GUILD_ID),
    pacingMiddleware: pacing,
    plainTextGuard: new PlainTextGuard(),
    transport,
    assertReady,
    getSelfUserId: () => SELF_ID,
    secretsToRedact: ['USER_TOKEN', 'BOT_TOKEN'],
  });
  return { actions, pacing, transport };
}

describe('ServerActions', () => {
  describe('read-only operations', () => {
    it('listChannels caches normal and archived keys independently', async () => {
      const { actions, transport, pacing } = createHarness();
      await expect(actions.listChannels()).resolves.toEqual({
        guildId: GUILD_ID,
        channels: [channelSummary],
      });
      await actions.listChannels();
      expect(transport.listChannels).toHaveBeenCalledTimes(1);

      await actions.listChannels({ includeArchivedThreads: true });
      await actions.listChannels({ includeArchivedThreads: true });
      expect(transport.listChannels).toHaveBeenCalledTimes(2);
      expect(pacing.getCacheSize()).toBe(2);
    });

    it('readMessages supports text-only snapshots, default pagination, and empty results', async () => {
      const { actions, transport } = createHarness({
        readMessages: vi.fn(async () => []),
      });
      await expect(actions.readMessages({ channelId: CHANNEL_ID })).resolves.toMatchObject({
        guildId: GUILD_ID,
        channelId: CHANNEL_ID,
        messages: [],
      });
      expect(transport.readMessages).toHaveBeenCalledWith(
        GUILD_ID,
        CHANNEL_ID,
        { limit: 25, before: undefined, after: undefined, around: undefined },
        expect.any(AbortSignal),
      );
      await expect(
        actions.readMessages({
          channelId: CHANNEL_ID,
          before: MESSAGE_ID,
          after: '1424000843795136656',
        }),
      ).rejects.toBeInstanceOf(ValidationError);
    });

    it('searchMessages validates and forwards all supported filters', async () => {
      const { actions, transport } = createHarness();
      await expect(
        actions.searchMessages({
          query: '  hello  ',
          channelId: CHANNEL_ID,
          authorId: USER_ID,
          limit: 10,
        }),
      ).resolves.toMatchObject({
        guildId: GUILD_ID,
        query: 'hello',
        totalMatched: 1,
        messages: [messageSnapshot],
      });
      expect(transport.searchMessages).toHaveBeenCalledWith(
        GUILD_ID,
        { query: 'hello', channelId: CHANNEL_ID, authorId: USER_ID, limit: 10 },
        expect.any(AbortSignal),
      );

      vi.mocked(transport.searchMessages).mockResolvedValueOnce({
        totalMatched: 0,
        messages: [],
      });
      await expect(actions.searchMessages({ query: 'missing' })).resolves.toMatchObject({
        totalMatched: 0,
        messages: [],
      });
    });

    it('getChannelInfo returns channel details and reports missing channels', async () => {
      const success = createHarness();
      await expect(
        success.actions.getChannelInfo({ channelId: CHANNEL_ID }),
      ).resolves.toEqual(channelInfo);
      expect(success.transport.getChannelInfo).toHaveBeenCalledOnce();

      const { actions, transport } = createHarness({
        getChannelInfo: vi.fn(async () => null),
      });
      await expect(
        actions.getChannelInfo({ channelId: CHANNEL_ID }),
      ).rejects.toMatchObject({
        name: 'ServerActionError',
        code: 'channel_not_found',
      });
      expect(transport.getChannelInfo).toHaveBeenCalledOnce();
    });

    it('getMemberInfo returns members and reports not-found', async () => {
      const { actions } = createHarness();
      await expect(actions.getMemberInfo({ userId: USER_ID })).resolves.toEqual(memberInfo);
      const missing = createHarness({
        getMemberInfo: vi.fn(async () => null),
      });
      await expect(
        missing.actions.getMemberInfo({ userId: USER_ID }),
      ).rejects.toMatchObject({
        name: 'ServerActionError',
        code: 'member_not_found',
      });
    });
  });

  describe('mutating and interactive operations', () => {
    it('sendMessage sends plain text and replies use the routed message', async () => {
      const { actions, transport } = createHarness();
      await expect(
        actions.sendMessage({ channelId: CHANNEL_ID, content: 'hello' }),
      ).resolves.toMatchObject({ guildId: GUILD_ID, messageId: MESSAGE_ID });
      expect(transport.sendMessage).toHaveBeenCalledWith(
        GUILD_ID,
        CHANNEL_ID,
        { content: 'hello' },
        expect.any(AbortSignal),
      );
      await expect(
        actions.replyMessage({
          channelId: CHANNEL_ID,
          messageId: MESSAGE_ID,
          content: 'answer',
        }),
      ).resolves.toMatchObject({
        repliedToMessageId: MESSAGE_ID,
        messageId: '1424000843795136654',
      });
      expect(transport.replyMessage).toHaveBeenCalledWith(
        GUILD_ID,
        CHANNEL_ID,
        { content: 'answer', replyToMessageId: MESSAGE_ID },
        expect.any(AbortSignal),
      );
    });

    it('editMessage edits own messages and rejects another author', async () => {
      const own = createHarness();
      await expect(
        own.actions.editMessage({
          channelId: CHANNEL_ID,
          messageId: MESSAGE_ID,
          content: 'updated',
        }),
      ).resolves.toMatchObject({ messageId: MESSAGE_ID, editedAt: expect.any(String) });
      expect(own.transport.editMessage).toHaveBeenCalledOnce();

      const foreignAuthor = createHarness({
        getMessageAuthorId: vi.fn(async () => OTHER_ID),
      });
      await expect(
        foreignAuthor.actions.editMessage({
          channelId: CHANNEL_ID,
          messageId: MESSAGE_ID,
          content: 'updated',
        }),
      ).rejects.toMatchObject({
        name: 'ServerActionError',
        code: 'not_message_author',
      });
      expect(foreignAuthor.transport.editMessage).not.toHaveBeenCalled();
    });

    it('deleteMessages paces every ID and rejects malformed batches', async () => {
      const { actions, transport } = createHarness();
      await expect(
        actions.deleteMessages({
          channelId: CHANNEL_ID,
          messageIds: [MESSAGE_ID, '1424000843795136656'],
        }),
      ).resolves.toMatchObject({ deletedCount: 2 });
      expect(transport.deleteMessage).toHaveBeenCalledTimes(2);

      await expect(
        actions.deleteMessages({ channelId: CHANNEL_ID, messageIds: [] }),
      ).rejects.toBeInstanceOf(ValidationError);
      await expect(
        actions.deleteMessages({
          channelId: CHANNEL_ID,
          messageIds: [MESSAGE_ID, MESSAGE_ID],
        }),
      ).rejects.toBeInstanceOf(ValidationError);
      await expect(
        actions.deleteMessages({
          channelId: CHANNEL_ID,
          messageIds: Array.from({ length: 51 }, (_, i) =>
            String(1424000843795136657n + BigInt(i)),
          ),
        }),
      ).rejects.toBeInstanceOf(ValidationError);
    });

    it('addReaction submits a paced reaction', async () => {
      const { actions, transport } = createHarness();
      await expect(
        actions.addReaction({
          channelId: CHANNEL_ID,
          messageId: MESSAGE_ID,
          emoji: ' 👍 ',
        }),
      ).resolves.toMatchObject({ emoji: '👍' });
      expect(transport.addReaction).toHaveBeenCalledWith(
        GUILD_ID,
        CHANNEL_ID,
        MESSAGE_ID,
        '👍',
        expect.any(AbortSignal),
      );
    });

    it('clickButton supports customId, label, and row/component indexes', async () => {
      const { actions, transport } = createHarness();
      await expect(
        actions.clickButton({
          channelId: CHANNEL_ID,
          messageId: MESSAGE_ID,
          customId: 'approve',
        }),
      ).resolves.toMatchObject({ submitted: true, customId: 'approve' });
      await expect(
        actions.clickButton({
          channelId: CHANNEL_ID,
          messageId: MESSAGE_ID,
          label: 'Approve',
        }),
      ).resolves.toMatchObject({ submitted: true, label: 'Approve' });
      await expect(
        actions.clickButton({
          channelId: CHANNEL_ID,
          messageId: MESSAGE_ID,
          rowIndex: 0,
          buttonIndex: 0,
        }),
      ).resolves.toMatchObject({ submitted: true });
      expect(transport.clickButton).toHaveBeenCalledTimes(3);
    });

    it('clickButton rejects missing selectors/components and disabled buttons', async () => {
      const { actions } = createHarness();
      await expect(
        actions.clickButton({ channelId: CHANNEL_ID, messageId: MESSAGE_ID }),
      ).rejects.toBeInstanceOf(ValidationError);
      await expect(
        actions.clickButton({
          channelId: CHANNEL_ID,
          messageId: MESSAGE_ID,
          customId: 'missing',
        }),
      ).rejects.toMatchObject({ code: 'component_not_found' });

      const disabled = createHarness({
        getMessageComponents: vi.fn(async () => [
          {
            kind: 'button',
            rowIndex: 0,
            componentIndex: 0,
            customId: 'approve',
            label: 'Approve',
            style: 'primary',
            disabled: true,
            url: null,
          },
        ]),
      });
      await expect(
        disabled.actions.clickButton({
          channelId: CHANNEL_ID,
          messageId: MESSAGE_ID,
          customId: 'approve',
        }),
      ).rejects.toMatchObject({ code: 'component_disabled' });
      expect(disabled.transport.clickButton).not.toHaveBeenCalled();
    });

    it('selectMenu validates values and submits valid selections', async () => {
      const { actions, transport } = createHarness();
      await expect(
        actions.selectMenu({
          channelId: CHANNEL_ID,
          messageId: MESSAGE_ID,
          customId: 'priority',
          values: ['low', 'high'],
        }),
      ).resolves.toMatchObject({
        submitted: true,
        customId: 'priority',
        selectedValues: ['low', 'high'],
      });
      expect(transport.selectMenu).toHaveBeenCalledOnce();

      await expect(
        actions.selectMenu({
          channelId: CHANNEL_ID,
          messageId: MESSAGE_ID,
          customId: 'priority',
          values: ['unknown'],
        }),
      ).rejects.toMatchObject({ code: 'invalid_select_values' });
      await expect(
        actions.selectMenu({
          channelId: CHANNEL_ID,
          messageId: MESSAGE_ID,
          customId: 'priority',
          values: [],
        }),
      ).rejects.toBeInstanceOf(ValidationError);
    });

    it('selectMenu rejects missing menus and disabled menus', async () => {
      const { actions } = createHarness();
      await expect(
        actions.selectMenu({
          channelId: CHANNEL_ID,
          messageId: MESSAGE_ID,
          customId: 'missing',
          values: ['low'],
        }),
      ).rejects.toMatchObject({ code: 'component_not_found' });

      const disabled = createHarness({
        getMessageComponents: vi.fn(async () => [
          {
            kind: 'select_menu',
            rowIndex: 0,
            componentIndex: 0,
            customId: 'priority',
            menuType: 'string',
            placeholder: null,
            minValues: 1,
            maxValues: 2,
            disabled: true,
            options: [{ label: 'Low', value: 'low', description: null, default: false }],
          },
        ]),
      });
      await expect(
        disabled.actions.selectMenu({
          channelId: CHANNEL_ID,
          messageId: MESSAGE_ID,
          customId: 'priority',
          values: ['low'],
        }),
      ).rejects.toMatchObject({ code: 'component_disabled' });
    });

    it('sendSlashCommand strips a leading slash and returns atomically', async () => {
      const { actions, transport } = createHarness();
      await expect(
        actions.sendSlashCommand({
          channelId: CHANNEL_ID,
          botUserId: BOT_ID,
          commandName: '/ping',
          args: ['now', 1, true],
        }),
      ).resolves.toMatchObject({
        commandName: 'ping',
        args: ['now', 1, true],
        submitted: true,
      });
      expect(transport.sendSlashCommand).toHaveBeenCalledWith(
        GUILD_ID,
        CHANNEL_ID,
        BOT_ID,
        'ping',
        ['now', 1, true],
        expect.any(AbortSignal),
      );
    });

    it('manageChannel supports every action and invalidates list caches', async () => {
      const cases = [
        { action: 'create', name: 'new-channel', channelType: 'text' as const },
        { action: 'rename', channelId: CHANNEL_ID, name: 'renamed' },
        { action: 'archive', channelId: CHANNEL_ID },
        { action: 'unarchive', channelId: CHANNEL_ID },
        { action: 'lock', channelId: CHANNEL_ID },
        { action: 'unlock', channelId: CHANNEL_ID },
        { action: 'move_category', channelId: CHANNEL_ID, parentId: PARENT_ID },
        { action: 'delete', channelId: CHANNEL_ID },
      ] as const;

      for (const input of cases) {
        const { actions, pacing } = createHarness();
        await pacing.getCachedOrFetch(`${GUILD_ID}:channels:list`, async () => [channelSummary]);
        await pacing.getCachedOrFetch(`${GUILD_ID}:channels:list:archived`, async () => [channelSummary]);
        if (input.action === 'delete') {
          await pacing.getCachedOrFetch(`channel-guild:${CHANNEL_ID}`, async () => resolvedChannel);
        }
        await expect(actions.manageChannel(input)).resolves.toMatchObject({
          action: input.action,
          guildId: GUILD_ID,
        });
        expect(pacing.getCacheSize()).toBe(0);
      }
    });

    it('manageChannel validates a parent category in the target guild', async () => {
      const { actions, transport } = createHarness({
        resolveChannelGuild: vi.fn(async (channelId: string) =>
          channelId === FOREIGN_CHANNEL_ID
            ? { id: channelId, guildId: FOREIGN_GUILD_ID, type: 'category' }
            : resolvedChannel,
        ),
      });
      await expect(
        actions.manageChannel({
          action: 'move_category',
          channelId: CHANNEL_ID,
          parentId: FOREIGN_CHANNEL_ID,
        }),
      ).rejects.toBeInstanceOf(SingleGuildGuardError);
      expect(transport.manageChannel).not.toHaveBeenCalled();
    });

    it('manageRoles adds and removes roles', async () => {
      const { actions, transport } = createHarness();
      await expect(
        actions.manageRoles({
          action: 'add',
          userId: USER_ID,
          roleId: ROLE_ID,
          reason: 'Member',
        }),
      ).resolves.toEqual({
        action: 'add',
        guildId: GUILD_ID,
        userId: USER_ID,
        roleId: ROLE_ID,
        applied: true,
      });
      await expect(
        actions.manageRoles({ action: 'remove', userId: USER_ID, roleId: ROLE_ID }),
      ).resolves.toMatchObject({ action: 'remove', applied: true });
      expect(transport.manageRoles).toHaveBeenCalledTimes(2);
    });
  });

  describe('structural guards', () => {
    it('rejects foreign guildId and foreign channel resolution without Discord calls', async () => {
      const { actions, transport } = createHarness();
      await expect(
        actions.sendMessage({
          guildId: FOREIGN_GUILD_ID,
          channelId: CHANNEL_ID,
          content: 'hello',
        }),
      ).rejects.toBeInstanceOf(SingleGuildGuardError);
      expect(transport.resolveChannelGuild).not.toHaveBeenCalled();
      expect(transport.sendMessage).not.toHaveBeenCalled();

      await expect(
        actions.readMessages({ channelId: FOREIGN_CHANNEL_ID }),
      ).rejects.toBeInstanceOf(SingleGuildGuardError);
      expect(transport.readMessages).not.toHaveBeenCalled();
    });

    it.each([
      ['sendMessage', (actions: ServerActions) =>
        actions.sendMessage({ channelId: CHANNEL_ID, content: 'hello', attachments: [{ filename: 'x.txt' }] })],
      ['replyMessage', (actions: ServerActions) =>
        actions.replyMessage({ channelId: CHANNEL_ID, messageId: MESSAGE_ID, content: 'hello', attachments: [{ filename: 'x.md' }] })],
      ['editMessage', (actions: ServerActions) =>
        actions.editMessage({ channelId: CHANNEL_ID, messageId: MESSAGE_ID, content: 'hello', attachments: [{ filename: 'x.txt' }] })],
    ])('rejects attachments on %s', async (_name, invoke) => {
      const { actions, transport } = createHarness();
      await expect(invoke(actions)).rejects.toMatchObject({
        name: 'PlainTextGuardError',
        reason: 'rich_field_forbidden',
        offendingFields: ['attachments'],
      });
      expect(transport.sendMessage).not.toHaveBeenCalled();
      expect(transport.replyMessage).not.toHaveBeenCalled();
      expect(transport.editMessage).not.toHaveBeenCalled();
    });

    it.each([
      ['sendMessage', (actions: ServerActions) =>
        actions.sendMessage({ channelId: CHANNEL_ID, content: 'hello', embeds: [{}] })],
      ['replyMessage', (actions: ServerActions) =>
        actions.replyMessage({ channelId: CHANNEL_ID, messageId: MESSAGE_ID, content: 'hello', components: [{}] })],
      ['editMessage', (actions: ServerActions) =>
        actions.editMessage({ channelId: CHANNEL_ID, messageId: MESSAGE_ID, content: 'hello', stickers: ['x'] })],
    ])('rejects rich fields on %s', async (_name, invoke) => {
      const { actions } = createHarness();
      await expect(invoke(actions)).rejects.toBeInstanceOf(PlainTextGuardError);
    });

    it('propagates UserAccountNotReadyError before Discord calls', async () => {
      const readyError = new UserAccountNotReadyError('disconnected');
      const { actions, transport } = createHarness(
        {},
        () => {
          throw readyError;
        },
      );
      await expect(
        actions.sendMessage({ channelId: CHANNEL_ID, content: 'hello' }),
      ).rejects.toBe(readyError);
      expect(transport.resolveChannelGuild).not.toHaveBeenCalled();
      expect(transport.sendMessage).not.toHaveBeenCalled();
    });

    it('redacts configured secrets in wrapped transport errors', async () => {
      const { actions } = createHarness({
        sendMessage: vi.fn(async () => {
          throw new Error('failed with USER_TOKEN and BOT_TOKEN');
        }),
      });
      await expect(
        actions.sendMessage({ channelId: CHANNEL_ID, content: 'hello' }),
      ).rejects.toMatchObject({
        message: 'failed with [REDACTED] and [REDACTED]',
      });
    });
  });
});
