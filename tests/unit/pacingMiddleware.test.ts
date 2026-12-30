import { describe, expect, it, vi } from 'vitest';
import { PacingMiddleware, extractRateLimitInfo } from '../../src/account/pacingMiddleware.js';
import { ValidationError } from '../../src/types/phase1.js';
import {
  PacingAbortedError,
  PacingRateLimitError,
} from '../../src/types/phase2.js';

function createClock(random: () => number = () => 0) {
  let time = 0;
  const sleeps: number[] = [];
  const pacing = new PacingMiddleware({
    now: () => time,
    random,
    sleep: async (ms) => {
      sleeps.push(ms);
      time += ms;
    },
  });

  return {
    pacing,
    sleeps,
    now: () => time,
    setNow: (next: number) => {
      time = next;
    },
  };
}

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('PacingMiddleware', () => {
  it('executes the first call without delay and applies fresh randomized 1-2 second waits thereafter', async () => {
    const clock = createClock(() => 0);
    const calls = vi.fn(async () => 'ok');

    await clock.pacing.schedule(calls);
    expect(clock.sleeps).toEqual([]);
    await clock.pacing.schedule(calls);
    expect(clock.sleeps).toEqual([1_000]);

    const upperBoundClock = createClock(() => 1);
    await upperBoundClock.pacing.schedule(async () => 'first');
    await upperBoundClock.pacing.schedule(async () => 'second');
    expect(upperBoundClock.sleeps).toEqual([2_000]);
  });

  it('serializes scheduled work strictly in FIFO order', async () => {
    const clock = createClock();
    const firstOperationStarted = deferred();
    const releaseFirst = deferred();
    const events: string[] = [];
    let active = 0;
    let maxActive = 0;

    const operation = (name: string, waitForRelease = false) =>
      clock.pacing.schedule(async () => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        events.push(`start:${name}`);
        if (waitForRelease) {
          firstOperationStarted.resolve();
          await releaseFirst.promise;
        }
        events.push(`end:${name}`);
        active -= 1;
        return name;
      });

    const first = operation('first', true);
    await firstOperationStarted.promise;
    const second = operation('second');
    const third = operation('third');
    releaseFirst.resolve();

    await expect(Promise.all([first, second, third])).resolves.toEqual([
      'first',
      'second',
      'third',
    ]);
    expect(events).toEqual([
      'start:first',
      'end:first',
      'start:second',
      'end:second',
      'start:third',
      'end:third',
    ]);
    expect(maxActive).toBe(1);
    expect(clock.sleeps).toEqual([1_000, 1_000]);
  });

  it('normalizes HTTP headers, body seconds, timeout milliseconds, and malformed fallback values', () => {
    expect(
      extractRateLimitInfo({
        status: 429,
        headers: { 'Retry-After': '1.25' },
      }),
    ).toEqual({ isRateLimit: true, retryAfterMs: 1_250 });
    expect(
      extractRateLimitInfo({
        name: 'RateLimitError',
        data: { retry_after: 0.25 },
      }),
    ).toEqual({ isRateLimit: true, retryAfterMs: 250 });
    expect(
      extractRateLimitInfo({ code: 429, timeout: 100.2 }),
    ).toEqual({ isRateLimit: true, retryAfterMs: 101 });
    expect(
      extractRateLimitInfo({ response: { status: 429 }, retryAfter: 'invalid' }),
    ).toEqual({ isRateLimit: true, retryAfterMs: 1_000 });
    expect(extractRateLimitInfo(new Error('ordinary error'))).toEqual({
      isRateLimit: false,
      retryAfterMs: 1_000,
    });
  });

  it('retries 429 responses in the same slot and rejects after the configured retry limit', async () => {
    const clock = createClock();
    const operation = vi
      .fn<(_: AbortSignal) => Promise<string>>()
      .mockRejectedValueOnce({ statusCode: 429, retry_after: 0.4 })
      .mockRejectedValueOnce({ status: 429, timeout: 500 })
      .mockRejectedValueOnce({ name: 'RateLimitError' });
    const pacing = new PacingMiddleware({
      maxRateLimitRetries: 2,
      now: clock.now,
      random: () => 0,
      sleep: async (ms) => {
        clock.sleeps.push(ms);
        clock.setNow(clock.now() + ms);
      },
    });

    await expect(pacing.schedule(operation)).rejects.toMatchObject({
      name: 'PacingRateLimitError',
      attempts: 3,
      lastRetryAfterMs: 1_000,
    } satisfies Partial<PacingRateLimitError>);
    expect(operation).toHaveBeenCalledTimes(3);
    expect(clock.sleeps).toEqual([400, 500]);
  });

  it('propagates non-429 errors without retry and keeps the queue usable', async () => {
    const clock = createClock();
    const error = new Error('failed');
    const firstOperation = vi.fn(async () => {
      throw error;
    });

    await expect(clock.pacing.schedule(firstOperation)).rejects.toBe(error);
    await expect(clock.pacing.schedule(async () => 'recovered')).resolves.toBe(
      'recovered',
    );
    expect(firstOperation).toHaveBeenCalledOnce();
    expect(clock.sleeps).toEqual([1_000]);
  });

  it('caches metadata until expiry, then supports key and full invalidation', async () => {
    const clock = createClock();
    const fetcher = vi
      .fn(async () => `value-${vi.mocked(fetcher).mock.calls.length}`);

    // The first miss schedules a remote call; a hit must not consume pacing.
    await expect(
      clock.pacing.getCachedOrFetch(' metadata ', fetcher, { ttlMs: 100 }),
    ).resolves.toBe('value-1');
    await expect(
      clock.pacing.getCachedOrFetch('metadata', fetcher, { ttlMs: 100 }),
    ).resolves.toBe('value-1');
    expect(fetcher).toHaveBeenCalledOnce();
    expect(clock.pacing.getCacheSize()).toBe(1);
    expect(clock.sleeps).toEqual([]);

    clock.setNow(100);
    await expect(
      clock.pacing.getCachedOrFetch('metadata', fetcher, { ttlMs: 100 }),
    ).resolves.toBe('value-2');
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(clock.sleeps).toEqual([900]);

    clock.pacing.invalidateCache('metadata');
    expect(clock.pacing.getCacheSize()).toBe(0);
    await clock.pacing.getCachedOrFetch('metadata', fetcher);
    await clock.pacing.getCachedOrFetch('other', fetcher);
    expect(clock.pacing.getCacheSize()).toBe(2);
    clock.pacing.invalidateCache();
    expect(clock.pacing.getCacheSize()).toBe(0);
  });

  it('does not cache rejected fetches', async () => {
    const clock = createClock();
    const fetcher = vi
      .fn<(_: AbortSignal) => Promise<string>>()
      .mockRejectedValueOnce(new Error('network failure'))
      .mockResolvedValueOnce('loaded');

    await expect(
      clock.pacing.getCachedOrFetch('metadata', fetcher),
    ).rejects.toThrow('network failure');
    expect(clock.pacing.getCacheSize()).toBe(0);
    await expect(
      clock.pacing.getCachedOrFetch('metadata', fetcher),
    ).resolves.toBe('loaded');
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(clock.pacing.getCacheSize()).toBe(1);
  });

  it('aborts only a caller waiting for pacing and lets later callers proceed', async () => {
    const sleepStarted = deferred();
    let time = 0;
    let blockNextSleep = true;
    const sleep = vi.fn((ms: number, signal?: AbortSignal) => {
      if (blockNextSleep) {
        blockNextSleep = false;
        sleepStarted.resolve();
        return new Promise<void>((_resolve, reject) => {
          signal?.addEventListener('abort', () => reject(signal.reason), {
            once: true,
          });
        });
      }
      time += ms;
      return Promise.resolve();
    });
    const pacing = new PacingMiddleware({
      now: () => time,
      random: () => 0,
      sleep,
    });
    const firstOperation = vi.fn(async () => 'first');
    await pacing.schedule(firstOperation);

    const controller = new AbortController();
    const abortedCall = pacing.schedule(async () => 'must-not-run', {
      signal: controller.signal,
    });
    await sleepStarted.promise;
    controller.abort();
    await expect(abortedCall).rejects.toMatchObject({
      name: 'PacingAbortedError',
      reason: 'caller_abort',
    } satisfies Partial<PacingAbortedError>);

    await expect(pacing.schedule(async () => 'next')).resolves.toBe('next');
    expect(firstOperation).toHaveBeenCalledOnce();
    expect(sleep).toHaveBeenCalledTimes(2);
  });

  it('aborts a caller during Retry-After backoff without retrying its operation', async () => {
    const sleepStarted = deferred();
    const operation = vi.fn(async () => {
      throw { status: 429, retry_after: 10 };
    });
    const pacing = new PacingMiddleware({
      sleep: (_ms, signal) =>
        new Promise<void>((_resolve, reject) => {
          sleepStarted.resolve();
          signal?.addEventListener('abort', () => reject(signal.reason), {
            once: true,
          });
        }),
    });
    const controller = new AbortController();
    const result = pacing.schedule(operation, { signal: controller.signal });

    await sleepStarted.promise;
    controller.abort();
    await expect(result).rejects.toMatchObject({
      name: 'PacingAbortedError',
      reason: 'caller_abort',
    } satisfies Partial<PacingAbortedError>);
    expect(operation).toHaveBeenCalledOnce();
  });

  it('rejects active and queued work on shutdown, then reopens with fresh pacing state', async () => {
    const sleepStarted = deferred();
    const time = 0;
    const sleep = vi.fn((_ms: number, signal?: AbortSignal) => {
      sleepStarted.resolve();
      return new Promise<void>((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(signal.reason), {
          once: true,
        });
      });
    });
    const pacing = new PacingMiddleware({
      now: () => time,
      random: () => 0,
      sleep,
    });

    await pacing.getCachedOrFetch('cached', async () => 'cached-value');
    expect(pacing.getCacheSize()).toBe(1);
    const active = pacing.schedule(async () => 'must-not-run');
    await sleepStarted.promise;
    const queued = pacing.schedule(async () => 'also-must-not-run');
    pacing.shutdown();

    await expect(active).rejects.toMatchObject({
      name: 'PacingAbortedError',
      reason: 'shutdown',
    } satisfies Partial<PacingAbortedError>);
    await expect(queued).rejects.toMatchObject({
      name: 'PacingAbortedError',
      reason: 'shutdown',
    } satisfies Partial<PacingAbortedError>);
    expect(pacing.isShutdown()).toBe(true);
    expect(pacing.getCacheSize()).toBe(0);
    await expect(pacing.schedule(async () => 'blocked')).rejects.toBeInstanceOf(
      PacingAbortedError,
    );

    pacing.reopen();
    expect(pacing.isShutdown()).toBe(false);
    await expect(pacing.schedule(async () => 'reopened')).resolves.toBe(
      'reopened',
    );
    expect(sleep).toHaveBeenCalledTimes(1);
  });

  it('validates retry and cache TTL configuration', async () => {
    expect(() => new PacingMiddleware({ maxRateLimitRetries: -1 })).toThrow(
      ValidationError,
    );
    expect(() => new PacingMiddleware({ defaultCacheTtlMs: 0 })).toThrow(
      ValidationError,
    );
    const pacing = new PacingMiddleware();
    await expect(
      pacing.getCachedOrFetch('   ', async () => 'unused'),
    ).rejects.toThrow(ValidationError);
    await expect(
      pacing.getCachedOrFetch('key', async () => 'unused', { ttlMs: 0 }),
    ).rejects.toThrow(ValidationError);
  });
});
