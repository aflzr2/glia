import type { TaskRepository } from '../db/taskRepository.js';
import type { InteractionBus } from './interactionBus.js';
import {
  QueueShutdownError,
  type CancelTaskResult,
  type CreateTaskInput,
  type InteractionOutcome,
  type QueueSnapshot,
  type TaskExecutionContext,
  type TaskExecutionResult,
  type TaskExecutor,
  type TaskRecord,
  type TaskWaitParams,
} from '../types/phase1.js';

export interface TaskQueueOptions {
  taskRepository: TaskRepository;
  interactionBus: InteractionBus;
  executor: TaskExecutor;
}

interface ActiveTaskState {
  task: TaskRecord;
  controller: AbortController;
  cancelRequested: boolean;
  cancelSummary?: string;
  timedOutMs: number | null;
  settlementPromise: Promise<TaskRecord>;
}

const MAX_SUMMARY_LENGTH = 1000;

function truncateSummary(text: string): string {
  if (text.length <= MAX_SUMMARY_LENGTH) {
    return text;
  }
  return `${text.slice(0, MAX_SUMMARY_LENGTH - 3)}...`;
}

export class TaskQueue {
  private readonly taskRepository: TaskRepository;
  private readonly interactionBus: InteractionBus;
  private readonly executor: TaskExecutor;
  private readonly queued: TaskRecord[] = [];
  private active: ActiveTaskState | null = null;
  private draining = false;
  private shuttingDown = false;
  private idleResolvers: Array<() => void> = [];

  constructor(options: TaskQueueOptions) {
    this.taskRepository = options.taskRepository;
    this.interactionBus = options.interactionBus;
    this.executor = options.executor;
  }

  enqueue(input: CreateTaskInput): TaskRecord {
    if (this.shuttingDown) {
      throw new QueueShutdownError();
    }

    const record = this.taskRepository.create(input);
    this.queued.push(record);
    this.scheduleDrain();
    return record;
  }

  getSnapshot(): QueueSnapshot {
    return {
      activeTask: this.active ? { ...this.active.task } : null,
      queuedCount: this.queued.length,
      queuedTasks: this.queued.map((t) => ({ ...t })),
      isShuttingDown: this.shuttingDown,
    };
  }

  async cancelActive(summary?: string): Promise<CancelTaskResult> {
    return this.cancelActiveInternal(summary, 'external_cancel');
  }

  async cancelTask(taskId: number, summary?: string): Promise<CancelTaskResult> {
    if (this.active && this.active.task.id === taskId) {
      return this.cancelActiveInternal(summary, 'external_cancel');
    }

    const queuedIndex = this.queued.findIndex((t) => t.id === taskId);
    if (queuedIndex !== -1) {
      this.queued.splice(queuedIndex, 1);
      const cancelledTask = this.taskRepository.transitionStatus(taskId, 'cancelled', {
        summary: summary ? truncateSummary(summary) : 'Task cancelled while queued.',
      });
      this.notifyIdleIfReady();
      return { cancelled: true, task: cancelledTask };
    }

    const existing = this.taskRepository.getById(taskId);
    if (!existing) {
      return { cancelled: false, reason: 'not_found' };
    }

    return { cancelled: false, reason: 'already_terminal', task: existing };
  }

  whenIdle(): Promise<void> {
    if (!this.draining && this.active === null && this.queued.length === 0) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      this.idleResolvers.push(resolve);
    });
  }

  async shutdown(summary?: string): Promise<void> {
    this.shuttingDown = true;

    const queuedCopy = this.queued.splice(0, this.queued.length);
    const queuedSummary = summary ? truncateSummary(summary) : 'Task cancelled during graceful shutdown.';
    for (const item of queuedCopy) {
      this.taskRepository.transitionStatus(item.id, 'cancelled', {
        summary: queuedSummary,
      });
    }

    if (this.active) {
      await this.cancelActiveInternal(
        summary ?? 'Task cancelled during graceful shutdown.',
        'shutdown',
      );
    }

    await this.whenIdle();
  }

  private async cancelActiveInternal(
    summary: string | undefined,
    reason: 'external_cancel' | 'shutdown',
  ): Promise<CancelTaskResult> {
    const current = this.active;
    if (!current) {
      return { cancelled: false, reason: 'no_active_task' };
    }

    current.cancelRequested = true;
    if (summary !== undefined) {
      current.cancelSummary = truncateSummary(summary);
    }

    this.interactionBus.cancelPending({ taskId: current.task.id, reason });
    current.controller.abort();

    const settledTask = await current.settlementPromise;
    return { cancelled: true, task: settledTask };
  }

  private scheduleDrain(): void {
    if (this.draining) {
      return;
    }
    this.draining = true;
    void this.drainLoop();
  }

  private async drainLoop(): Promise<void> {
    try {
      while (this.queued.length > 0 && !this.shuttingDown) {
        const nextTask = this.queued.shift();
        if (!nextTask) {
          break;
        }
        await this.runTask(nextTask);
      }
    } finally {
      this.draining = false;
      this.notifyIdleIfReady();
    }
  }

  private async runTask(queuedTask: TaskRecord): Promise<void> {
    const runningTask = this.taskRepository.transitionStatus(queuedTask.id, 'running');
    const controller = new AbortController();

    let resolveSettlement!: (task: TaskRecord) => void;
    const settlementPromise = new Promise<TaskRecord>((resolve) => {
      resolveSettlement = resolve;
    });

    const state: ActiveTaskState = {
      task: runningTask,
      controller,
      cancelRequested: false,
      timedOutMs: null,
      settlementPromise,
    };
    this.active = state;

    const context: TaskExecutionContext = {
      get task(): TaskRecord {
        return state.task;
      },
      signal: controller.signal,
      waitForOwner: async (params: TaskWaitParams): Promise<InteractionOutcome> => {
        state.task = this.taskRepository.transitionStatus(state.task.id, 'waiting_owner');

        const outcome = await this.interactionBus.waitForOwnerReply({
          taskId: state.task.id,
          mode: params.mode,
          prompt: params.prompt,
          timeoutMs: params.timeoutMs,
          signal: controller.signal,
        });

        if (outcome.status === 'replied') {
          state.task = this.taskRepository.transitionStatus(state.task.id, 'running');
        } else if (outcome.status === 'cancelled') {
          state.cancelRequested = true;
          if (outcome.reason === 'owner_keyword' && !state.cancelSummary) {
            state.cancelSummary = 'Task cancelled by owner reply.';
          }
          controller.abort();
        } else if (outcome.status === 'timed_out') {
          state.timedOutMs = outcome.timeoutMs;
        }

        return outcome;
      },
    };

    let executionResult: TaskExecutionResult | void = undefined;
    let executionError: unknown;
    let threw = false;

    try {
      executionResult = await this.executor(context);
    } catch (error) {
      threw = true;
      executionError = error;
    }

    let finalTask: TaskRecord;
    try {
      if (state.cancelRequested) {
        finalTask = this.taskRepository.transitionStatus(state.task.id, 'cancelled', {
          summary: state.cancelSummary ?? 'Task cancelled.',
        });
      } else if (state.timedOutMs !== null) {
        finalTask = this.taskRepository.transitionStatus(state.task.id, 'failed', {
          summary: truncateSummary(
            `Task timed out waiting for owner reply after ${state.timedOutMs} ms.`,
          ),
        });
      } else if (threw) {
        const message =
          executionError instanceof Error
            ? executionError.message
            : typeof executionError === 'string'
              ? executionError
              : 'Unknown task execution error.';
        finalTask = this.taskRepository.transitionStatus(state.task.id, 'failed', {
          summary: truncateSummary(message || 'Task failed with an error.'),
        });
      } else {
        const nextStatus = executionResult?.status ?? 'completed';
        const rawSummary = executionResult?.summary ?? null;
        finalTask = this.taskRepository.transitionStatus(state.task.id, nextStatus, {
          summary: rawSummary !== null ? truncateSummary(rawSummary) : null,
          entityRefs: executionResult?.entityRefs,
        });
      }
    } finally {
      this.active = null;
      resolveSettlement(finalTask!);
    }
  }

  private notifyIdleIfReady(): void {
    if (!this.draining && this.active === null && this.queued.length === 0) {
      const resolvers = this.idleResolvers.splice(0, this.idleResolvers.length);
      for (const resolve of resolvers) {
        resolve();
      }
    }
  }
}
