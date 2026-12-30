import { buildChannelLink, buildMessageLink } from '../core/messageFormatter.js';
import { DISCORD_SNOWFLAKE_REGEX, ValidationError } from '../types/phase1.js';
import {
  PlainTextGuardError,
  type OutboundMessageInput,
  type SanitizedPlainTextPayload,
} from '../types/phase2.js';
import {
  DEFAULT_READ_MESSAGES_LIMIT,
  MAX_DELETE_MESSAGES_BATCH,
  MAX_READ_MESSAGES_LIMIT,
  MAX_SEARCH_QUERY_LENGTH,
  ServerActionError,
  sanitizeErrorWithSecrets,
  type AttachmentMetadata,
  type ButtonComponentMetadata,
  type ChannelInfo,
  type ChannelSummary,
  type EmbedSummary,
  type MemberInfo,
  type MessageComponentMetadata,
  type MessageSnapshot,
  type ResolvedChannelGuild,
  type SelectMenuComponentMetadata,
  type ServerManageChannelInput,
  type ServerManageChannelResult,
  type ServerManageChannelTransportInput,
} from '../types/phase3.js';
import type { SingleGuildGuard } from './guildGuard.js';
import type { PacingMiddleware } from './pacingMiddleware.js';
import { toSelfbotSendOptions, type PlainTextGuard } from './plainTextGuard.js';

export interface ServerActionsTransport {
  resolveChannelGuild(
    channelId: string,
    signal?: AbortSignal,
  ): Promise<ResolvedChannelGuild | null>;
  listChannels(
    guildId: string,
    options: { includeArchivedThreads: boolean },
    signal?: AbortSignal,
  ): Promise<readonly ChannelSummary[]>;
  readMessages(
    guildId: string,
    channelId: string,
    options: { limit: number; before?: string; after?: string; around?: string },
    signal?: AbortSignal,
  ): Promise<readonly MessageSnapshot[]>;
  searchMessages(
    guildId: string,
    options: { query: string; channelId?: string; authorId?: string; limit: number },
    signal?: AbortSignal,
  ): Promise<{
    readonly totalMatched: number;
    readonly messages: readonly MessageSnapshot[];
  }>;
  getChannelInfo(
    guildId: string,
    channelId: string,
    signal?: AbortSignal,
  ): Promise<ChannelInfo | null>;
  getMemberInfo(
    guildId: string,
    userId: string,
    signal?: AbortSignal,
  ): Promise<MemberInfo | null>;
  sendMessage(
    guildId: string,
    channelId: string,
    payload: SanitizedPlainTextPayload,
    signal?: AbortSignal,
  ): Promise<{ readonly id: string }>;
  replyMessage(
    guildId: string,
    channelId: string,
    payload: SanitizedPlainTextPayload,
    signal?: AbortSignal,
  ): Promise<{ readonly id: string }>;
  getMessageAuthorId?(
    guildId: string,
    channelId: string,
    messageId: string,
    signal?: AbortSignal,
  ): Promise<string | null>;
  editMessage(
    guildId: string,
    channelId: string,
    messageId: string,
    payload: SanitizedPlainTextPayload,
    signal?: AbortSignal,
  ): Promise<{ readonly id: string; readonly editedAt: string | null }>;
  deleteMessage(
    guildId: string,
    channelId: string,
    messageId: string,
    signal?: AbortSignal,
  ): Promise<void>;
  addReaction(
    guildId: string,
    channelId: string,
    messageId: string,
    emoji: string,
    signal?: AbortSignal,
  ): Promise<void>;
  getMessageComponents(
    guildId: string,
    channelId: string,
    messageId: string,
    signal?: AbortSignal,
  ): Promise<readonly MessageComponentMetadata[] | null>;
  clickButton(
    guildId: string,
    channelId: string,
    messageId: string,
    button: ButtonComponentMetadata,
    signal?: AbortSignal,
  ): Promise<void>;
  selectMenu(
    guildId: string,
    channelId: string,
    messageId: string,
    menu: SelectMenuComponentMetadata,
    values: readonly string[],
    signal?: AbortSignal,
  ): Promise<void>;
  sendSlashCommand(
    guildId: string,
    channelId: string,
    botUserId: string,
    commandName: string,
    args: readonly (string | number | boolean)[],
    signal?: AbortSignal,
  ): Promise<void>;
  manageChannel(
    guildId: string,
    input: ServerManageChannelTransportInput,
    signal?: AbortSignal,
  ): Promise<ServerManageChannelResult>;
  manageRoles(
    guildId: string,
    input: { action: 'add' | 'remove'; userId: string; roleId: string; reason?: string },
    signal?: AbortSignal,
  ): Promise<void>;
}

export interface ServerActionsOptions {
  readonly guildGuard: SingleGuildGuard;
  readonly pacingMiddleware: PacingMiddleware;
  readonly plainTextGuard: PlainTextGuard;
  readonly transport: ServerActionsTransport;
  readonly assertReady: () => void;
  readonly getSelfUserId?: () => string | null;
  readonly secretsToRedact?: readonly string[];
}

export interface ActionCallOptions {
  readonly signal?: AbortSignal;
}

function assertSnowflake(value: unknown, fieldName: string): string {
  if (typeof value !== 'string') {
    throw new ValidationError(`${fieldName} must be a valid 17-20 digit Discord snowflake.`);
  }
  const trimmed = value.trim();
  if (!DISCORD_SNOWFLAKE_REGEX.test(trimmed)) {
    throw new ValidationError(`${fieldName} must be a valid 17-20 digit Discord snowflake.`);
  }
  return trimmed;
}

function validateBoundedInt(
  value: unknown,
  fieldName: string,
  min: number,
  max: number,
  fallback: number,
): number {
  if (value === undefined) {
    return fallback;
  }
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new ValidationError(`${fieldName} must be an integer between ${min} and ${max}.`);
  }
  return value;
}

export class ServerActions {
  private readonly guildGuard: SingleGuildGuard;
  private readonly pacingMiddleware: PacingMiddleware;
  private readonly plainTextGuard: PlainTextGuard;
  private readonly transport: ServerActionsTransport;
  private readonly assertReady: () => void;
  private readonly getSelfUserId?: () => string | null;
  private readonly secretsToRedact: readonly string[];

  constructor(options: ServerActionsOptions) {
    this.guildGuard = options.guildGuard;
    this.pacingMiddleware = options.pacingMiddleware;
    this.plainTextGuard = options.plainTextGuard;
    this.transport = options.transport;
    this.assertReady = options.assertReady;
    this.getSelfUserId = options.getSelfUserId;
    this.secretsToRedact = options.secretsToRedact ?? [];
  }

  get targetGuildId(): string {
    return this.guildGuard.targetGuildId;
  }

  async listChannels(
    input?: { includeArchivedThreads?: boolean; guildId?: string },
    opts?: ActionCallOptions,
  ): Promise<{ readonly guildId: string; readonly channels: readonly ChannelSummary[] }> {
    const guildId = this.resolveTargetGuild(input?.guildId, 'server_list_channels');
    this.assertReady();
    const includeArchivedThreads = input?.includeArchivedThreads ?? false;
    const cacheKey = includeArchivedThreads
      ? `${guildId}:channels:list:archived`
      : `${guildId}:channels:list`;

    const channels = await this.wrapError(() =>
      this.pacingMiddleware.getCachedOrFetch(
        cacheKey,
        (signal) =>
          this.transport.listChannels(guildId, { includeArchivedThreads }, signal),
        { signal: opts?.signal },
      ),
    );
    return { guildId, channels };
  }

  async readMessages(
    input: {
      channelId: string;
      limit?: number;
      before?: string;
      after?: string;
      around?: string;
      guildId?: string;
    },
    opts?: ActionCallOptions,
  ): Promise<{
    readonly guildId: string;
    readonly channelId: string;
    readonly channelUrl: string;
    readonly messages: readonly MessageSnapshot[];
  }> {
    const guildId = this.resolveTargetGuild(input.guildId, 'server_read_messages');
    const channelId = assertSnowflake(input.channelId, 'channelId');
    const limit = validateBoundedInt(
      input.limit,
      'limit',
      1,
      MAX_READ_MESSAGES_LIMIT,
      DEFAULT_READ_MESSAGES_LIMIT,
    );

    const anchors = [input.before, input.after, input.around].filter((v) => v !== undefined);
    if (anchors.length > 1) {
      throw new ValidationError('At most one of before, after, or around may be provided.');
    }
    const before = input.before !== undefined ? assertSnowflake(input.before, 'before') : undefined;
    const after = input.after !== undefined ? assertSnowflake(input.after, 'after') : undefined;
    const around = input.around !== undefined ? assertSnowflake(input.around, 'around') : undefined;

    this.assertReady();
    await this.assertChannelInGuild(channelId, 'server_read_messages', opts?.signal);

    const messages = await this.wrapError(() =>
      this.pacingMiddleware.schedule(
        (signal) =>
          this.transport.readMessages(
            guildId,
            channelId,
            { limit, before, after, around },
            signal,
          ),
        { signal: opts?.signal },
      ),
    );

    return {
      guildId,
      channelId,
      channelUrl: buildChannelLink(guildId, channelId),
      messages,
    };
  }

  async searchMessages(
    input: {
      query: string;
      channelId?: string;
      authorId?: string;
      limit?: number;
      guildId?: string;
    },
    opts?: ActionCallOptions,
  ): Promise<{
    readonly guildId: string;
    readonly query: string;
    readonly totalMatched: number;
    readonly messages: readonly MessageSnapshot[];
  }> {
    const guildId = this.resolveTargetGuild(input.guildId, 'server_search_messages');
    const query = typeof input.query === 'string' ? input.query.trim() : '';
    if (query.length === 0 || query.length > MAX_SEARCH_QUERY_LENGTH) {
      throw new ValidationError(
        `query must be a non-empty string up to ${MAX_SEARCH_QUERY_LENGTH} characters.`,
      );
    }

    const channelId =
      input.channelId !== undefined ? assertSnowflake(input.channelId, 'channelId') : undefined;
    const authorId =
      input.authorId !== undefined ? assertSnowflake(input.authorId, 'authorId') : undefined;
    const limit = validateBoundedInt(
      input.limit,
      'limit',
      1,
      MAX_READ_MESSAGES_LIMIT,
      DEFAULT_READ_MESSAGES_LIMIT,
    );

    this.assertReady();
    if (channelId !== undefined) {
      await this.assertChannelInGuild(channelId, 'server_search_messages', opts?.signal);
    }

    const res = await this.wrapError(() =>
      this.pacingMiddleware.schedule(
        (signal) =>
          this.transport.searchMessages(
            guildId,
            { query, channelId, authorId, limit },
            signal,
          ),
        { signal: opts?.signal },
      ),
    );

    return {
      guildId,
      query,
      totalMatched: res.totalMatched,
      messages: res.messages,
    };
  }

  async getChannelInfo(
    input: { channelId: string; guildId?: string },
    opts?: ActionCallOptions,
  ): Promise<ChannelInfo> {
    const guildId = this.resolveTargetGuild(input.guildId, 'server_get_channel_info');
    const channelId = assertSnowflake(input.channelId, 'channelId');
    this.assertReady();
    await this.assertChannelInGuild(channelId, 'server_get_channel_info', opts?.signal);

    const info = await this.wrapError(() =>
      this.pacingMiddleware.schedule(
        (signal) => this.transport.getChannelInfo(guildId, channelId, signal),
        { signal: opts?.signal },
      ),
    );

    if (!info) {
      throw new ServerActionError('channel_not_found', 'server_get_channel_info');
    }
    return info;
  }

  async getMemberInfo(
    input: { userId: string; guildId?: string },
    opts?: ActionCallOptions,
  ): Promise<MemberInfo> {
    const guildId = this.resolveTargetGuild(input.guildId, 'server_get_member_info');
    const userId = assertSnowflake(input.userId, 'userId');
    this.assertReady();

    const member = await this.wrapError(() =>
      this.pacingMiddleware.schedule(
        (signal) => this.transport.getMemberInfo(guildId, userId, signal),
        { signal: opts?.signal },
      ),
    );

    if (!member) {
      throw new ServerActionError('member_not_found', 'server_get_member_info');
    }
    return member;
  }

  async sendMessage(
    input: { channelId: string; content: string; guildId?: string; [key: string]: unknown },
    opts?: ActionCallOptions,
  ): Promise<{
    readonly guildId: string;
    readonly channelId: string;
    readonly messageId: string;
    readonly url: string;
  }> {
    const guildId = this.resolveTargetGuild(input.guildId, 'server_send_message');
    const channelId = assertSnowflake(input.channelId, 'channelId');
    const sanitized = this.validateServerTextPayload(input, ['channelId', 'guildId']);

    this.assertReady();
    await this.assertChannelInGuild(channelId, 'server_send_message', opts?.signal);

    const sent = await this.wrapError(() =>
      this.pacingMiddleware.schedule(
        (signal) => this.transport.sendMessage(guildId, channelId, sanitized, signal),
        { signal: opts?.signal },
      ),
    );

    return {
      guildId,
      channelId,
      messageId: sent.id,
      url: buildMessageLink(guildId, channelId, sent.id),
    };
  }

  async replyMessage(
    input: {
      channelId: string;
      messageId: string;
      content: string;
      guildId?: string;
      [key: string]: unknown;
    },
    opts?: ActionCallOptions,
  ): Promise<{
    readonly guildId: string;
    readonly channelId: string;
    readonly messageId: string;
    readonly repliedToMessageId: string;
    readonly url: string;
  }> {
    const guildId = this.resolveTargetGuild(input.guildId, 'server_reply_message');
    const channelId = assertSnowflake(input.channelId, 'channelId');
    const messageId = assertSnowflake(input.messageId, 'messageId');
    const sanitized = this.validateServerTextPayload(
      input,
      ['channelId', 'messageId', 'guildId'],
      messageId,
    );

    this.assertReady();
    await this.assertChannelInGuild(channelId, 'server_reply_message', opts?.signal);

    const sent = await this.wrapError(() =>
      this.pacingMiddleware.schedule(
        (signal) => this.transport.replyMessage(guildId, channelId, sanitized, signal),
        { signal: opts?.signal },
      ),
    );

    return {
      guildId,
      channelId,
      messageId: sent.id,
      repliedToMessageId: messageId,
      url: buildMessageLink(guildId, channelId, sent.id),
    };
  }

  async editMessage(
    input: {
      channelId: string;
      messageId: string;
      content: string;
      guildId?: string;
      [key: string]: unknown;
    },
    opts?: ActionCallOptions,
  ): Promise<{
    readonly guildId: string;
    readonly channelId: string;
    readonly messageId: string;
    readonly url: string;
    readonly editedAt: string | null;
  }> {
    const guildId = this.resolveTargetGuild(input.guildId, 'server_edit_message');
    const channelId = assertSnowflake(input.channelId, 'channelId');
    const messageId = assertSnowflake(input.messageId, 'messageId');
    const sanitized = this.validateServerTextPayload(input, [
      'channelId',
      'messageId',
      'guildId',
    ]);

    this.assertReady();
    await this.assertChannelInGuild(channelId, 'server_edit_message', opts?.signal);

    if (this.transport.getMessageAuthorId && this.getSelfUserId) {
      const selfId = this.getSelfUserId();
      if (selfId) {
        const authorId = await this.wrapError(() =>
          this.pacingMiddleware.schedule(
            (signal) =>
              this.transport.getMessageAuthorId!(guildId, channelId, messageId, signal),
            { signal: opts?.signal },
          ),
        );
        if (authorId === null) {
          throw new ServerActionError('message_not_found', 'server_edit_message');
        }
        if (authorId !== selfId) {
          throw new ServerActionError(
            'not_message_author',
            'server_edit_message',
            'Cannot edit a message authored by another user.',
          );
        }
      }
    }

    const edited = await this.wrapError(() =>
      this.pacingMiddleware.schedule(
        (signal) =>
          this.transport.editMessage(guildId, channelId, messageId, sanitized, signal),
        { signal: opts?.signal },
      ),
    );

    return {
      guildId,
      channelId,
      messageId: edited.id,
      url: buildMessageLink(guildId, channelId, edited.id),
      editedAt: edited.editedAt,
    };
  }

  async deleteMessages(
    input: { channelId: string; messageIds: readonly string[]; guildId?: string },
    opts?: ActionCallOptions,
  ): Promise<{
    readonly guildId: string;
    readonly channelId: string;
    readonly deletedMessageIds: readonly string[];
    readonly deletedCount: number;
  }> {
    const guildId = this.resolveTargetGuild(input.guildId, 'server_delete_messages');
    const channelId = assertSnowflake(input.channelId, 'channelId');

    if (
      !Array.isArray(input.messageIds) ||
      input.messageIds.length === 0 ||
      input.messageIds.length > MAX_DELETE_MESSAGES_BATCH
    ) {
      throw new ValidationError(
        `messageIds must contain between 1 and ${MAX_DELETE_MESSAGES_BATCH} unique snowflakes.`,
      );
    }

    const validatedIds: string[] = [];
    const seen = new Set<string>();
    for (const rawId of input.messageIds) {
      const id = assertSnowflake(rawId, 'messageIds[]');
      if (seen.has(id)) {
        throw new ValidationError(`Duplicate messageId "${id}" in messageIds.`);
      }
      seen.add(id);
      validatedIds.push(id);
    }

    this.assertReady();
    await this.assertChannelInGuild(channelId, 'server_delete_messages', opts?.signal);

    const deletedMessageIds: string[] = [];
    for (const messageId of validatedIds) {
      await this.wrapError(() =>
        this.pacingMiddleware.schedule(
          (signal) => this.transport.deleteMessage(guildId, channelId, messageId, signal),
          { signal: opts?.signal },
        ),
      );
      deletedMessageIds.push(messageId);
    }

    return {
      guildId,
      channelId,
      deletedMessageIds,
      deletedCount: deletedMessageIds.length,
    };
  }

  async addReaction(
    input: { channelId: string; messageId: string; emoji: string; guildId?: string },
    opts?: ActionCallOptions,
  ): Promise<{
    readonly guildId: string;
    readonly channelId: string;
    readonly messageId: string;
    readonly emoji: string;
    readonly url: string;
  }> {
    const guildId = this.resolveTargetGuild(input.guildId, 'server_add_reaction');
    const channelId = assertSnowflake(input.channelId, 'channelId');
    const messageId = assertSnowflake(input.messageId, 'messageId');
    const emoji = typeof input.emoji === 'string' ? input.emoji.trim() : '';
    if (emoji.length === 0 || emoji.length > 100) {
      throw new ValidationError('emoji must be a non-empty string up to 100 characters.');
    }

    this.assertReady();
    await this.assertChannelInGuild(channelId, 'server_add_reaction', opts?.signal);

    await this.wrapError(() =>
      this.pacingMiddleware.schedule(
        (signal) =>
          this.transport.addReaction(guildId, channelId, messageId, emoji, signal),
        { signal: opts?.signal },
      ),
    );

    return {
      guildId,
      channelId,
      messageId,
      emoji,
      url: buildMessageLink(guildId, channelId, messageId),
    };
  }

  async clickButton(
    input: {
      channelId: string;
      messageId: string;
      customId?: string;
      label?: string;
      rowIndex?: number;
      buttonIndex?: number;
      guildId?: string;
    },
    opts?: ActionCallOptions,
  ): Promise<{
    readonly guildId: string;
    readonly channelId: string;
    readonly messageId: string;
    readonly customId: string | null;
    readonly label: string | null;
    readonly url: string;
    readonly submitted: true;
  }> {
    const guildId = this.resolveTargetGuild(input.guildId, 'server_click_button');
    const channelId = assertSnowflake(input.channelId, 'channelId');
    const messageId = assertSnowflake(input.messageId, 'messageId');

    const hasCustomId = typeof input.customId === 'string' && input.customId.trim().length > 0;
    const hasLabel = typeof input.label === 'string' && input.label.trim().length > 0;
    const hasIndex =
      typeof input.rowIndex === 'number' &&
      Number.isSafeInteger(input.rowIndex) &&
      input.rowIndex >= 0 &&
      typeof input.buttonIndex === 'number' &&
      Number.isSafeInteger(input.buttonIndex) &&
      input.buttonIndex >= 0;

    if (!hasCustomId && !hasLabel && !hasIndex) {
      throw new ValidationError(
        'clickButton requires customId, label, or non-negative integer rowIndex + buttonIndex.',
      );
    }

    this.assertReady();
    await this.assertChannelInGuild(channelId, 'server_click_button', opts?.signal);

    const components = await this.wrapError(() =>
      this.pacingMiddleware.schedule(
        (signal) =>
          this.transport.getMessageComponents(guildId, channelId, messageId, signal),
        { signal: opts?.signal },
      ),
    );

    if (!components) {
      throw new ServerActionError('message_not_found', 'server_click_button');
    }

    const buttons = components.filter(
      (c): c is ButtonComponentMetadata => c.kind === 'button',
    );
    const matched = buttons.find((b) => {
      if (hasCustomId && b.customId === input.customId!.trim()) return true;
      if (hasLabel && b.label?.toLowerCase() === input.label!.trim().toLowerCase()) return true;
      if (hasIndex && b.rowIndex === input.rowIndex && b.componentIndex === input.buttonIndex) {
        return true;
      }
      return false;
    });

    if (!matched) {
      throw new ServerActionError('component_not_found', 'server_click_button');
    }
    if (matched.disabled) {
      throw new ServerActionError('component_disabled', 'server_click_button');
    }

    await this.wrapError(() =>
      this.pacingMiddleware.schedule(
        (signal) =>
          this.transport.clickButton(guildId, channelId, messageId, matched, signal),
        { signal: opts?.signal },
      ),
    );

    return {
      guildId,
      channelId,
      messageId,
      customId: matched.customId,
      label: matched.label,
      url: buildMessageLink(guildId, channelId, messageId),
      submitted: true,
    };
  }

  async selectMenu(
    input: {
      channelId: string;
      messageId: string;
      customId?: string;
      rowIndex?: number;
      values: readonly string[];
      guildId?: string;
    },
    opts?: ActionCallOptions,
  ): Promise<{
    readonly guildId: string;
    readonly channelId: string;
    readonly messageId: string;
    readonly customId: string;
    readonly selectedValues: readonly string[];
    readonly url: string;
    readonly submitted: true;
  }> {
    const guildId = this.resolveTargetGuild(input.guildId, 'server_select_menu');
    const channelId = assertSnowflake(input.channelId, 'channelId');
    const messageId = assertSnowflake(input.messageId, 'messageId');

    if (!Array.isArray(input.values) || input.values.length === 0) {
      throw new ValidationError('selectMenu requires a non-empty values array.');
    }

    this.assertReady();
    await this.assertChannelInGuild(channelId, 'server_select_menu', opts?.signal);

    const components = await this.wrapError(() =>
      this.pacingMiddleware.schedule(
        (signal) =>
          this.transport.getMessageComponents(guildId, channelId, messageId, signal),
        { signal: opts?.signal },
      ),
    );

    if (!components) {
      throw new ServerActionError('message_not_found', 'server_select_menu');
    }

    const menus = components.filter(
      (c): c is SelectMenuComponentMetadata => c.kind === 'select_menu',
    );
    const matched = menus.find((m) => {
      if (input.customId && m.customId === input.customId.trim()) return true;
      if (input.rowIndex !== undefined && m.rowIndex === input.rowIndex) return true;
      if (input.customId === undefined && input.rowIndex === undefined) return true;
      return false;
    });

    if (!matched) {
      throw new ServerActionError('component_not_found', 'server_select_menu');
    }
    if (matched.disabled) {
      throw new ServerActionError('component_disabled', 'server_select_menu');
    }
    if (input.values.length < matched.minValues || input.values.length > matched.maxValues) {
      throw new ServerActionError(
        'invalid_select_values',
        'server_select_menu',
        `Selected value count (${input.values.length}) must be between ${matched.minValues} and ${matched.maxValues}.`,
      );
    }
    if (matched.options.length > 0) {
      const allowed = new Set(matched.options.map((o) => o.value));
      for (const v of input.values) {
        if (!allowed.has(v)) {
          throw new ServerActionError(
            'invalid_select_values',
            'server_select_menu',
            `Option value "${v}" is not valid for select menu "${matched.customId}".`,
          );
        }
      }
    }

    await this.wrapError(() =>
      this.pacingMiddleware.schedule(
        (signal) =>
          this.transport.selectMenu(
            guildId,
            channelId,
            messageId,
            matched,
            input.values,
            signal,
          ),
        { signal: opts?.signal },
      ),
    );

    return {
      guildId,
      channelId,
      messageId,
      customId: matched.customId,
      selectedValues: [...input.values],
      url: buildMessageLink(guildId, channelId, messageId),
      submitted: true,
    };
  }

  async sendSlashCommand(
    input: {
      channelId: string;
      botUserId: string;
      commandName: string;
      args?: readonly (string | number | boolean)[];
      guildId?: string;
    },
    opts?: ActionCallOptions,
  ): Promise<{
    readonly guildId: string;
    readonly channelId: string;
    readonly botUserId: string;
    readonly commandName: string;
    readonly args: readonly (string | number | boolean)[];
    readonly channelUrl: string;
    readonly submitted: true;
  }> {
    const guildId = this.resolveTargetGuild(input.guildId, 'server_send_slash_command');
    const channelId = assertSnowflake(input.channelId, 'channelId');
    const botUserId = assertSnowflake(input.botUserId, 'botUserId');
    const rawCmd = typeof input.commandName === 'string' ? input.commandName.trim() : '';
    const commandName = rawCmd.startsWith('/') ? rawCmd.slice(1).trim() : rawCmd;
    if (commandName.length === 0 || commandName.length > 100) {
      throw new ValidationError('commandName must be a non-empty string up to 100 characters.');
    }
    const args = input.args ? [...input.args] : [];

    this.assertReady();
    await this.assertChannelInGuild(channelId, 'server_send_slash_command', opts?.signal);

    try {
      await this.pacingMiddleware.schedule(
        (signal) =>
          this.transport.sendSlashCommand(
            guildId,
            channelId,
            botUserId,
            commandName,
            args,
            signal,
          ),
        { signal: opts?.signal },
      );
    } catch (error) {
      if (error instanceof ServerActionError) {
        throw error;
      }
      const clean = sanitizeErrorWithSecrets(error, this.secretsToRedact);
      throw new ServerActionError(
        'slash_command_failed',
        'server_send_slash_command',
        clean.message,
      );
    }

    return {
      guildId,
      channelId,
      botUserId,
      commandName,
      args,
      channelUrl: buildChannelLink(guildId, channelId),
      submitted: true,
    };
  }

  async manageChannel(
    input: ServerManageChannelInput,
    opts?: ActionCallOptions,
  ): Promise<ServerManageChannelResult> {
    const guildId = this.resolveTargetGuild(input.guildId, 'server_manage_channel');

    if (input.action === 'create') {
      const name = typeof input.name === 'string' ? input.name.trim() : '';
      if (name.length === 0) {
        throw new ValidationError('manageChannel create requires a non-empty name.');
      }
      if (input.parentId !== undefined && input.parentId !== null) {
        assertSnowflake(input.parentId, 'parentId');
      }
    } else {
      assertSnowflake(input.channelId, 'channelId');
      if (input.action === 'rename') {
        const name = typeof input.name === 'string' ? input.name.trim() : '';
        if (name.length === 0) {
          throw new ValidationError('manageChannel rename requires a non-empty name.');
        }
      }
      if (input.action === 'move_category' && input.parentId !== null) {
        assertSnowflake(input.parentId, 'parentId');
      }
    }

    this.assertReady();

    if (input.action !== 'create') {
      await this.assertChannelInGuild(input.channelId, 'server_manage_channel', opts?.signal);
    }
    if (
      (input.action === 'create' || input.action === 'move_category') &&
      input.parentId !== undefined &&
      input.parentId !== null
    ) {
      await this.assertChannelInGuild(input.parentId, 'server_manage_channel', opts?.signal);
    }

    const transportInput = { ...input };
    delete (transportInput as { guildId?: string }).guildId;

    const result = await this.wrapError(() =>
      this.pacingMiddleware.schedule(
        (signal) =>
          this.transport.manageChannel(
            guildId,
            transportInput as ServerManageChannelTransportInput,
            signal,
          ),
        { signal: opts?.signal },
      ),
    );

    // Invalidate channel list caches after every successful channel mutation
    this.pacingMiddleware.invalidateCache(`${guildId}:channels:list`);
    this.pacingMiddleware.invalidateCache(`${guildId}:channels:list:archived`);
    if (input.action === 'delete') {
      this.pacingMiddleware.invalidateCache(`channel-guild:${input.channelId}`);
    }

    return result;
  }

  async manageRoles(
    input: {
      action: 'add' | 'remove';
      userId: string;
      roleId: string;
      reason?: string;
      guildId?: string;
    },
    opts?: ActionCallOptions,
  ): Promise<{
    readonly action: 'add' | 'remove';
    readonly guildId: string;
    readonly userId: string;
    readonly roleId: string;
    readonly applied: true;
  }> {
    const guildId = this.resolveTargetGuild(input.guildId, 'server_manage_roles');
    if (input.action !== 'add' && input.action !== 'remove') {
      throw new ValidationError('manageRoles action must be "add" or "remove".');
    }
    const userId = assertSnowflake(input.userId, 'userId');
    const roleId = assertSnowflake(input.roleId, 'roleId');

    this.assertReady();

    await this.wrapError(() =>
      this.pacingMiddleware.schedule(
        (signal) =>
          this.transport.manageRoles(
            guildId,
            { action: input.action, userId, roleId, reason: input.reason },
            signal,
          ),
        { signal: opts?.signal },
      ),
    );

    return {
      action: input.action,
      guildId,
      userId,
      roleId,
      applied: true,
    };
  }

  private resolveTargetGuild(guildId: string | undefined, operation: string): string {
    if (guildId !== undefined) {
      return this.guildGuard.assertGuildId(guildId, operation);
    }
    return this.guildGuard.targetGuildId;
  }

  private async assertChannelInGuild(
    channelId: string,
    operation: string,
    signal?: AbortSignal,
  ): Promise<void> {
    const resolved = await this.wrapError(() =>
      this.transport.resolveChannelGuild(channelId, signal),
    );
    if (!resolved) {
      throw new ServerActionError('channel_not_found', operation);
    }
    this.guildGuard.assertChannelInTargetGuild(resolved, operation);
  }

  private validateServerTextPayload(
    input: Record<string, unknown>,
    routingKeys: readonly string[],
    replyToMessageId?: string,
  ): SanitizedPlainTextPayload {
    if ('attachments' in input && input.attachments !== undefined && input.attachments !== null) {
      throw new PlainTextGuardError('rich_field_forbidden', ['attachments']);
    }

    const routingSet = new Set(routingKeys);
    const cleaned: Record<string, unknown> = {};
    for (const key of Object.keys(input)) {
      if (!routingSet.has(key)) {
        cleaned[key] = input[key];
      }
    }
    if (replyToMessageId !== undefined) {
      cleaned.replyToMessageId = replyToMessageId;
    }

    const sanitized = this.plainTextGuard.validate(cleaned as OutboundMessageInput);
    if (!sanitized.content || sanitized.content.trim().length === 0) {
      throw new PlainTextGuardError('empty_payload');
    }
    return sanitized;
  }

  private async wrapError<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      throw sanitizeErrorWithSecrets(error, this.secretsToRedact);
    }
  }
}

/* eslint-disable @typescript-eslint/no-explicit-any */
function extractComponentsFromRawMessage(raw: any): MessageComponentMetadata[] {
  const result: MessageComponentMetadata[] = [];
  const rows = Array.isArray(raw?.components) ? raw.components : [];
  rows.forEach((row: any, rowIndex: number) => {
    const children = Array.isArray(row?.components) ? row.components : [];
    children.forEach((comp: any, componentIndex: number) => {
      const typeStr = String(comp?.type ?? '');
      if (typeStr === 'BUTTON' || comp?.type === 2) {
        result.push({
          kind: 'button',
          rowIndex,
          componentIndex,
          customId: typeof comp.customId === 'string' ? comp.customId : null,
          label: typeof comp.label === 'string' ? comp.label : null,
          style: String(comp.style ?? 'SECONDARY'),
          disabled: Boolean(comp.disabled),
          url: typeof comp.url === 'string' ? comp.url : null,
        });
      } else if (typeStr.includes('SELECT') || [3, 5, 6, 7, 8].includes(comp?.type)) {
        const opts = Array.isArray(comp.options)
          ? comp.options.map((o: any) => ({
              label: String(o.label ?? ''),
              value: String(o.value ?? ''),
              description: typeof o.description === 'string' ? o.description : null,
              default: Boolean(o.default),
            }))
          : [];
        result.push({
          kind: 'select_menu',
          rowIndex,
          componentIndex,
          customId: String(comp.customId ?? ''),
          menuType: typeStr || String(comp.type),
          placeholder: typeof comp.placeholder === 'string' ? comp.placeholder : null,
          minValues: typeof comp.minValues === 'number' ? comp.minValues : 1,
          maxValues: typeof comp.maxValues === 'number' ? comp.maxValues : 1,
          disabled: Boolean(comp.disabled),
          options: opts,
        });
      }
    });
  });
  return result;
}

function toMessageSnapshot(guildId: string, raw: any): MessageSnapshot {
  const channelId = String(raw.channelId ?? raw.channel?.id ?? '');
  const id = String(raw.id);
  const embeds: EmbedSummary[] = (Array.isArray(raw.embeds) ? raw.embeds : []).map(
    (e: any) => ({
      title: typeof e.title === 'string' ? e.title : null,
      description: typeof e.description === 'string' ? e.description : null,
      fieldsCount: Array.isArray(e.fields) ? e.fields.length : 0,
      footerText: typeof e.footer?.text === 'string' ? e.footer.text : null,
    }),
  );
  const rawAtts = raw.attachments?.values ? Array.from(raw.attachments.values()) : [];
  const attachments: AttachmentMetadata[] = rawAtts.map((a: any) => ({
    filename: String(a.name ?? 'attachment'),
    contentType: typeof a.contentType === 'string' ? a.contentType : null,
    sizeBytes: typeof a.size === 'number' ? a.size : null,
  }));

  return {
    id,
    channelId,
    guildId,
    url: buildMessageLink(guildId, channelId, id),
    createdAt: raw.createdAt ? new Date(raw.createdAt).toISOString() : new Date().toISOString(),
    editedAt: raw.editedAt ? new Date(raw.editedAt).toISOString() : null,
    author: {
      id: String(raw.author?.id ?? ''),
      username: String(raw.author?.username ?? ''),
      displayName: String(
        raw.member?.displayName ?? raw.author?.globalName ?? raw.author?.username ?? '',
      ),
      bot: Boolean(raw.author?.bot),
    },
    content: typeof raw.content === 'string' ? raw.content : '',
    embeds,
    components: extractComponentsFromRawMessage(raw),
    attachmentCount: attachments.length,
    attachments,
  };
}

export function createSelfbotServerActionsTransport(options: {
  readonly getRawClient: () => unknown;
  readonly pacingMiddleware: PacingMiddleware;
}): ServerActionsTransport {
  const getClient = (): any => {
    const client = options.getRawClient();
    if (!client) {
      throw new Error('Selfbot raw client is not initialized.');
    }
    return client;
  };

  const getGuild = async (guildId: string): Promise<any> => {
    const client = getClient();
    return client.guilds.cache.get(guildId) ?? (await client.guilds.fetch(guildId));
  };

  const getChannel = async (channelId: string): Promise<any> => {
    const client = getClient();
    return client.channels.cache.get(channelId) ?? (await client.channels.fetch(channelId));
  };

  return {
    async resolveChannelGuild(channelId, signal): Promise<ResolvedChannelGuild | null> {
      const client = getClient();
      const cached = client.channels?.cache?.get(channelId);
      if (cached) {
        return {
          id: String(cached.id),
          guildId: typeof cached.guildId === 'string' ? cached.guildId : cached.guild?.id ?? null,
          type: String(cached.type ?? 'UNKNOWN'),
        };
      }

      return options.pacingMiddleware.getCachedOrFetch(
        `channel-guild:${channelId}`,
        async () => {
          try {
            const fetched = await client.channels.fetch(channelId);
            if (!fetched) return null;
            return {
              id: String(fetched.id),
              guildId:
                typeof fetched.guildId === 'string'
                  ? fetched.guildId
                  : fetched.guild?.id ?? null,
              type: String(fetched.type ?? 'UNKNOWN'),
            };
          } catch {
            return null;
          }
        },
        { signal },
      );
    },

    async listChannels(guildId, { includeArchivedThreads }) {
      const guild = await getGuild(guildId);
      const fetched = await guild.channels.fetch();
      const list: ChannelSummary[] = [];
      for (const ch of fetched.values()) {
        if (!ch) continue;
        list.push({
          id: String(ch.id),
          name: String(ch.name ?? ''),
          type: String(ch.type ?? 'UNKNOWN'),
          parentId: ch.parentId ? String(ch.parentId) : null,
          parentName: ch.parent?.name ? String(ch.parent.name) : null,
          archived: Boolean(ch.archived),
          locked: Boolean(ch.locked),
          url: buildChannelLink(guildId, String(ch.id)),
        });
        if (includeArchivedThreads && ch.threads?.fetchArchived) {
          try {
            const archived = await ch.threads.fetchArchived();
            for (const th of archived.threads.values()) {
              list.push({
                id: String(th.id),
                name: String(th.name ?? ''),
                type: String(th.type ?? 'THREAD'),
                parentId: th.parentId ? String(th.parentId) : null,
                parentName: ch.name ? String(ch.name) : null,
                archived: true,
                locked: Boolean(th.locked),
                url: buildChannelLink(guildId, String(th.id)),
              });
            }
          } catch {
            // ignore channels without thread permissions
          }
        }
      }
      return list;
    },

    async readMessages(guildId, channelId, { limit, before, after, around }) {
      const ch = await getChannel(channelId);
      const fetched = await ch.messages.fetch({ limit, before, after, around });
      return Array.from(fetched.values()).map((m: any) => toMessageSnapshot(guildId, m));
    },

    async searchMessages(guildId, { query, channelId, authorId, limit }) {
      const guild = await getGuild(guildId);
      const messages: MessageSnapshot[] = [];
      const lower = query.toLowerCase();
      const channelsToScan = channelId
        ? [await getChannel(channelId)]
        : Array.from(guild.channels.cache.values()).filter((c: any) => c?.messages?.fetch);

      for (const ch of channelsToScan) {
        if (!ch?.messages?.fetch) continue;
        try {
          const fetched = await ch.messages.fetch({ limit: 50 });
          for (const msg of fetched.values()) {
            const snap = toMessageSnapshot(guildId, msg);
            if (authorId && snap.author.id !== authorId) continue;
            if (snap.content.toLowerCase().includes(lower)) {
              messages.push(snap);
              if (messages.length >= limit) break;
            }
          }
        } catch {
          // skip unreadable channels
        }
        if (messages.length >= limit) break;
      }
      return { totalMatched: messages.length, messages };
    },

    async getChannelInfo(guildId, channelId) {
      const ch = await getChannel(channelId);
      if (!ch) return null;
      return {
        id: String(ch.id),
        name: String(ch.name ?? ''),
        type: String(ch.type ?? 'UNKNOWN'),
        parentId: ch.parentId ? String(ch.parentId) : null,
        parentName: ch.parent?.name ? String(ch.parent.name) : null,
        archived: Boolean(ch.archived),
        locked: Boolean(ch.locked),
        url: buildChannelLink(guildId, String(ch.id)),
        topic: typeof ch.topic === 'string' ? ch.topic : null,
        position: typeof ch.rawPosition === 'number' ? ch.rawPosition : null,
        memberCount: typeof ch.memberCount === 'number' ? ch.memberCount : null,
        createdAt: ch.createdAt ? new Date(ch.createdAt).toISOString() : null,
      };
    },

    async getMemberInfo(guildId, userId) {
      const guild = await getGuild(guildId);
      try {
        const member = await guild.members.fetch(userId);
        if (!member) return null;
        const roles = Array.from(member.roles.cache.values());
        return {
          id: String(member.id),
          username: String(member.user?.username ?? ''),
          displayName: String(member.displayName ?? member.user?.username ?? ''),
          nickname: typeof member.nickname === 'string' ? member.nickname : null,
          bot: Boolean(member.user?.bot),
          joinedAt: member.joinedAt ? new Date(member.joinedAt).toISOString() : null,
          roleIds: roles.map((r: any) => String(r.id)),
          roleNames: roles.map((r: any) => String(r.name)),
        };
      } catch {
        return null;
      }
    },

    async sendMessage(_guildId, channelId, payload) {
      const ch = await getChannel(channelId);
      const sent = await ch.send(toSelfbotSendOptions(payload));
      return { id: String(sent.id) };
    },

    async replyMessage(_guildId, channelId, payload) {
      const ch = await getChannel(channelId);
      const sent = await ch.send(toSelfbotSendOptions(payload));
      return { id: String(sent.id) };
    },

    async getMessageAuthorId(_guildId, channelId, messageId) {
      const ch = await getChannel(channelId);
      try {
        const msg = await ch.messages.fetch(messageId);
        return msg?.author?.id ? String(msg.author.id) : null;
      } catch {
        return null;
      }
    },

    async editMessage(_guildId, channelId, messageId, payload) {
      const ch = await getChannel(channelId);
      const msg = await ch.messages.fetch(messageId);
      const edited = await msg.edit(toSelfbotSendOptions(payload));
      return {
        id: String(edited.id),
        editedAt: edited.editedAt ? new Date(edited.editedAt).toISOString() : null,
      };
    },

    async deleteMessage(_guildId, channelId, messageId) {
      const ch = await getChannel(channelId);
      const msg = await ch.messages.fetch(messageId);
      await msg.delete();
    },

    async addReaction(_guildId, channelId, messageId, emoji) {
      const ch = await getChannel(channelId);
      const msg = await ch.messages.fetch(messageId);
      await msg.react(emoji);
    },

    async getMessageComponents(_guildId, channelId, messageId) {
      const ch = await getChannel(channelId);
      try {
        const msg = await ch.messages.fetch(messageId);
        return extractComponentsFromRawMessage(msg);
      } catch {
        return null;
      }
    },

    async clickButton(_guildId, channelId, messageId, button) {
      const ch = await getChannel(channelId);
      const msg = await ch.messages.fetch(messageId);
      if (button.customId && typeof msg.clickButton === 'function') {
        await msg.clickButton(button.customId);
      } else if (typeof msg.clickButton === 'function') {
        await msg.clickButton({ X: button.componentIndex, Y: button.rowIndex });
      }
    },

    async selectMenu(_guildId, channelId, messageId, menu, values) {
      const ch = await getChannel(channelId);
      const msg = await ch.messages.fetch(messageId);
      await msg.selectMenu(menu.customId, [...values]);
    },

    async sendSlashCommand(_guildId, channelId, botUserId, commandName, args) {
      const ch = await getChannel(channelId);
      await ch.sendSlash(botUserId, commandName, ...args);
    },

    async manageChannel(guildId, input) {
      const guild = await getGuild(guildId);
      if (input.action === 'create') {
        const created = await guild.channels.create(input.name, {
          parent: input.parentId ?? undefined,
          topic: input.topic,
          reason: input.reason,
        });
        return {
          action: 'create',
          guildId,
          channelId: String(created.id),
          name: String(created.name ?? input.name),
          parentId: created.parentId ? String(created.parentId) : null,
          archived: Boolean(created.archived),
          locked: Boolean(created.locked),
          deleted: false,
          url: buildChannelLink(guildId, String(created.id)),
        };
      }

      const ch = await getChannel(input.channelId);
      if (input.action === 'rename') {
        await ch.setName(input.name, input.reason);
      } else if (input.action === 'archive') {
        await ch.setArchived?.(true, input.reason);
      } else if (input.action === 'unarchive') {
        await ch.setArchived?.(false, input.reason);
      } else if (input.action === 'lock') {
        await ch.setLocked?.(true, input.reason);
      } else if (input.action === 'unlock') {
        await ch.setLocked?.(false, input.reason);
      } else if (input.action === 'move_category') {
        await ch.setParent(input.parentId, { reason: input.reason });
      } else if (input.action === 'delete') {
        await ch.delete(input.reason);
      }

      return {
        action: input.action,
        guildId,
        channelId: input.channelId,
        name: input.action === 'delete' ? null : String(ch.name ?? ''),
        parentId: input.action === 'delete' ? null : ch.parentId ? String(ch.parentId) : null,
        archived: input.action === 'delete' ? null : Boolean(ch.archived),
        locked: input.action === 'delete' ? null : Boolean(ch.locked),
        deleted: input.action === 'delete',
        url: buildChannelLink(guildId, input.channelId),
      };
    },

    async manageRoles(guildId, { action, userId, roleId, reason }) {
      const guild = await getGuild(guildId);
      const member = await guild.members.fetch(userId);
      if (action === 'add') {
        await member.roles.add(roleId, reason);
      } else {
        await member.roles.remove(roleId, reason);
      }
    },
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */
