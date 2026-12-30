import { ValidationError } from '../types/phase1.js';
import {
  DEFAULT_MAX_RATE_LIMIT_RETRIES,
  DEFAULT_METADATA_CACHE_TTL_MS,
  DEFAULT_RATE_LIMIT_FALLBACK_MS,
  PACING_MAX_DELAY_MS,
  PACING_MIN_DELAY_MS,
  PacingAbortedError,
  PacingRateLimitError,
  type MetadataCacheOptions,
  type PacingAbortReason,
  type PacingMiddlewareOptions,
  type PacingScheduleOptions,
  type RateLimitDetectionResult,
} from '../types/phase2.js';

interface CacheEntry<T> {
  readonly value: T;
  readonly cachedAtMs: number;
  readonly expiresAtMs: number;
}

interface QueuedCall<T> {
  readonly operation: (signal: AbortSignal) => Promise<T>;
  readonly callerSignal?: AbortSignal;
  readonly resolve: (value: T) => void;
  readonly reject: (reason?: unknown) => void;
}

function clamp01(val: number): number {
  if (!Number.isFinite(val) || val < 0) return 0;
  if (val >= 1) return 0.999999999999;
  return val;
}

function parsePositiveNumber(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return raw;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed.length === 0) return null;
    const num = Number(trimmed);
    if (Number.isFinite(num) && num > 0) {
      return num;
    }
  }
  return null;
}

function extractRetryAfterHeader(headers: unknown): unknown {
  if (headers === null || headers === undefined || typeof headers !== 'object') {
    return undefined;
  }
  const obj = headers as Record<string, unknown> & {
    get?: (name: string) => string | null;
  };
  if (typeof obj.get === 'function') {
    return obj.get('retry-after') ?? obj.get('Retry-After') ?? undefined;
  }
  for (const key of Object.keys(obj)) {
    if (key.toLowerCase() === 'retry-after') {
      return obj[key];
    }
  }
  return undefined;
}

export function extractRateLimitInfo(error: unknown): RateLimitDetectionResult {
  if (error === null || error === undefined || typeof error !== 'object') {
    return { isRateLimit: false, retryAfterMs: DEFAULT_RATE_LIMIT_FALLBACK_MS };
  }

  const err = error as Record<string, unknown>;
  const response =
    err.response && typeof err.response === 'object'
      ? (err.response as Record<string, unknown>)
      : undefined;

  const isRateLimit =
    err.name === 'RateLimitError' ||
    err.httpStatus === 429 ||
    err.status === 429 ||
    err.statusCode === 429 ||
    err.code === 429 ||
    response?.status === 429;

  if (!isRateLimit) {
    return { isRateLimit: false, retryAfterMs: DEFAULT_RATE_LIMIT_FALLBACK_MS };
  }

  // 1. Explicit millisecond fields
  const timeoutVal = parsePositiveNumber(err.timeout);
  if (timeoutVal !== null) {
    return { isRateLimit: true, retryAfterMs: Math.ceil(timeoutVal) };
  }

  const retryAfterMsVal = parsePositiveNumber(err.retryAfterMs);
  if (retryAfterMsVal !== null) {
    return { isRateLimit: true, retryAfterMs: Math.ceil(retryAfterMsVal) };
  }

  if (err.retryAfterUnit === 'ms') {
    const unitMs = parsePositiveNumber(err.retryAfter);
    if (unitMs !== null) {
      return { isRateLimit: true, retryAfterMs: Math.ceil(unitMs) };
    }
  }

  // 2. HTTP Retry-After header (seconds or HTTP-date)
  const headerRaw =
    extractRetryAfterHeader(err.headers) ??
    extractRetryAfterHeader(response?.headers);
  if (headerRaw !== undefined) {
    const headerSec = parsePositiveNumber(headerRaw);
    if (headerSec !== null) {
      return { isRateLimit: true, retryAfterMs: Math.ceil(headerSec * 1_000) };
    }
    if (typeof headerRaw === 'string') {
      const parsedDate = Date.parse(headerRaw);
      if (Number.isFinite(parsedDate)) {
        const delta = parsedDate - Date.now();
        if (delta > 0) {
          return { isRateLimit: true, retryAfterMs: Math.ceil(delta) };
        }
      }
    }
  }

  // 3. Discord body retry_after (seconds)
  const data =
    err.data && typeof err.data === 'object'
      ? (err.data as Record<string, unknown>)
      : response?.data && typeof response.data === 'object'
        ? (response.data as Record<string, unknown>)
        : undefined;
  const snakeVal = parsePositiveNumber(err.retry_after ?? data?.retry_after);
  if (snakeVal !== null) {
    return { isRateLimit: true, retryAfterMs: Math.ceil(snakeVal * 1_000) };
  }

  // 4. Generic retryAfter (seconds if non-integer or <= 60; ms if integer > 60)
  const genericVal = parsePositiveNumber(err.retryAfter);
  if (genericVal !== null) {
    if (!Number.isInteger(genericVal) || genericVal <= 60) {
      return { isRateLimit: true, retryAfterMs: Math.ceil(genericVal * 1_000) };
    }
    return { isRateLimit: true, retryAfterMs: Math.ceil(genericVal) };
  }

  // 5. Fallback
  return { isRateLimit: true, retryAfterMs: DEFAULT_RATE_LIMIT_FALLBACK_MS };
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new Error('Aborted'));
      return;
    }

    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new Error('Aborted'));
    };

    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);

    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export class PacingMiddleware {
  private readonly maxRateLimitRetries: number;
  private readonly defaultCacheTtlMs: number;
  private readonly now: () => number;
  private readonly random: () => number;
  private readonly sleepFn: (ms: number, signal?: AbortSignal) => Promise<void>;

  private readonly queue: Array<QueuedCall<unknown>> = [];
  private readonly cache = new Map<string, CacheEntry<unknown>>();
  private processing = false;
  private hasSettledRemoteCall = false;
  private lastSettledAtMs: number | null = null;
  private shutdownFlag = false;
  private shutdownController = new AbortController();

  constructor(options?: PacingMiddlewareOptions) {
    const maxRetries =
      options?.maxRateLimitRetries ?? DEFAULT_MAX_RATE_LIMIT_RETRIES;
    if (!Number.isSafeInteger(maxRetries) || maxRetries < 0) {
      throw new ValidationError(
        'PacingMiddleware maxRateLimitRetries must be a non-negative safe integer.',
      );
    }

    const defaultTtl =
      options?.defaultCacheTtlMs ?? DEFAULT_METADATA_CACHE_TTL_MS;
    if (!Number.isSafeInteger(defaultTtl) || defaultTtl <= 0) {
      throw new ValidationError(
        'PacingMiddleware defaultCacheTtlMs must be a positive safe integer.',
      );
    }

    this.maxRateLimitRetries = maxRetries;
    this.defaultCacheTtlMs = defaultTtl;
    this.now = options?.now ?? (() => Date.now());
    this.random = options?.random ?? (() => Math.random());
    this.sleepFn = options?.sleep ?? defaultSleep;
  }

  schedule<T>(
    operation: (signal: AbortSignal) => Promise<T>,
    options?: PacingScheduleOptions,
  ): Promise<T> {
    if (this.shutdownFlag) {
      return Promise.reject(new PacingAbortedError('shutdown'));
    }

    if (options?.signal?.aborted) {
      return Promise.reject(new PacingAbortedError('caller_abort'));
    }

    return new Promise<T>((resolve, reject) => {
      const entry: QueuedCall<unknown> = {
        operation: operation as (signal: AbortSignal) => Promise<unknown>,
        callerSignal: options?.signal,
        resolve: resolve as (value: unknown) => void,
        reject,
      };
      this.queue.push(entry);

      if (options?.signal) {
        const onQueuedAbort = () => {
          const idx = this.queue.indexOf(entry);
          if (idx !== -1) {
            this.queue.splice(idx, 1);
            reject(new PacingAbortedError('caller_abort'));
          }
        };
        options.signal.addEventListener('abort', onQueuedAbort, { once: true });
      }

      this.kickLoop();
    });
  }

  async getCachedOrFetch<T>(
    cacheKey: string,
    fetcher: (signal: AbortSignal) => Promise<T>,
    options?: MetadataCacheOptions,
  ): Promise<T> {
    const trimmedKey = cacheKey.trim();
    if (trimmedKey.length === 0) {
      throw new ValidationError(
        'PacingMiddleware cacheKey must be a non-empty string.',
      );
    }

    const ttlMs = options?.ttlMs ?? this.defaultCacheTtlMs;
    if (!Number.isSafeInteger(ttlMs) || ttlMs <= 0) {
      throw new ValidationError(
        'PacingMiddleware ttlMs must be a positive safe integer.',
      );
    }

    const existing = this.cache.get(trimmedKey);
    if (existing !== undefined) {
      if (this.now() < existing.expiresAtMs) {
        return existing.value as T;
      }
      this.cache.delete(trimmedKey);
    }

    const value = await this.schedule(fetcher, { signal: options?.signal });
    const cachedAtMs = this.now();
    this.cache.set(trimmedKey, {
      value,
      cachedAtMs,
      expiresAtMs: cachedAtMs + ttlMs,
    });
    return value;
  }

  invalidateCache(cacheKey?: string): void {
    if (cacheKey === undefined) {
      this.cache.clear();
      return;
    }
    this.cache.delete(cacheKey.trim());
  }

  getCacheSize(): number {
    return this.cache.size;
  }

  getPendingCount(): number {
    return this.queue.length;
  }

  isShutdown(): boolean {
    return this.shutdownFlag;
  }

  shutdown(): void {
    if (this.shutdownFlag) {
      return;
    }
    this.shutdownFlag = true;
    this.shutdownController.abort(new PacingAbortedError('shutdown'));
    this.cache.clear();

    const pending = this.queue.splice(0, this.queue.length);
    for (const item of pending) {
      item.reject(new PacingAbortedError('shutdown'));
    }
  }

  reopen(): void {
    this.shutdownFlag = false;
    this.shutdownController = new AbortController();
    this.hasSettledRemoteCall = false;
    this.lastSettledAtMs = null;
    this.cache.clear();
  }

  private drawDelayMs(): number {
    const span = PACING_MAX_DELAY_MS - PACING_MIN_DELAY_MS + 1;
    const raw = PACING_MIN_DELAY_MS + Math.floor(clamp01(this.random()) * span);
    return Math.min(PACING_MAX_DELAY_MS, Math.max(PACING_MIN_DELAY_MS, raw));
  }

  private createCombinedSignal(callerSignal?: AbortSignal): {
    signal: AbortSignal;
    getAbortReason: () => PacingAbortReason | null;
    cleanup: () => void;
  } {
    const combined = new AbortController();
    let abortReason: PacingAbortReason | null = null;

    const onShutdown = () => {
      abortReason = 'shutdown';
      combined.abort(new PacingAbortedError('shutdown'));
    };
    const onCaller = () => {
      if (abortReason === null) {
        abortReason = 'caller_abort';
      }
      combined.abort(new PacingAbortedError('caller_abort'));
    };

    if (this.shutdownController.signal.aborted) {
      onShutdown();
    } else if (callerSignal?.aborted) {
      onCaller();
    } else {
      this.shutdownController.signal.addEventListener('abort', onShutdown, {
        once: true,
      });
      callerSignal?.addEventListener('abort', onCaller, { once: true });
    }

    return {
      signal: combined.signal,
      getAbortReason: () => abortReason,
      cleanup: () => {
        this.shutdownController.signal.removeEventListener('abort', onShutdown);
        callerSignal?.removeEventListener('abort', onCaller);
      },
    };
  }

  private kickLoop(): void {
    if (this.processing) {
      return;
    }
    this.processing = true;
    void this.processQueue();
  }

  private async processQueue(): Promise<void> {
    try {
      while (this.queue.length > 0) {
        const next = this.queue.shift();
        if (!next) {
          break;
        }
        await this.executeItem(next);
      }
    } finally {
      this.processing = false;
    }
  }

  private async executeItem(item: QueuedCall<unknown>): Promise<void> {
    if (this.shutdownFlag) {
      item.reject(new PacingAbortedError('shutdown'));
      return;
    }
    if (item.callerSignal?.aborted) {
      item.reject(new PacingAbortedError('caller_abort'));
      return;
    }

    const { signal, getAbortReason, cleanup } = this.createCombinedSignal(
      item.callerSignal,
    );

    try {
      if (this.hasSettledRemoteCall && this.lastSettledAtMs !== null) {
        const targetDelayMs = this.drawDelayMs();
        const elapsedMs = Math.max(0, this.now() - this.lastSettledAtMs);
        const remainingMs = Math.max(0, targetDelayMs - elapsedMs);
        if (remainingMs > 0) {
          await this.sleepWithAbort(remainingMs, signal, getAbortReason);
        }
      }

      if (signal.aborted) {
        throw new PacingAbortedError(getAbortReason() ?? 'caller_abort');
      }

      let attempts = 0;
      let lastRetryAfterMs = DEFAULT_RATE_LIMIT_FALLBACK_MS;

      while (true) {
        attempts += 1;
        try {
          const result = await item.operation(signal);
          this.hasSettledRemoteCall = true;
          this.lastSettledAtMs = this.now();
          item.resolve(result);
          return;
        } catch (error) {
          if (signal.aborted) {
            this.hasSettledRemoteCall = true;
            this.lastSettledAtMs = this.now();
            throw new PacingAbortedError(getAbortReason() ?? 'caller_abort');
          }

          const rateInfo = extractRateLimitInfo(error);
          if (!rateInfo.isRateLimit) {
            this.hasSettledRemoteCall = true;
            this.lastSettledAtMs = this.now();
            throw error;
          }

          lastRetryAfterMs = rateInfo.retryAfterMs;
          if (attempts > this.maxRateLimitRetries) {
            this.hasSettledRemoteCall = true;
            this.lastSettledAtMs = this.now();
            throw new PacingRateLimitError(attempts, lastRetryAfterMs);
          }

          await this.sleepWithAbort(lastRetryAfterMs, signal, getAbortReason);
        }
      }
    } catch (error) {
      item.reject(error);
    } finally {
      cleanup();
    }
  }

  private async sleepWithAbort(
    ms: number,
    signal: AbortSignal,
    getAbortReason: () => PacingAbortReason | null,
  ): Promise<void> {
    try {
      await this.sleepFn(ms, signal);
    } catch (error) {
      if (signal.aborted) {
        throw new PacingAbortedError(getAbortReason() ?? 'caller_abort');
      }
      throw error;
    }
    if (signal.aborted) {
      throw new PacingAbortedError(getAbortReason() ?? 'caller_abort');
    }
  }
}
