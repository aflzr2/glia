import { PassThrough } from 'node:stream';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { RESTPostAPIChatInputApplicationCommandsJSONBody } from 'discord.js';
import { expect, vi } from 'vitest';
import type { ServerActionsTransport } from '../../src/account/serverActions.js';
import type {
  CopilotProcessSpawner,
  CopilotSpawnRequest,
  SpawnedCopilotProcess,
} from '../../src/agent/copilotRunner.js';
import { createGliaRuntime, type GliaRuntime } from '../../src/index.js';
import type {
  GliaConfig,
  TaskEntityRef,
} from '../../src/types/phase1.js';
import type {
  IncomingSelfbotMessageEvent,
  OwnerDmChannelHandle,
  SanitizedPlainTextPayload,
  SelfbotTransportClient,
} from '../../src/types/phase2.js';
import type {
  ButtonComponentMetadata,
  ChannelInfo,
  ChannelSummary,
  MemberInfo,
  MessageComponentMetadata,
  MessageSnapshot,
  ResolvedChannelGuild,
  SelectMenuComponentMetadata,
  ServerManageChannelResult,
  ServerManageChannelTransportInput,
} from '../../src/types/phase3.js';
import type {
  BotButtonInteraction,
  BotDirectMessageEvent,
  BotEphemeralReplyPayload,
  BotSlashCommandInteraction,
  BotTransportClient,
  RegisterCommandsTransport,
  RuntimeDiagnosticEvent,
  WatcherChannelTriggerEvent,
  WatcherEventSource,
  WatcherMessageTriggerEvent,
} from '../../src/types/phase4.js';

export const OWNER_ID = '610106151060635649';
export const OTHER_ID = '999999999999999999';
export const SELF_ID = '111111111111111111';
export const BOT_ID = '888888888888888888';
export const BOT_CLIENT_ID = '123456789012345678';
export const TARGET_GUILD_ID = '1424000843795136645';
export const FOREIGN_GUILD_ID = '999999999999999999';
export const SUPPORT_CHANNEL_ID = '1424000843795136700';
export const SECOND_CHANNEL_ID = '1424000843795136701';
export const FOREIGN_CHANNEL_ID = '999999999999999900';
export const MESSAGE_ID = '1424000843795136800';
export const BOT_TOKEN = 'secret-bot-token-phase5';
export const USER_TOKEN = 'secret-user-token-phase5';

export interface StubToolEnvelope {
  readonly ok: boolean;
  readonly data?: unknown;
  readonly error?: {
    readonly name: string;
    readonly code?: string;
    readonly message: string;
  };
}

export interface StubToolResult {
  readonly isError: boolean;
  readonly envelope: StubToolEnvelope;
  readonly rawText: string;
}

export interface CopilotStubContext {
  readonly request: CopilotSpawnRequest;
  readonly prompt: string;
  readonly mcpUrl: string;
  readonly mcpHeaders: Readonly<Record<string, string>>;
  callTool(
    name: string,
    args?: Record<string, unknown>,
  ): Promise<StubToolResult>;
  listTools(): Promise<readonly { readonly name: string }[]>;
}

export interface CopilotScriptResult {
  readonly exitCode?: number;
  readonly stdout?: string;
  readonly stderr?: string;
}

export type CopilotScript = (
  ctx: CopilotStubContext,
) => Promise<CopilotScriptResult | void> | CopilotScriptResult | void;

export interface RecordedEphemeralReply {
  readonly kind: 'slash' | 'button_reply' | 'button_update';
  readonly payload: BotEphemeralReplyPayload;
}

export interface RecordedOwnerDm {
  readonly recipientUserId: string;
  readonly payload: SanitizedPlainTextPayload;
}

export interface RecordedServerMessage {
  readonly guildId: string;
  readonly channelId: string;
  readonly content: string;
}

export interface RecordedServerActionCall {
  readonly operation: string;
  readonly guildId: string;
}

export interface SlashEmitInput {
  readonly commandName: string;
  readonly userId?: string;
  readonly guildId?: string | null;
  readonly channelId?: string | null;
  readonly strings?: Readonly<Record<string, string | null>>;
  readonly booleans?: Readonly<Record<string, boolean | null>>;
  readonly integers?: Readonly<Record<string, number | null>>;
  readonly subcommand?: string | null;
}

export interface ButtonEmitInput {
  readonly customId: string;
  readonly userId?: string;
  readonly guildId?: string | null;
  readonly channelId?: string | null;
}

export interface BotDmEmitInput {
  readonly content: string;
  readonly authorId?: string;
  readonly authorIsBot?: boolean;
  readonly isDm?: boolean;
  readonly channelId?: string;
  readonly id?: string;
}

export interface UserDmEmitInput {
  readonly content: string;
  readonly authorId?: string;
  readonly channelType?: string | number;
  readonly channelId?: string;
  readonly id?: string;
  readonly hasAttachments?: boolean;
}

export interface IntegrationHarnessOptions {
  readonly skipCommandRegistration?: boolean;
  readonly interactionTimeoutMs?: number;
  readonly copilotCliTimeoutMs?: number;
  readonly sqliteDbPath?: string;
  readonly scripts?: readonly CopilotScript[];
  readonly onDiagnostic?: (event: RuntimeDiagnosticEvent) => void;
}

export interface IntegrationHarness {
  readonly runtime: GliaRuntime;
  readonly config: GliaConfig;
  readonly ephemeralReplies: RecordedEphemeralReply[];
  readonly botDmReplies: string[];
  readonly ownerDmPayloads: RecordedOwnerDm[];
  readonly sentServerMessages: RecordedServerMessage[];
  readonly serverActionCalls: RecordedServerActionCall[];
  readonly registeredCommands: RESTPostAPIChatInputApplicationCommandsJSONBody[];
  readonly spawnRequests: CopilotSpawnRequest[];
  readonly diagnostics: RuntimeDiagnosticEvent[];
  readonly scripts: CopilotScript[];
  enqueueScript(script: CopilotScript): void;
  emitSlash(input: SlashEmitInput): void;
  emitButton(input: ButtonEmitInput): void;
  emitBotDm(input: BotDmEmitInput): void;
  emitUserDm(input: UserDmEmitInput): void;
  emitWatcherMessage(event: WatcherMessageTriggerEvent): void;
  emitWatcherChannel(event: WatcherChannelTriggerEvent): void;
  setOwnerDmFailure(enabled: boolean): void;
  getBotDestroyCount(): number;
  getSelfbotDestroyCount(): number;
  shutdown(): Promise<void>;
}

export interface FakeBotTransportHarness {
  readonly client: BotTransportClient;
  emitSlash(input: SlashEmitInput): void;
  emitButton(input: ButtonEmitInput): void;
  emitBotDm(input: BotDmEmitInput): void;
  getDestroyCount(): number;
}

export interface FakeSelfbotTransportHarness {
  readonly client: SelfbotTransportClient;
  emitUserDm(input: UserDmEmitInput): void;
  setOwnerDmFailure(enabled: boolean): void;
  getDestroyCount(): number;
}

export interface FakeWatcherEventSourceHarness {
  readonly source: WatcherEventSource;
  emitMessage(event: WatcherMessageTriggerEvent): void;
  emitChannel(event: WatcherChannelTriggerEvent): void;
}

export interface FakeServerActionsHarness {
  readonly transport: ServerActionsTransport;
}

function createFakeBotTransport(
  ephemeralReplies: RecordedEphemeralReply[],
  botDmReplies: string[],
): FakeBotTransportHarness {
  const readyListeners = new Set<() => void>();
  const slashListeners = new Set<(interaction: BotSlashCommandInteraction) => void>();
  const buttonListeners = new Set<(interaction: BotButtonInteraction) => void>();
  const dmListeners = new Set<(event: BotDirectMessageEvent) => void>();
  const disconnectListeners = new Set<(reason: string) => void>();
  const errorListeners = new Set<(error: unknown) => void>();
  let destroyCount = 0;

  const client: BotTransportClient = {
    get userId(): string | null {
      return BOT_ID;
    },
    async login(): Promise<void> {
      for (const listener of [...readyListeners]) {
        listener();
      }
    },
    destroy(): void {
      destroyCount += 1;
    },
    onReady(listener: () => void): () => void {
      readyListeners.add(listener);
      return () => {
        readyListeners.delete(listener);
      };
    },
    onSlashCommand(
      listener: (interaction: BotSlashCommandInteraction) => void,
    ): () => void {
      slashListeners.add(listener);
      return () => {
        slashListeners.delete(listener);
      };
    },
    onButtonInteraction(
      listener: (interaction: BotButtonInteraction) => void,
    ): () => void {
      buttonListeners.add(listener);
      return () => {
        buttonListeners.delete(listener);
      };
    },
    onDirectMessage(listener: (event: BotDirectMessageEvent) => void): () => void {
      dmListeners.add(listener);
      return () => {
        dmListeners.delete(listener);
      };
    },
    onDisconnect(listener: (reason: string) => void): () => void {
      disconnectListeners.add(listener);
      return () => {
        disconnectListeners.delete(listener);
      };
    },
    onError(listener: (error: unknown) => void): () => void {
      errorListeners.add(listener);
      return () => {
        errorListeners.delete(listener);
      };
    },
  };

  return {
    client,
    emitSlash(input: SlashEmitInput): void {
      const interaction: BotSlashCommandInteraction = {
        commandName: input.commandName,
        userId: input.userId ?? OWNER_ID,
        guildId: input.guildId === undefined ? TARGET_GUILD_ID : input.guildId,
        channelId: input.channelId === undefined ? SUPPORT_CHANNEL_ID : input.channelId,
        getSubcommand: () => input.subcommand ?? null,
        getStringOption: (name) => input.strings?.[name] ?? null,
        getBooleanOption: (name) => input.booleans?.[name] ?? null,
        getIntegerOption: (name) => input.integers?.[name] ?? null,
        replyEphemeral: async (payload) => {
          ephemeralReplies.push({ kind: 'slash', payload });
        },
      };
      for (const listener of [...slashListeners]) {
        listener(interaction);
      }
    },
    emitButton(input: ButtonEmitInput): void {
      const interaction: BotButtonInteraction = {
        customId: input.customId,
        userId: input.userId ?? OWNER_ID,
        guildId: input.guildId === undefined ? TARGET_GUILD_ID : input.guildId,
        channelId: input.channelId === undefined ? SUPPORT_CHANNEL_ID : input.channelId,
        replyEphemeral: async (payload) => {
          ephemeralReplies.push({ kind: 'button_reply', payload });
        },
        updateEphemeral: async (payload) => {
          ephemeralReplies.push({ kind: 'button_update', payload });
        },
      };
      for (const listener of [...buttonListeners]) {
        listener(interaction);
      }
    },
    emitBotDm(input: BotDmEmitInput): void {
      const event: BotDirectMessageEvent = {
        id: input.id ?? 'bot-dm-1',
        channelId: input.channelId ?? 'bot-dm-channel',
        isDm: input.isDm ?? true,
        authorId: input.authorId ?? OWNER_ID,
        authorIsBot: input.authorIsBot ?? false,
        content: input.content,
        replyPlainText: async (content) => {
          botDmReplies.push(content);
        },
      };
      for (const listener of [...dmListeners]) {
        listener(event);
      }
    },
    getDestroyCount(): number {
      return destroyCount;
    },
  };
}

function createFakeSelfbotTransport(
  ownerDmPayloads: RecordedOwnerDm[],
): FakeSelfbotTransportHarness {
  const readyListeners = new Set<() => void>();
  const messageListeners = new Set<(event: IncomingSelfbotMessageEvent) => void>();
  const disconnectListeners = new Set<(reason: string) => void>();
  const errorListeners = new Set<(error: unknown) => void>();
  let destroyCount = 0;
  let ownerDmFailureEnabled = false;
  let dmMessageCounter = 0;

  const client: SelfbotTransportClient = {
    get userId(): string | null {
      return SELF_ID;
    },
    async login(): Promise<void> {
      for (const listener of [...readyListeners]) {
        listener();
      }
    },
    destroy(): void {
      destroyCount += 1;
    },
    async openDmChannel(userId: string): Promise<OwnerDmChannelHandle> {
      return {
        id: 'owner-dm-channel',
        async send(payload: SanitizedPlainTextPayload): Promise<{ readonly id: string }> {
          if (ownerDmFailureEnabled) {
            throw new Error(`Simulated Owner DM failure with token ${USER_TOKEN}`);
          }
          ownerDmPayloads.push({ recipientUserId: userId, payload });
          return { id: `owner-dm-${ownerDmPayloads.length}` };
        },
      };
    },
    onReady(listener: () => void): () => void {
      readyListeners.add(listener);
      return () => {
        readyListeners.delete(listener);
      };
    },
    onMessageCreate(
      listener: (event: IncomingSelfbotMessageEvent) => void,
    ): () => void {
      messageListeners.add(listener);
      return () => {
        messageListeners.delete(listener);
      };
    },
    onDisconnect(listener: (reason: string) => void): () => void {
      disconnectListeners.add(listener);
      return () => {
        disconnectListeners.delete(listener);
      };
    },
    onError(listener: (error: unknown) => void): () => void {
      errorListeners.add(listener);
      return () => {
        errorListeners.delete(listener);
      };
    },
  };

  return {
    client,
    emitUserDm(input: UserDmEmitInput): void {
      dmMessageCounter += 1;
      const event: IncomingSelfbotMessageEvent = {
        id: input.id ?? `user-dm-${dmMessageCounter}`,
        channelId: input.channelId ?? 'owner-dm-channel',
        channelType: input.channelType ?? 'DM',
        authorId: input.authorId ?? OWNER_ID,
        content: input.content,
        hasAttachments: input.hasAttachments ?? false,
      };
      for (const listener of [...messageListeners]) {
        listener(event);
      }
    },
    setOwnerDmFailure(enabled: boolean): void {
      ownerDmFailureEnabled = enabled;
    },
    getDestroyCount(): number {
      return destroyCount;
    },
  };
}

function createFakeWatcherEventSource(): FakeWatcherEventSourceHarness {
  const messageListeners = new Set<(event: WatcherMessageTriggerEvent) => void>();
  const channelListeners = new Set<(event: WatcherChannelTriggerEvent) => void>();

  return {
    source: {
      onGuildMessageCreate(listener) {
        messageListeners.add(listener);
        return () => {
          messageListeners.delete(listener);
        };
      },
      onGuildChannelCreate(listener) {
        channelListeners.add(listener);
        return () => {
          channelListeners.delete(listener);
        };
      },
    },
    emitMessage(event: WatcherMessageTriggerEvent): void {
      for (const listener of [...messageListeners]) {
        listener(event);
      }
    },
    emitChannel(event: WatcherChannelTriggerEvent): void {
      for (const listener of [...channelListeners]) {
        listener(event);
      }
    },
  };
}

function createFakeServerActionsTransport(
  sentServerMessages: RecordedServerMessage[],
  serverActionCalls: RecordedServerActionCall[],
): FakeServerActionsHarness {
  const assertTargetGuild = (guildId: string, operation: string): void => {
    if (guildId !== TARGET_GUILD_ID) {
      throw new Error(
        `Mock ServerActions transport received foreign guild ${guildId} for ${operation}`,
      );
    }
    serverActionCalls.push({ operation, guildId });
  };

  const channels: readonly ChannelSummary[] = [
    {
      id: SUPPORT_CHANNEL_ID,
      name: 'ticket-support',
      type: 'GUILD_TEXT',
      parentId: null,
      parentName: 'Tickets',
      archived: false,
      locked: false,
      url: `https://discord.com/channels/${TARGET_GUILD_ID}/${SUPPORT_CHANNEL_ID}`,
    },
    {
      id: SECOND_CHANNEL_ID,
      name: 'ticket-billing',
      type: 'GUILD_TEXT',
      parentId: null,
      parentName: 'Tickets',
      archived: false,
      locked: false,
      url: `https://discord.com/channels/${TARGET_GUILD_ID}/${SECOND_CHANNEL_ID}`,
    },
  ];

  const messages: readonly MessageSnapshot[] = [
    {
      id: MESSAGE_ID,
      channelId: SUPPORT_CHANNEL_ID,
      guildId: TARGET_GUILD_ID,
      url: `https://discord.com/channels/${TARGET_GUILD_ID}/${SUPPORT_CHANNEL_ID}/${MESSAGE_ID}`,
      createdAt: new Date().toISOString(),
      editedAt: null,
      author: {
        id: '555555555555555555',
        username: 'alice',
        displayName: 'Alice',
        bot: false,
      },
      content: 'Need help with my ticket',
      embeds: [],
      components: [],
      attachmentCount: 0,
      attachments: [],
    },
  ];

  const transport: ServerActionsTransport = {
    async resolveChannelGuild(channelId: string): Promise<ResolvedChannelGuild> {
      if (channelId === FOREIGN_CHANNEL_ID) {
        return { id: channelId, guildId: FOREIGN_GUILD_ID, type: 'GUILD_TEXT' };
      }
      return { id: channelId, guildId: TARGET_GUILD_ID, type: 'GUILD_TEXT' };
    },
    async listChannels(guildId: string): Promise<readonly ChannelSummary[]> {
      assertTargetGuild(guildId, 'listChannels');
      return channels;
    },
    async readMessages(
      guildId: string,
      channelId: string,
    ): Promise<readonly MessageSnapshot[]> {
      assertTargetGuild(guildId, 'readMessages');
      return messages.map((m) => ({ ...m, channelId }));
    },
    async searchMessages(
      guildId: string,
      options: { query: string },
    ): Promise<{ readonly totalMatched: number; readonly messages: readonly MessageSnapshot[] }> {
      assertTargetGuild(guildId, 'searchMessages');
      const matched = messages.filter((m) => m.content.includes(options.query));
      return { totalMatched: matched.length, messages: matched };
    },
    async getChannelInfo(
      guildId: string,
      channelId: string,
    ): Promise<ChannelInfo | null> {
      assertTargetGuild(guildId, 'getChannelInfo');
      const base = channels.find((c) => c.id === channelId) ?? channels[0]!;
      return {
        ...base,
        topic: 'Support tickets',
        position: 0,
        memberCount: 5,
        createdAt: new Date().toISOString(),
      };
    },
    async getMemberInfo(
      guildId: string,
      userId: string,
    ): Promise<MemberInfo | null> {
      assertTargetGuild(guildId, 'getMemberInfo');
      return {
        id: userId,
        username: 'member',
        displayName: 'Member',
        nickname: null,
        bot: false,
        joinedAt: new Date().toISOString(),
        roleIds: [],
        roleNames: [],
      };
    },
    async sendMessage(
      guildId: string,
      channelId: string,
      payload: SanitizedPlainTextPayload,
    ): Promise<{ readonly id: string }> {
      assertTargetGuild(guildId, 'sendMessage');
      sentServerMessages.push({
        guildId,
        channelId,
        content: payload.content ?? '',
      });
      return { id: MESSAGE_ID };
    },
    async replyMessage(
      guildId: string,
      channelId: string,
      payload: SanitizedPlainTextPayload,
    ): Promise<{ readonly id: string }> {
      assertTargetGuild(guildId, 'replyMessage');
      sentServerMessages.push({
        guildId,
        channelId,
        content: payload.content ?? '',
      });
      return { id: MESSAGE_ID };
    },
    async getMessageAuthorId(): Promise<string | null> {
      return SELF_ID;
    },
    async editMessage(
      guildId: string,
      _channelId: string,
      messageId: string,
    ): Promise<{ readonly id: string; readonly editedAt: string | null }> {
      assertTargetGuild(guildId, 'editMessage');
      return { id: messageId, editedAt: new Date().toISOString() };
    },
    async deleteMessage(guildId: string): Promise<void> {
      assertTargetGuild(guildId, 'deleteMessage');
    },
    async addReaction(guildId: string): Promise<void> {
      assertTargetGuild(guildId, 'addReaction');
    },
    async getMessageComponents(
      guildId: string,
    ): Promise<readonly MessageComponentMetadata[] | null> {
      assertTargetGuild(guildId, 'getMessageComponents');
      return [];
    },
    async clickButton(
      guildId: string,
      _channelId: string,
      _messageId: string,
      _button: ButtonComponentMetadata,
    ): Promise<void> {
      assertTargetGuild(guildId, 'clickButton');
    },
    async selectMenu(
      guildId: string,
      _channelId: string,
      _messageId: string,
      _menu: SelectMenuComponentMetadata,
      _values: readonly string[],
    ): Promise<void> {
      assertTargetGuild(guildId, 'selectMenu');
    },
    async sendSlashCommand(guildId: string): Promise<void> {
      assertTargetGuild(guildId, 'sendSlashCommand');
    },
    async manageChannel(
      guildId: string,
      input: ServerManageChannelTransportInput,
    ): Promise<ServerManageChannelResult> {
      assertTargetGuild(guildId, 'manageChannel');
      const channelId =
        'channelId' in input && input.channelId ? input.channelId : SUPPORT_CHANNEL_ID;
      return {
        action: input.action,
        guildId: TARGET_GUILD_ID,
        channelId,
        name: 'name' in input ? input.name : null,
        parentId: null,
        archived: input.action === 'archive' ? true : null,
        locked: input.action === 'lock' ? true : null,
        deleted: input.action === 'delete',
        url: `https://discord.com/channels/${TARGET_GUILD_ID}/${channelId}`,
      };
    },
    async manageRoles(guildId: string): Promise<void> {
      assertTargetGuild(guildId, 'manageRoles');
    },
  };

  return { transport };
}

function parseCopilotRequest(request: CopilotSpawnRequest): {
  prompt: string;
  mcpUrl: string;
  mcpHeaders: Record<string, string>;
} {
  const promptIdx = request.args.indexOf('-p');
  const prompt = promptIdx >= 0 ? request.args[promptIdx + 1] ?? '' : '';

  const configIdx = request.args.indexOf('--additional-mcp-config');
  const rawConfig = configIdx >= 0 ? request.args[configIdx + 1] : undefined;
  if (!rawConfig) {
    throw new Error('Copilot spawn request is missing --additional-mcp-config');
  }

  const parsed = JSON.parse(rawConfig) as {
    mcpServers?: Record<
      string,
      { url?: string; headers?: Record<string, string> }
    >;
  };
  const server = parsed.mcpServers?.glia;
  if (!server?.url) {
    throw new Error('Copilot spawn MCP config is missing glia server URL');
  }
  return {
    prompt,
    mcpUrl: server.url,
    mcpHeaders: server.headers ?? {},
  };
}

function createScriptedSpawner(
  scripts: CopilotScript[],
  spawnRequests: CopilotSpawnRequest[],
): CopilotProcessSpawner {
  return (request: CopilotSpawnRequest): SpawnedCopilotProcess => {
    spawnRequests.push(request);

    const stdout = new PassThrough();
    const stderr = new PassThrough();
    let settled = false;
    let resolveExit!: (value: {
      code: number | null;
      signal: NodeJS.Signals | null;
    }) => void;
    const exitPromise = new Promise<{
      code: number | null;
      signal: NodeJS.Signals | null;
    }>((resolve) => {
      resolveExit = resolve;
    });

    const settle = (result: CopilotScriptResult): void => {
      if (settled) return;
      settled = true;
      stdout.end(result.stdout ?? 'Completed');
      if (result.stderr) {
        stderr.end(result.stderr);
      } else {
        stderr.end();
      }
      resolveExit({ code: result.exitCode ?? 0, signal: null });
    };

    const fail = (error: unknown): void => {
      if (settled) return;
      settled = true;
      stdout.end();
      stderr.end(
        `Stub error: ${error instanceof Error ? error.message : String(error)}`,
      );
      resolveExit({ code: 1, signal: null });
    };

    const runScript = async (): Promise<void> => {
      const script = scripts.shift();
      if (!script) {
        fail(new Error('No scripted Copilot CLI handler registered'));
        return;
      }

      let client: Client | null = null;
      try {
        const { prompt, mcpUrl, mcpHeaders } = parseCopilotRequest(request);
        const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
          requestInit: { headers: mcpHeaders },
        });
        client = new Client({ name: 'glia-copilot-stub', version: '1.0.0' });
        await client.connect(transport);

        const context: CopilotStubContext = {
          request,
          prompt,
          mcpUrl,
          mcpHeaders,
          async callTool(name, args) {
            const result = await client!.callTool({
              name,
              arguments: args ?? {},
            });
            const content = (result as {
              content?: Array<{ type?: string; text?: string }>;
              isError?: boolean;
            }).content;
            const rawText =
              content?.find((c) => c.type === 'text' && typeof c.text === 'string')
                ?.text ?? '';
            let envelope: StubToolEnvelope;
            try {
              envelope = JSON.parse(rawText) as StubToolEnvelope;
            } catch {
              envelope = {
                ok: false,
                error: {
                  name: 'ParseError',
                  message: rawText || 'Empty MCP tool response',
                },
              };
            }
            return {
              isError: Boolean(
                (result as { isError?: boolean }).isError,
              ),
              envelope,
              rawText,
            };
          },
          async listTools() {
            const result = await client!.listTools();
            return result.tools.map((tool) => ({ name: tool.name }));
          },
        };

        const scriptResult = await script(context);
        await client.close();
        client = null;
        settle(scriptResult ?? {});
      } catch (error) {
        if (client) {
          try {
            await client.close();
          } catch {
            // ignore close failure during cleanup
          }
        }
        fail(error);
      }
    };

    void runScript();

    return {
      pid: 4242,
      stdout,
      stderr,
      exitPromise,
      kill: (signal) => {
        if (!settled) {
          settled = true;
          stdout.end();
          stderr.end();
          resolveExit({ code: null, signal: signal ?? 'SIGTERM' });
        }
        return true;
      },
    };
  };
}

export function createIntegrationHarness(
  options: IntegrationHarnessOptions = {},
): IntegrationHarness {
  const ephemeralReplies: RecordedEphemeralReply[] = [];
  const botDmReplies: string[] = [];
  const ownerDmPayloads: RecordedOwnerDm[] = [];
  const sentServerMessages: RecordedServerMessage[] = [];
  const serverActionCalls: RecordedServerActionCall[] = [];
  const registeredCommands: RESTPostAPIChatInputApplicationCommandsJSONBody[] = [];
  const spawnRequests: CopilotSpawnRequest[] = [];
  const diagnostics: RuntimeDiagnosticEvent[] = [];
  const scripts: CopilotScript[] = [...(options.scripts ?? [])];

  const fakeBot = createFakeBotTransport(ephemeralReplies, botDmReplies);
  const fakeSelfbot = createFakeSelfbotTransport(ownerDmPayloads);
  const fakeWatcher = createFakeWatcherEventSource();
  const fakeServerActions = createFakeServerActionsTransport(
    sentServerMessages,
    serverActionCalls,
  );
  const registerCommandsTransport: RegisterCommandsTransport = {
    async putGlobalCommands(_botClientId, commands) {
      registeredCommands.push(
        ...commands.map((command) => ({ ...command })),
      );
      return commands.map((command) => ({ name: command.name }));
    },
  };
  const processSpawner = createScriptedSpawner(scripts, spawnRequests);

  const config: GliaConfig = {
    botToken: BOT_TOKEN,
    botClientId: BOT_CLIENT_ID,
    userToken: USER_TOKEN,
    ownerUserId: OWNER_ID,
    targetGuildId: TARGET_GUILD_ID,
    sqliteDbPath: options.sqliteDbPath ?? ':memory:',
    interactionTimeoutMs: options.interactionTimeoutMs ?? 5_000,
    copilotCliPath: 'copilot',
    copilotCliTimeoutMs: options.copilotCliTimeoutMs ?? 10_000,
    toJSON(): Record<string, string | number> {
      return {};
    },
  };

  const runtime = createGliaRuntime({
    config,
    skipCommandRegistration: options.skipCommandRegistration ?? false,
    pacingOptions: { sleep: async () => {} },
    selfbotClientFactory: () => fakeSelfbot.client,
    botClientFactory: () => fakeBot.client,
    serverActionsTransportFactory: () => fakeServerActions.transport,
    watcherEventSourceFactory: () => fakeWatcher.source,
    registerCommandsTransport,
    processSpawner,
    onDiagnostic: (event) => {
      diagnostics.push(event);
      options.onDiagnostic?.(event);
    },
  });

  return {
    runtime,
    config,
    ephemeralReplies,
    botDmReplies,
    ownerDmPayloads,
    sentServerMessages,
    serverActionCalls,
    registeredCommands,
    spawnRequests,
    diagnostics,
    scripts,
    enqueueScript(script: CopilotScript): void {
      scripts.push(script);
    },
    emitSlash(input: SlashEmitInput): void {
      fakeBot.emitSlash(input);
    },
    emitButton(input: ButtonEmitInput): void {
      fakeBot.emitButton(input);
    },
    emitBotDm(input: BotDmEmitInput): void {
      fakeBot.emitBotDm(input);
    },
    emitUserDm(input: UserDmEmitInput): void {
      fakeSelfbot.emitUserDm(input);
    },
    emitWatcherMessage(event: WatcherMessageTriggerEvent): void {
      fakeWatcher.emitMessage(event);
    },
    emitWatcherChannel(event: WatcherChannelTriggerEvent): void {
      fakeWatcher.emitChannel(event);
    },
    setOwnerDmFailure(enabled: boolean): void {
      fakeSelfbot.setOwnerDmFailure(enabled);
    },
    getBotDestroyCount(): number {
      return fakeBot.getDestroyCount();
    },
    getSelfbotDestroyCount(): number {
      return fakeSelfbot.getDestroyCount();
    },
    async shutdown(): Promise<void> {
      await runtime.shutdown();
    },
  };
}

export async function waitForCondition(
  predicate: () => boolean,
  timeout = 5_000,
): Promise<void> {
  await vi.waitFor(
    () => {
      expect(predicate()).toBe(true);
    },
    { timeout, interval: 10 },
  );
}

export function assertPlainTextOwnerPayload(
  payload: SanitizedPlainTextPayload,
): void {
  const record = payload as unknown as Record<string, unknown>;
  expect(record.embeds).toBeUndefined();
  expect(record.components).toBeUndefined();
  expect(typeof payload.content === 'string' && payload.content.length > 0).toBe(true);
}

export function extractTaskEntityRefs(refs: readonly TaskEntityRef[]): string[] {
  return refs.map((ref) => `${ref.type}:${ref.id}`);
}
