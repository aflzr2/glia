import type { RESTPostAPIChatInputApplicationCommandsJSONBody } from 'discord.js';
import type { SingleGuildGuard } from '../account/guildGuard.js';
import type { InteractionBus } from '../core/interactionBus.js';
import type { TaskQueue } from '../core/taskQueue.js';
import type { MemoryRepository } from '../db/memoryRepository.js';
import type { WatcherRepository } from '../db/watcherRepository.js';
import type {
  PendingInteractionSnapshot,
  QueueSnapshot,
} from './phase1.js';
import type { UserAccountReadinessSnapshot } from './phase2.js';

export const BOT_MAX_EPHEMERAL_LENGTH = 2_000;
export const MAX_WATCH_INTERACTIVE_ROWS = 5;
export const MAX_WATCH_ALERT_SNIPPET_CHARS = 300;
export const WATCH_BUTTON_CUSTOM_ID_PREFIX = 'glia:watch:';

export type WatchButtonAction = 'toggle' | 'delete';

export interface ParsedWatchButtonCustomId {
  readonly action: WatchButtonAction;
  readonly watcherId: number;
}

export interface BotActionButtonDescriptor {
  readonly customId: string;
  readonly label: string;
  readonly style: 'primary' | 'secondary' | 'success' | 'danger';
  readonly disabled?: boolean;
}

export interface BotActionRowDescriptor {
  readonly buttons: readonly BotActionButtonDescriptor[];
}

export interface BotEphemeralReplyPayload {
  readonly content: string;
  readonly components?: readonly BotActionRowDescriptor[];
}

export interface BotSlashCommandInteraction {
  readonly commandName: string;
  readonly userId: string;
  readonly guildId: string | null;
  readonly channelId: string | null;
  getSubcommand(required?: boolean): string | null;
  getStringOption(name: string, required?: boolean): string | null;
  getBooleanOption(name: string, required?: boolean): boolean | null;
  getIntegerOption(name: string, required?: boolean): number | null;
  replyEphemeral(payload: BotEphemeralReplyPayload): Promise<void>;
}

export interface BotButtonInteraction {
  readonly customId: string;
  readonly userId: string;
  readonly guildId: string | null;
  readonly channelId: string | null;
  replyEphemeral(payload: BotEphemeralReplyPayload): Promise<void>;
  updateEphemeral(payload: BotEphemeralReplyPayload): Promise<void>;
}

export interface BotDirectMessageEvent {
  readonly id: string;
  readonly channelId: string;
  readonly isDm: boolean;
  readonly authorId: string;
  readonly authorIsBot: boolean;
  readonly content: string;
  replyPlainText(content: string): Promise<void>;
}

export type BotDmRoutingDecision =
  | { readonly decision: 'ignored_non_dm' }
  | { readonly decision: 'ignored_self' }
  | { readonly decision: 'ignored_unauthorized' }
  | { readonly decision: 'ignored_empty' }
  | { readonly decision: 'rejected_shutting_down' }
  | {
      readonly decision: 'routed_to_interaction';
      readonly taskId: number;
      readonly interactionOutcome: 'replied' | 'cancelled';
    }
  | { readonly decision: 'triggered_cancel'; readonly cancelledTaskId: number | null }
  | { readonly decision: 'enqueued_task'; readonly taskId: number };

export interface BotCommandContext {
  readonly ownerUserId: string;
  readonly targetGuildId: string;
  readonly guildGuard: SingleGuildGuard;
  readonly taskQueue: TaskQueue;
  readonly interactionBus: InteractionBus;
  readonly memoryRepository: MemoryRepository;
  readonly watcherRepository: WatcherRepository;
  readonly getUserAccountReadiness: () => UserAccountReadinessSnapshot;
  readonly isShuttingDown: () => boolean;
}

export interface OperationalStatusSnapshot {
  readonly queue: QueueSnapshot;
  readonly pendingInteraction: PendingInteractionSnapshot | null;
  readonly userAccount: UserAccountReadinessSnapshot;
}

export type BotClientReadinessState =
  | 'disconnected'
  | 'connecting'
  | 'ready'
  | 'shutting_down';

export interface BotClientReadinessSnapshot {
  readonly state: BotClientReadinessState;
  readonly isReady: boolean;
  readonly botUserId: string | null;
  readonly ownerUserId: string;
  readonly targetGuildId: string;
}

export interface BotTransportClient {
  readonly userId: string | null;
  login(token: string): Promise<void>;
  destroy(): Promise<void> | void;
  onReady(listener: () => void): () => void;
  onSlashCommand(
    listener: (interaction: BotSlashCommandInteraction) => void,
  ): () => void;
  onButtonInteraction(
    listener: (interaction: BotButtonInteraction) => void,
  ): () => void;
  onDirectMessage(
    listener: (event: BotDirectMessageEvent) => void,
  ): () => void;
  onDisconnect(listener: (reason: string) => void): () => void;
  onError(listener: (error: unknown) => void): () => void;
}

export interface RegisterCommandsTransport {
  putGlobalCommands(
    botClientId: string,
    commands: readonly RESTPostAPIChatInputApplicationCommandsJSONBody[],
  ): Promise<readonly { readonly name: string }[]>;
}

export interface RegisterGlobalCommandsOptions {
  readonly botToken: string;
  readonly botClientId: string;
  readonly secretsToRedact?: readonly string[];
  readonly transport?: RegisterCommandsTransport;
}

export interface RegisterGlobalCommandsResult {
  readonly registeredCount: number;
  readonly commandNames: readonly string[];
}

export interface BotDiagnosticEvent {
  readonly level: 'warn' | 'error';
  readonly event:
    | 'startup_failed'
    | 'unexpected_disconnect'
    | 'client_error'
    | 'interaction_error'
    | 'dm_error';
  readonly message: string;
}

export interface WatcherMessageTriggerEvent {
  readonly kind: 'message_create';
  readonly guildId: string | null;
  readonly channelId: string;
  readonly channelName: string | null;
  readonly parentName: string | null;
  readonly messageId: string;
  readonly authorId: string;
  readonly authorUsername: string;
  readonly authorDisplayName: string;
  readonly content: string;
}

export interface WatcherChannelTriggerEvent {
  readonly kind: 'channel_create';
  readonly guildId: string | null;
  readonly channelId: string;
  readonly channelName: string;
  readonly parentName: string | null;
  readonly channelType: string;
}

export type WatcherTriggerEvent =
  | WatcherMessageTriggerEvent
  | WatcherChannelTriggerEvent;

export interface WatcherEventSource {
  onGuildMessageCreate(
    listener: (event: WatcherMessageTriggerEvent) => void,
  ): () => void;
  onGuildChannelCreate(
    listener: (event: WatcherChannelTriggerEvent) => void,
  ): () => void;
}

export interface WatcherDiagnosticEvent {
  readonly level: 'warn' | 'error';
  readonly event: 'alert_delivery_failed' | 'evaluation_error';
  readonly message: string;
}

export type WatcherEvaluationOutcome =
  | { readonly status: 'ignored_shutting_down' }
  | { readonly status: 'ignored_foreign_guild' }
  | { readonly status: 'ignored_self_author' }
  | { readonly status: 'no_match'; readonly evaluatedCount: number }
  | {
      readonly status: 'alert_sent';
      readonly matchedWatcherIds: readonly number[];
      readonly url: string;
    }
  | {
      readonly status: 'alert_failed';
      readonly matchedWatcherIds: readonly number[];
      readonly url: string;
      readonly errorMessage: string;
    };

export type GliaRuntimeState =
  | 'idle'
  | 'starting'
  | 'running'
  | 'shutting_down'
  | 'stopped';

export interface RuntimeDiagnosticEvent {
  readonly level: 'warn' | 'error';
  readonly event:
    | 'startup_rollback'
    | 'fallback_dm_failed'
    | 'user_dm_ack_failed'
    | 'shutdown_step_error';
  readonly message: string;
}

export class BotCommandRegistrationError extends Error {
  override readonly cause?: Error;

  constructor(message: string, cause?: Error) {
    super(message);
    this.name = 'BotCommandRegistrationError';
    if (cause !== undefined) {
      this.cause = cause;
    }
  }
}

export class BotLifecycleError extends Error {
  readonly currentState: BotClientReadinessState;
  readonly action: 'start' | 'shutdown';

  constructor(
    currentState: BotClientReadinessState,
    action: 'start' | 'shutdown',
  ) {
    super(`Cannot perform "${action}" while BotClient is in state "${currentState}".`);
    this.name = 'BotLifecycleError';
    this.currentState = currentState;
    this.action = action;
  }
}

export class GliaRuntimeLifecycleError extends Error {
  readonly currentState: GliaRuntimeState;
  readonly action: 'start' | 'shutdown';

  constructor(currentState: GliaRuntimeState, action: 'start' | 'shutdown') {
    super(
      `Cannot perform "${action}" while GliaRuntime is in state "${currentState}".`,
    );
    this.name = 'GliaRuntimeLifecycleError';
    this.currentState = currentState;
    this.action = action;
  }
}
