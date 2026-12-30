import { z } from 'zod';
import type { ServerActions } from '../../account/serverActions.js';
import { DISCORD_SNOWFLAKE_REGEX, type TaskEntityRef } from '../../types/phase1.js';
import type {
  ServerManageChannelInput,
  ServerManageChannelType,
} from '../../types/phase3.js';
import type { McpToolRegistrar } from '../mcpServer.js';

const SNOWFLAKE = z.string().trim().regex(DISCORD_SNOWFLAKE_REGEX);

function serverDesc(targetGuildId: string, summary: string): string {
  return `${summary} [Single-Guild Lock: strictly guild ${targetGuildId} only. Mandatory Dual-Language Rule: any text posted inside the server MUST be natural, casual English even when the owner's prompt is in Arabic. Plain text only — zero embeds or buttons.]`;
}

export function registerServerTools(
  registrar: McpToolRegistrar,
  serverActions: ServerActions,
  targetGuildId: string,
): void {
  // 1. server_list_channels
  registrar.register({
    name: 'server_list_channels',
    category: 'server_read',
    description: serverDesc(
      targetGuildId,
      'List channels, categories, and threads in the locked target guild (TTL cached).',
    ),
    inputSchema: {
      includeArchivedThreads: z.boolean().optional(),
      guildId: SNOWFLAKE.optional(),
    },
    handler: async (args, session) => {
      const data = await serverActions.listChannels(
        {
          includeArchivedThreads: args.includeArchivedThreads as boolean | undefined,
          guildId: args.guildId as string | undefined,
        },
        { signal: session.executionContext.signal },
      );
      const refs: TaskEntityRef[] = data.channels.slice(0, 10).map((c) => ({
        type: 'channel',
        id: c.id,
        label: c.name || c.id,
      }));
      return { data, entityRefs: refs };
    },
  });

  // 2. server_read_messages
  registrar.register({
    name: 'server_read_messages',
    category: 'server_read',
    description: serverDesc(
      targetGuildId,
      'Read recent messages in a channel (text-only with clickable links, timestamps, embed summaries, and button/select-menu metadata).',
    ),
    inputSchema: {
      channelId: SNOWFLAKE,
      limit: z.number().int().min(1).max(100).optional(),
      before: SNOWFLAKE.optional(),
      after: SNOWFLAKE.optional(),
      around: SNOWFLAKE.optional(),
      guildId: SNOWFLAKE.optional(),
    },
    handler: async (args, session) => {
      const data = await serverActions.readMessages(
        {
          channelId: args.channelId as string,
          limit: args.limit as number | undefined,
          before: args.before as string | undefined,
          after: args.after as string | undefined,
          around: args.around as string | undefined,
          guildId: args.guildId as string | undefined,
        },
        { signal: session.executionContext.signal },
      );
      const refs: TaskEntityRef[] = [
        { type: 'channel', id: data.channelId, label: data.channelId },
        ...data.messages.slice(0, 10).map(
          (m): TaskEntityRef => ({
            type: 'message',
            id: m.id,
            channelId: m.channelId,
            label: (m.content || m.author.displayName || m.id).slice(0, 120),
          }),
        ),
      ];
      return { data, entityRefs: refs };
    },
  });

  // 3. server_search_messages
  registrar.register({
    name: 'server_search_messages',
    category: 'server_read',
    description: serverDesc(
      targetGuildId,
      'Search text messages in the locked target guild or a specific channel.',
    ),
    inputSchema: {
      query: z.string().trim().min(1).max(200),
      channelId: SNOWFLAKE.optional(),
      authorId: SNOWFLAKE.optional(),
      limit: z.number().int().min(1).max(100).optional(),
      guildId: SNOWFLAKE.optional(),
    },
    handler: async (args, session) => {
      const data = await serverActions.searchMessages(
        {
          query: args.query as string,
          channelId: args.channelId as string | undefined,
          authorId: args.authorId as string | undefined,
          limit: args.limit as number | undefined,
          guildId: args.guildId as string | undefined,
        },
        { signal: session.executionContext.signal },
      );
      const refs: TaskEntityRef[] = data.messages.slice(0, 10).map((m) => ({
        type: 'message',
        id: m.id,
        channelId: m.channelId,
        label: (m.content || m.id).slice(0, 120),
      }));
      return { data, entityRefs: refs };
    },
  });

  // 4. server_get_channel_info
  registrar.register({
    name: 'server_get_channel_info',
    category: 'server_read',
    description: serverDesc(targetGuildId, 'Get detailed metadata for a channel in the target guild.'),
    inputSchema: {
      channelId: SNOWFLAKE,
      guildId: SNOWFLAKE.optional(),
    },
    handler: async (args, session) => {
      const data = await serverActions.getChannelInfo(
        {
          channelId: args.channelId as string,
          guildId: args.guildId as string | undefined,
        },
        { signal: session.executionContext.signal },
      );
      return {
        data,
        entityRefs: [{ type: 'channel', id: data.id, label: data.name || data.id }],
      };
    },
  });

  // 5. server_get_member_info
  registrar.register({
    name: 'server_get_member_info',
    category: 'server_read',
    description: serverDesc(targetGuildId, 'Get member profile and role info in the target guild.'),
    inputSchema: {
      userId: SNOWFLAKE,
      guildId: SNOWFLAKE.optional(),
    },
    handler: async (args, session) => {
      const data = await serverActions.getMemberInfo(
        {
          userId: args.userId as string,
          guildId: args.guildId as string | undefined,
        },
        { signal: session.executionContext.signal },
      );
      return {
        data,
        entityRefs: [{ type: 'user', id: data.id, label: data.displayName || data.username }],
      };
    },
  });

  // 6. server_send_message
  registrar.register({
    name: 'server_send_message',
    category: 'server_mutating',
    description: serverDesc(
      targetGuildId,
      'Send a plain-text natural English message to a channel in the target guild.',
    ),
    inputSchema: {
      channelId: SNOWFLAKE,
      content: z.string().trim().min(1).max(2000),
      guildId: SNOWFLAKE.optional(),
    },
    handler: async (args, session) => {
      const data = await serverActions.sendMessage(
        args as { channelId: string; content: string; guildId?: string },
        { signal: session.executionContext.signal },
      );
      return {
        data,
        entityRefs: [
          { type: 'channel', id: data.channelId, label: data.channelId },
          {
            type: 'message',
            id: data.messageId,
            channelId: data.channelId,
            label: (args.content as string).slice(0, 120),
          },
        ],
      };
    },
  });

  // 7. server_reply_message
  registrar.register({
    name: 'server_reply_message',
    category: 'server_mutating',
    description: serverDesc(
      targetGuildId,
      'Reply with a plain-text natural English message to an existing message in the target guild.',
    ),
    inputSchema: {
      channelId: SNOWFLAKE,
      messageId: SNOWFLAKE,
      content: z.string().trim().min(1).max(2000),
      guildId: SNOWFLAKE.optional(),
    },
    handler: async (args, session) => {
      const data = await serverActions.replyMessage(
        args as { channelId: string; messageId: string; content: string; guildId?: string },
        { signal: session.executionContext.signal },
      );
      return {
        data,
        entityRefs: [
          { type: 'channel', id: data.channelId, label: data.channelId },
          {
            type: 'message',
            id: data.messageId,
            channelId: data.channelId,
            label: (args.content as string).slice(0, 120),
          },
        ],
      };
    },
  });

  // 8. server_edit_message
  registrar.register({
    name: 'server_edit_message',
    category: 'server_mutating',
    description: serverDesc(
      targetGuildId,
      'Edit one of the User Account’s own plain-text messages in the target guild (natural English).',
    ),
    inputSchema: {
      channelId: SNOWFLAKE,
      messageId: SNOWFLAKE,
      content: z.string().trim().min(1).max(2000),
      guildId: SNOWFLAKE.optional(),
    },
    handler: async (args, session) => {
      const data = await serverActions.editMessage(
        args as { channelId: string; messageId: string; content: string; guildId?: string },
        { signal: session.executionContext.signal },
      );
      return {
        data,
        entityRefs: [
          { type: 'channel', id: data.channelId, label: data.channelId },
          {
            type: 'message',
            id: data.messageId,
            channelId: data.channelId,
            label: (args.content as string).slice(0, 120),
          },
        ],
      };
    },
  });

  // 9. server_delete_messages
  registrar.register({
    name: 'server_delete_messages',
    category: 'server_mutating',
    description: serverDesc(
      targetGuildId,
      'Delete 1 to 50 messages by ID in a channel of the target guild (individually paced).',
    ),
    inputSchema: {
      channelId: SNOWFLAKE,
      messageIds: z.array(SNOWFLAKE).min(1).max(50),
      guildId: SNOWFLAKE.optional(),
    },
    handler: async (args, session) => {
      const data = await serverActions.deleteMessages(
        {
          channelId: args.channelId as string,
          messageIds: args.messageIds as string[],
          guildId: args.guildId as string | undefined,
        },
        { signal: session.executionContext.signal },
      );
      return {
        data,
        entityRefs: [{ type: 'channel', id: data.channelId, label: data.channelId }],
      };
    },
  });

  // 10. server_add_reaction
  registrar.register({
    name: 'server_add_reaction',
    category: 'server_mutating',
    description: serverDesc(
      targetGuildId,
      'Add an emoji reaction to a message in the target guild.',
    ),
    inputSchema: {
      channelId: SNOWFLAKE,
      messageId: SNOWFLAKE,
      emoji: z.string().trim().min(1).max(100),
      guildId: SNOWFLAKE.optional(),
    },
    handler: async (args, session) => {
      const data = await serverActions.addReaction(
        {
          channelId: args.channelId as string,
          messageId: args.messageId as string,
          emoji: args.emoji as string,
          guildId: args.guildId as string | undefined,
        },
        { signal: session.executionContext.signal },
      );
      return {
        data,
        entityRefs: [
          { type: 'channel', id: data.channelId, label: data.channelId },
          {
            type: 'message',
            id: data.messageId,
            channelId: data.channelId,
            label: `reaction:${data.emoji}`,
          },
        ],
      };
    },
  });

  // 11. server_click_button
  registrar.register({
    name: 'server_click_button',
    category: 'server_mutating',
    description: serverDesc(
      targetGuildId,
      'Click an existing bot button on a message in the target guild (atomic submission).',
    ),
    inputSchema: {
      channelId: SNOWFLAKE,
      messageId: SNOWFLAKE,
      customId: z.string().trim().min(1).optional(),
      label: z.string().trim().min(1).optional(),
      rowIndex: z.number().int().min(0).optional(),
      buttonIndex: z.number().int().min(0).optional(),
      guildId: SNOWFLAKE.optional(),
    },
    handler: async (args, session) => {
      const data = await serverActions.clickButton(
        {
          channelId: args.channelId as string,
          messageId: args.messageId as string,
          customId: args.customId as string | undefined,
          label: args.label as string | undefined,
          rowIndex: args.rowIndex as number | undefined,
          buttonIndex: args.buttonIndex as number | undefined,
          guildId: args.guildId as string | undefined,
        },
        { signal: session.executionContext.signal },
      );
      return {
        data,
        entityRefs: [
          { type: 'channel', id: data.channelId, label: data.channelId },
          {
            type: 'message',
            id: data.messageId,
            channelId: data.channelId,
            label: data.label ?? data.customId ?? data.messageId,
          },
        ],
      };
    },
  });

  // 12. server_select_menu
  registrar.register({
    name: 'server_select_menu',
    category: 'server_mutating',
    description: serverDesc(
      targetGuildId,
      'Select option(s) on an existing bot select menu in the target guild (atomic submission).',
    ),
    inputSchema: {
      channelId: SNOWFLAKE,
      messageId: SNOWFLAKE,
      customId: z.string().trim().min(1).optional(),
      rowIndex: z.number().int().min(0).optional(),
      values: z.array(z.string().min(1)).min(1),
      guildId: SNOWFLAKE.optional(),
    },
    handler: async (args, session) => {
      const data = await serverActions.selectMenu(
        {
          channelId: args.channelId as string,
          messageId: args.messageId as string,
          customId: args.customId as string | undefined,
          rowIndex: args.rowIndex as number | undefined,
          values: args.values as string[],
          guildId: args.guildId as string | undefined,
        },
        { signal: session.executionContext.signal },
      );
      return {
        data,
        entityRefs: [
          { type: 'channel', id: data.channelId, label: data.channelId },
          {
            type: 'message',
            id: data.messageId,
            channelId: data.channelId,
            label: data.customId,
          },
        ],
      };
    },
  });

  // 13. server_send_slash_command
  registrar.register({
    name: 'server_send_slash_command',
    category: 'server_mutating',
    description: serverDesc(
      targetGuildId,
      'Invoke another bot’s slash command inside a channel of the target guild (atomic submission).',
    ),
    inputSchema: {
      channelId: SNOWFLAKE,
      botUserId: SNOWFLAKE,
      commandName: z.string().trim().min(1).max(100),
      args: z.array(z.union([z.string(), z.number(), z.boolean()])).optional(),
      guildId: SNOWFLAKE.optional(),
    },
    handler: async (args, session) => {
      const data = await serverActions.sendSlashCommand(
        {
          channelId: args.channelId as string,
          botUserId: args.botUserId as string,
          commandName: args.commandName as string,
          args: args.args as (string | number | boolean)[] | undefined,
          guildId: args.guildId as string | undefined,
        },
        { signal: session.executionContext.signal },
      );
      return {
        data,
        entityRefs: [
          { type: 'channel', id: data.channelId, label: data.channelId },
          { type: 'user', id: data.botUserId, label: `bot:${data.commandName}` },
        ],
      };
    },
  });

  // 14. server_manage_channel
  registrar.register({
    name: 'server_manage_channel',
    category: 'server_mutating',
    description: serverDesc(
      targetGuildId,
      'Create, rename, archive, unarchive, lock, unlock, move category, or delete a channel/thread in the target guild.',
    ),
    inputSchema: {
      action: z.enum([
        'create',
        'rename',
        'archive',
        'unarchive',
        'lock',
        'unlock',
        'move_category',
        'delete',
      ]),
      channelId: SNOWFLAKE.optional(),
      name: z.string().trim().min(1).max(100).optional(),
      channelType: z
        .enum([
          'text',
          'category',
          'voice',
          'announcement',
          'forum',
          'public_thread',
          'private_thread',
        ])
        .optional(),
      parentId: SNOWFLAKE.nullable().optional(),
      topic: z.string().max(1024).optional(),
      reason: z.string().max(512).optional(),
      guildId: SNOWFLAKE.optional(),
    },
    handler: async (args, session) => {
      const action = args.action as ServerManageChannelInput['action'];
      let payload: ServerManageChannelInput;
      if (action === 'create') {
        payload = {
          action: 'create',
          name: (args.name as string) ?? '',
          channelType: args.channelType as ServerManageChannelType | undefined,
          parentId: args.parentId as string | null | undefined,
          topic: args.topic as string | undefined,
          reason: args.reason as string | undefined,
          guildId: args.guildId as string | undefined,
        };
      } else if (action === 'rename') {
        payload = {
          action: 'rename',
          channelId: (args.channelId as string) ?? '',
          name: (args.name as string) ?? '',
          reason: args.reason as string | undefined,
          guildId: args.guildId as string | undefined,
        };
      } else if (action === 'move_category') {
        payload = {
          action: 'move_category',
          channelId: (args.channelId as string) ?? '',
          parentId: (args.parentId as string | null) ?? null,
          reason: args.reason as string | undefined,
          guildId: args.guildId as string | undefined,
        };
      } else {
        payload = {
          action,
          channelId: (args.channelId as string) ?? '',
          reason: args.reason as string | undefined,
          guildId: args.guildId as string | undefined,
        };
      }

      const data = await serverActions.manageChannel(payload, {
        signal: session.executionContext.signal,
      });
      return {
        data,
        entityRefs: [
          { type: 'channel', id: data.channelId, label: data.name ?? data.channelId },
        ],
      };
    },
  });

  // 15. server_manage_roles
  registrar.register({
    name: 'server_manage_roles',
    category: 'server_mutating',
    description: serverDesc(
      targetGuildId,
      'Add or remove a role for a member in the target guild.',
    ),
    inputSchema: {
      action: z.enum(['add', 'remove']),
      userId: SNOWFLAKE,
      roleId: SNOWFLAKE,
      reason: z.string().max(512).optional(),
      guildId: SNOWFLAKE.optional(),
    },
    handler: async (args, session) => {
      const data = await serverActions.manageRoles(
        {
          action: args.action as 'add' | 'remove',
          userId: args.userId as string,
          roleId: args.roleId as string,
          reason: args.reason as string | undefined,
          guildId: args.guildId as string | undefined,
        },
        { signal: session.executionContext.signal },
      );
      return {
        data,
        entityRefs: [
          { type: 'user', id: data.userId, label: data.userId },
          { type: 'role', id: data.roleId, label: data.roleId },
        ],
      };
    },
  });
}
