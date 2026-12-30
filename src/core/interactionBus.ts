import {
  DISCORD_SNOWFLAKE_REGEX,
  ENV_DEFAULTS,
  InteractionAlreadyPendingError,
  ValidationError,
  type IncomingDmMessage,
  type InteractionBusOptions,
  type InteractionOutcome,
  type InteractionResolutionResult,
  type InteractionWaitRequest,
  type PendingInteractionSnapshot,
} from '../types/phase1.js';

interface ActivePendingInteraction {
  readonly snapshot: PendingInteractionSnapshot;
  readonly resolve: (outcome: InteractionOutcome) => void;
  readonly cleanup: () => void;
}

function isCancelKeyword(trimmedText: string): boolean {
  return trimmedText === 'الغ' || trimmedText.toLowerCase() === 'cancel';
}

export class InteractionBus {
  private readonly ownerUserId: string;
  private readonly defaultTimeoutMs: number;
  private readonly now: () => Date;
  private pending: ActivePendingInteraction | null = null;

  constructor(options: InteractionBusOptions) {
    const ownerUserId = options.ownerUserId.trim();
    if (!DISCORD_SNOWFLAKE_REGEX.test(ownerUserId)) {
      throw new ValidationError('InteractionBus ownerUserId must be a valid 17-20 digit Discord snowflake.');
    }

    const defaultTimeoutMs = options.defaultTimeoutMs ?? ENV_DEFAULTS.INTERACTION_TIMEOUT_MS;
    if (!Number.isSafeInteger(defaultTimeoutMs) || defaultTimeoutMs <= 0) {
      throw new ValidationError('InteractionBus defaultTimeoutMs must be a positive safe integer.');
    }

    this.ownerUserId = ownerUserId;
    this.defaultTimeoutMs = defaultTimeoutMs;
    this.now = options.now ?? (() => new Date());
  }

  hasPending(): boolean {
    return this.pending !== null;
  }

  getPending(): PendingInteractionSnapshot | null {
    if (!this.pending) {
      return null;
    }
    return { ...this.pending.snapshot };
  }

  waitForOwnerReply(request: InteractionWaitRequest): Promise<InteractionOutcome> {
    if (this.pending !== null) {
      throw new InteractionAlreadyPendingError(this.pending.snapshot.taskId);
    }

    const timeoutMs = request.timeoutMs ?? this.defaultTimeoutMs;
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) {
      throw new ValidationError('Interaction wait timeoutMs must be a positive safe integer.');
    }

    if (request.signal?.aborted) {
      return Promise.resolve({
        status: 'cancelled',
        reason: 'external_cancel',
        resolvedAt: this.now().toISOString(),
      });
    }

    const createdDate = this.now();
    const createdAt = createdDate.toISOString();
    const expiresAt = new Date(createdDate.getTime() + timeoutMs).toISOString();

    const snapshot: PendingInteractionSnapshot = Object.freeze({
      taskId: request.taskId,
      mode: request.mode,
      prompt: request.prompt,
      createdAt,
      expiresAt,
    });

    return new Promise<InteractionOutcome>((resolve) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;

      const onAbort = () => {
        settle({
          status: 'cancelled',
          reason: 'external_cancel',
          resolvedAt: this.now().toISOString(),
        });
      };

      const cleanup = () => {
        if (timer !== undefined) {
          clearTimeout(timer);
          timer = undefined;
        }
        if (request.signal) {
          request.signal.removeEventListener('abort', onAbort);
        }
        if (this.pending?.snapshot === snapshot) {
          this.pending = null;
        }
      };

      const settle = (outcome: InteractionOutcome) => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        resolve(outcome);
      };

      this.pending = {
        snapshot,
        resolve: settle,
        cleanup,
      };

      if (request.signal) {
        request.signal.addEventListener('abort', onAbort, { once: true });
      }

      timer = setTimeout(() => {
        settle({
          status: 'timed_out',
          timeoutMs,
          resolvedAt: this.now().toISOString(),
        });
      }, timeoutMs);
    });
  }

  handleOwnerMessage(message: IncomingDmMessage): InteractionResolutionResult {
    if (message.senderId.trim() !== this.ownerUserId) {
      return { handled: false, reason: 'unauthorized_sender' };
    }

    if (this.pending === null) {
      return { handled: false, reason: 'no_pending_interaction' };
    }

    const trimmed = message.text.trim();
    if (trimmed.length === 0) {
      return { handled: false, reason: 'empty_message' };
    }

    const active = this.pending;
    const resolvedAt = this.now().toISOString();

    if (isCancelKeyword(trimmed)) {
      active.resolve({
        status: 'cancelled',
        reason: 'owner_keyword',
        source: message.source,
        resolvedAt,
      });
      return {
        handled: true,
        outcome: 'cancelled',
        taskId: active.snapshot.taskId,
      };
    }

    active.resolve({
      status: 'replied',
      replyText: message.text,
      source: message.source,
      resolvedAt,
    });
    return {
      handled: true,
      outcome: 'replied',
      taskId: active.snapshot.taskId,
    };
  }

  cancelPending(options?: {
    taskId?: number;
    reason?: 'external_cancel' | 'shutdown';
  }): boolean {
    if (this.pending === null) {
      return false;
    }

    if (options?.taskId !== undefined && this.pending.snapshot.taskId !== options.taskId) {
      return false;
    }

    const active = this.pending;
    active.resolve({
      status: 'cancelled',
      reason: options?.reason ?? 'external_cancel',
      resolvedAt: this.now().toISOString(),
    });
    return true;
  }
}
