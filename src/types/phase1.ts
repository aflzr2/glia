export const DISCORD_SNOWFLAKE_REGEX = /^\d{17,20}$/;

export const ENV_DEFAULTS = {
  SQLITE_DB_PATH: './data/glia.db',
  INTERACTION_TIMEOUT_MS: 1_200_000,
  COPILOT_CLI_PATH: 'copilot',
  COPILOT_CLI_TIMEOUT_MS: 300_000,
} as const;

export interface GliaConfig {
  readonly botToken: string;
  readonly botClientId: string;
  readonly userToken: string;
  readonly ownerUserId: string;
  readonly targetGuildId: string;
  readonly sqliteDbPath: string;
  readonly interactionTimeoutMs: number;
  readonly copilotCliPath: string;
  readonly copilotCliTimeoutMs: number;
  toJSON(): Record<string, string | number>;
}

export interface EnvValidationIssue {
  readonly key: string;
  readonly message: string;
}

export class EnvValidationError extends Error {
  readonly invalidKeys: readonly string[];
  readonly issues: readonly EnvValidationIssue[];

  constructor(issues: EnvValidationIssue[]) {
    const keys = Array.from(new Set(issues.map((i) => i.key)));
    const summary = issues.map((i) => `${i.key}: ${i.message}`).join('; ');
    super(`Invalid environment configuration (${keys.join(', ')}): ${summary}`);
    this.name = 'EnvValidationError';
    this.invalidKeys = Object.freeze(keys);
    this.issues = Object.freeze(issues.map((i) => Object.freeze({ ...i })));
  }
}

export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

export class TaskNotFoundError extends Error {
  readonly taskId: number;

  constructor(taskId: number) {
    super(`Task #${taskId} was not found.`);
    this.name = 'TaskNotFoundError';
    this.taskId = taskId;
  }
}

export class InvalidTaskTransitionError extends Error {
  readonly taskId: number;
  readonly fromStatus: TaskStatus;
  readonly toStatus: TaskStatus;

  constructor(taskId: number, fromStatus: TaskStatus, toStatus: TaskStatus) {
    super(`Invalid task transition for task #${taskId}: ${fromStatus} -> ${toStatus}`);
    this.name = 'InvalidTaskTransitionError';
    this.taskId = taskId;
    this.fromStatus = fromStatus;
    this.toStatus = toStatus;
  }
}

export class InteractionAlreadyPendingError extends Error {
  readonly activeTaskId: number;

  constructor(activeTaskId: number) {
    super(`An owner interaction is already pending for task #${activeTaskId}.`);
    this.name = 'InteractionAlreadyPendingError';
    this.activeTaskId = activeTaskId;
  }
}

export class QueueShutdownError extends Error {
  constructor(message = 'TaskQueue is shutting down and no longer accepts new tasks.') {
    super(message);
    this.name = 'QueueShutdownError';
  }
}

export type MemoryCategory = 'entity_id' | 'playbook' | 'preference' | 'fact';

export const MEMORY_CATEGORIES: readonly MemoryCategory[] = [
  'entity_id',
  'playbook',
  'preference',
  'fact',
] as const;

export interface MemoryRecord {
  readonly id: number;
  readonly key: string;
  readonly category: MemoryCategory;
  readonly content: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface SaveMemoryInput {
  key: string;
  category: MemoryCategory;
  content: string;
}

export interface ListMemoriesOptions {
  category?: MemoryCategory;
  limit?: number;
}

export type TaskStatus =
  | 'queued'
  | 'running'
  | 'waiting_owner'
  | 'completed'
  | 'cancelled'
  | 'failed';

export type TerminalTaskStatus = 'completed' | 'cancelled' | 'failed';

export type TaskEntityRefType = 'channel' | 'message' | 'user' | 'role';

export interface TaskEntityRef {
  readonly type: TaskEntityRefType;
  readonly id: string;
  readonly label: string;
  readonly channelId?: string;
}

export interface TaskRecord {
  readonly id: number;
  readonly prompt: string;
  readonly needApproval: boolean;
  readonly sourceChannelId: string | null;
  readonly status: TaskStatus;
  readonly summary: string | null;
  readonly entityRefs: readonly TaskEntityRef[];
  readonly createdAt: string;
  readonly completedAt: string | null;
}

export interface CompactTaskPointer {
  readonly taskId: number;
  readonly status: TerminalTaskStatus;
  readonly summary: string | null;
  readonly entityRefs: readonly TaskEntityRef[];
}

export interface CreateTaskInput {
  prompt: string;
  needApproval?: boolean;
  sourceChannelId?: string | null;
}

export interface TransitionTaskOptions {
  summary?: string | null;
  entityRefs?: readonly TaskEntityRef[];
}

export interface SearchTaskHistoryOptions {
  limit?: number;
}

export interface ReconcileStaleTasksResult {
  readonly reconciledCount: number;
  readonly taskIds: readonly number[];
}

export interface WatcherRecord {
  readonly id: number;
  readonly ruleText: string;
  readonly isActive: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export type InteractionMode = 'ask_owner' | 'need-approval';
export type DmSource = 'bot_dm' | 'user_dm';

export interface InteractionBusOptions {
  ownerUserId: string;
  defaultTimeoutMs?: number;
  now?: () => Date;
}

export interface InteractionWaitRequest {
  taskId: number;
  mode: InteractionMode;
  prompt: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface PendingInteractionSnapshot {
  readonly taskId: number;
  readonly mode: InteractionMode;
  readonly prompt: string;
  readonly createdAt: string;
  readonly expiresAt: string;
}

export type InteractionOutcome =
  | {
      readonly status: 'replied';
      readonly replyText: string;
      readonly source: DmSource;
      readonly resolvedAt: string;
    }
  | {
      readonly status: 'cancelled';
      readonly reason: 'owner_keyword' | 'external_cancel' | 'shutdown';
      readonly source?: DmSource;
      readonly resolvedAt: string;
    }
  | {
      readonly status: 'timed_out';
      readonly timeoutMs: number;
      readonly resolvedAt: string;
    };

export interface IncomingDmMessage {
  senderId: string;
  text: string;
  source: DmSource;
}

export type InteractionResolutionResult =
  | {
      readonly handled: true;
      readonly outcome: 'replied' | 'cancelled';
      readonly taskId: number;
    }
  | {
      readonly handled: false;
      readonly reason: 'unauthorized_sender' | 'no_pending_interaction' | 'empty_message';
    };

export interface TaskWaitParams {
  mode: InteractionMode;
  prompt: string;
  timeoutMs?: number;
}

export interface TaskExecutionContext {
  readonly task: TaskRecord;
  readonly signal: AbortSignal;
  waitForOwner(params: TaskWaitParams): Promise<InteractionOutcome>;
}

export interface TaskExecutionResult {
  status?: 'completed' | 'failed' | 'cancelled';
  summary?: string | null;
  entityRefs?: readonly TaskEntityRef[];
}

export type TaskExecutor = (
  context: TaskExecutionContext,
) => Promise<TaskExecutionResult | void>;

export interface QueueSnapshot {
  readonly activeTask: TaskRecord | null;
  readonly queuedCount: number;
  readonly queuedTasks: readonly TaskRecord[];
  readonly isShuttingDown: boolean;
}

export type CancelTaskResult =
  | {
      readonly cancelled: true;
      readonly task: TaskRecord;
    }
  | {
      readonly cancelled: false;
      readonly reason: 'no_active_task' | 'not_found' | 'already_terminal';
      readonly task?: TaskRecord;
    };
