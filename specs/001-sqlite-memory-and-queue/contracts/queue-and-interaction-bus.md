# Contract: Sequential Task Queue & Owner Interaction Bridge (`src/core/*`)

**Feature**: `001-sqlite-memory-and-queue` | **Spec Requirements**: FR-007, FR-022 through FR-035

---

## 1. Owner Interaction Bridge (`src/core/interactionBus.ts`)

```ts
export type InteractionMode = 'ask_owner' | 'need-approval';
export type DmSource = 'bot_dm' | 'user_dm';

export interface InteractionBusOptions {
  ownerUserId: string;
  defaultTimeoutMs?: number; // default: 1_200_000 (20 minutes)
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

export class InteractionBus {
  constructor(options: InteractionBusOptions);

  hasPending(): boolean;
  getPending(): PendingInteractionSnapshot | null;
  waitForOwnerReply(request: InteractionWaitRequest): Promise<InteractionOutcome>;
  handleOwnerMessage(message: IncomingDmMessage): InteractionResolutionResult;
  cancelPending(options?: {
    taskId?: number;
    reason?: 'external_cancel' | 'shutdown';
  }): boolean;
}
```

### Behavioral Guarantees
- **Strict Owner Lock (FR-029)**: `handleOwnerMessage()` ignores any message where `senderId !== ownerUserId` (`{ handled: false, reason: 'unauthorized_sender' }`), leaving the pending wait intact.
- **Dual DM Channel Routing (FR-030)**: Accepts valid owner messages equally from `source: 'bot_dm'` and `source: 'user_dm'`.
- **No Pending Wait**: Returns `{ handled: false, reason: 'no_pending_interaction' }` when idle so callers know the owner's DM is not answering a prompt.
- **Empty/Whitespace Replies**: Returns `{ handled: false, reason: 'empty_message' }` and keeps the wait active.
- **Exact Cancellation Keywords (FR-031)**: Trimmed exact match against `'الغ'` or case-insensitive `'cancel'` settles as `{ status: 'cancelled', reason: 'owner_keyword', source, resolvedAt }`. Any multi-word instruction containing those words (e.g., `"cancel only the second one"`) resolves as `{ status: 'replied', replyText: message.text, ... }` with verbatim text.
- **Single Pending Wait Guard**: Calling `waitForOwnerReply()` while another wait is pending throws `InteractionAlreadyPendingError`.
- **Timeout & Resource Cleanup (FR-033, FR-034)**: Enforces `request.timeoutMs ?? defaultTimeoutMs`. Always clears timers, detaches `AbortSignal` listeners, and clears pending state before resolving on every path (replied, keyword cancelled, externally cancelled, shutdown, or timed out).

---

## 2. Sequential Single-Worker Task Queue (`src/core/taskQueue.ts`)

```ts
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

export interface TaskQueueOptions {
  taskRepository: TaskRepository;
  interactionBus: InteractionBus;
  executor: TaskExecutor;
}

export class TaskQueue {
  constructor(options: TaskQueueOptions);

  enqueue(input: CreateTaskInput): TaskRecord;
  getSnapshot(): QueueSnapshot;
  cancelActive(summary?: string): Promise<CancelTaskResult>;
  cancelTask(taskId: number, summary?: string): Promise<CancelTaskResult>;
  whenIdle(): Promise<void>;
  shutdown(summary?: string): Promise<void>;
}
```

### Behavioral Guarantees
- **Single-Worker FIFO Execution (FR-022)**: At most 1 task is active (`running` or `waiting_owner`) at any moment. Tasks start strictly in enqueue order.
- **Persistent Lifecycle Sync (FR-024)**:
  - `enqueue()` persists `queued` via `taskRepository.create()`.
  - Worker transitions `queued -> running` before invoking `executor(context)`.
  - `context.waitForOwner()` transitions `running -> waiting_owner`, awaits `interactionBus.waitForOwnerReply(...)` bound to `context.signal`, and transitions `waiting_owner -> running` when resolved with `'replied'` (supporting multiple `running <-> waiting_owner` cycles per task).
- **Cancellation & Concurrency Safety (FR-025, FR-026)**:
  - Cancelling an active/waiting task immediately cancels any pending `InteractionBus` wait, aborts `context.signal`, **awaits executor settlement**, persists `cancelled`, and only then advances to the next queued task.
  - Owner keyword cancellation (`'الغ'` / `'cancel'`) during `waitForOwner()` aborts `context.signal` and guarantees finalization as `cancelled`.
  - Late executor returns or thrown errors after cancellation are ignored and NEVER overwrite `cancelled`.
  - Cancelling a queued task removes it from the FIFO array and persists `queued -> cancelled` immediately without interrupting the active task.
  - Cancelling a non-existent or already-terminal task returns `{ cancelled: false, reason: 'not_found' | 'already_terminal' }` without throwing.
- **Interaction Timeout Finalization (FR-033)**: When a task terminates due to an interaction timeout (`outcome.status === 'timed_out'`), the queue persists `failed` with a clear timeout summary (never `cancelled`, unless explicit cancellation already occurred).
- **Error Isolation (FR-027)**: Uncaught executor errors persist `failed` (with a safe truncated summary <= 1,000 chars), release the active slot, and automatically advance to the next queued task.
- **Graceful Shutdown (FR-007)**: `shutdown()` rejects subsequent `enqueue()` calls with `QueueShutdownError`, marks all unstarted queued tasks as `cancelled`, cancels any active task and pending interaction wait (`reason: 'shutdown'`), and awaits full executor settlement before resolving.
