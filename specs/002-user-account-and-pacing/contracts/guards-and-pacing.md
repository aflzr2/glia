# Module Contracts: Guards & Pacing Middleware

**Feature**: `002-user-account-and-pacing` | **Modules**:
- `src/account/guildGuard.ts`
- `src/account/plainTextGuard.ts`
- `src/account/pacingMiddleware.ts`

All types and errors referenced below live in `src/types/phase2.ts` (with `DISCORD_SNOWFLAKE_REGEX` and `ValidationError` imported from `src/types/phase1.js`).

---

## 1. `SingleGuildGuard` (`src/account/guildGuard.ts`)

### Public API

```typescript
export class SingleGuildGuard {
  constructor(targetGuildId: string);

  readonly targetGuildId: string;

  isTargetGuild(guildId: string | null | undefined): boolean;

  assertGuildId(
    guildId: string | null | undefined,
    operation?: string,
  ): string;

  assertResourceGuild(
    resource: GuardedGuildResource | null | undefined,
    operation?: string,
  ): string;

  assertChannelInTargetGuild(
    channel: GuardedGuildResource | null | undefined,
    operation?: string,
  ): string;

  guardOperation<T>(
    guildId: string | null | undefined,
    operation: string,
    fn: (validatedGuildId: string) => Promise<T> | T,
  ): Promise<T>;
}
```

### Behavioral Contract
1. **Construction**: Trims `targetGuildId`; validates against `DISCORD_SNOWFLAKE_REGEX`. Throws `ValidationError` if missing or malformed. Stores immutably with zero multi-guild support or override flags.
2. **`assertGuildId(guildId, operation)`**:
   - Rejects `null`, `undefined`, non-string, empty/whitespace-only string, non-snowflake string, or any snowflake `!== this.targetGuildId` by throwing `SingleGuildGuardError` immediately (synchronously).
   - Returns `this.targetGuildId` on match.
3. **`assertResourceGuild(resource, operation)` / `assertChannelInTargetGuild(channel, operation)`**:
   - Extracts `const rawGuildId = resource?.guildId ?? resource?.guild?.id ?? null`.
   - Delegates to `assertGuildId(rawGuildId, operation)`. Never defaults to `this.targetGuildId` when `rawGuildId` is absent.
4. **`guardOperation(guildId, operation, fn)`**:
   - Calls `assertGuildId(guildId, operation)` **before** invoking `fn`. If validation fails, `fn` is guaranteed to be called `0` times.

---

## 2. `PlainTextGuard` (`src/account/plainTextGuard.ts`)

### Public API

```typescript
export class PlainTextGuard {
  validate(payload: OutboundMessageInput): SanitizedPlainTextPayload;
}

export function sanitizePlainTextPayload(
  payload: OutboundMessageInput,
): SanitizedPlainTextPayload;

export function toSelfbotSendOptions(
  payload: SanitizedPlainTextPayload,
): SelfbotPlainTextSendOptions;
```

Where:
```typescript
export interface SelfbotPlainTextSendOptions {
  readonly content?: string;
  readonly files?: ReadonlyArray<{
    readonly attachment: Buffer;
    readonly name: string;
  }>;
  readonly reply?: {
    readonly messageReference: string;
  };
}
```

### Behavioral Contract
1. **Input validation**:
   - Rejects non-object / `null` payloads with `PlainTextGuardError('invalid_payload')`.
   - Inspects all own enumerable keys of `payload`:
     - **`embeds`**: if `undefined`, `null`, or `Array.isArray(v) && v.length === 0` → strip/omit. Otherwise → throw `PlainTextGuardError('embeds_forbidden', ['embeds'])`.
     - **`embed`**: if `undefined` or `null` → strip/omit. Otherwise → throw `PlainTextGuardError('embeds_forbidden', ['embed'])`.
     - **`components`**: if `undefined`, `null`, or `Array.isArray(v) && v.length === 0` → strip/omit. Otherwise → throw `PlainTextGuardError('components_forbidden', ['components'])`.
     - **`stickers` / `poll` / `activity` / `forward` / `buttons` / `actionRows` / `files`**: if `undefined`, `null`, or `Array.isArray(v) && v.length === 0` → strip/omit. Otherwise → throw `PlainTextGuardError('rich_field_forbidden', [key])`.
     - **Any other key not in `{'content', 'attachments', 'replyToMessageId', 'embeds', 'components', 'embed', 'stickers', 'poll', 'activity', 'forward', 'buttons', 'actionRows', 'files'}`**: if value is `!== undefined` → throw `PlainTextGuardError('unknown_field', [key])`.
2. **`content` validation**:
   - When `content !== undefined && content !== null`:
     - Must be `typeof content === 'string'` (else `PlainTextGuardError('invalid_content')`).
     - Must satisfy `content.length <= DISCORD_MAX_MESSAGE_LENGTH` (`2_000`) (else `PlainTextGuardError('content_too_long')`).
3. **`replyToMessageId` validation**:
   - When `replyToMessageId !== undefined && replyToMessageId !== null`:
     - Must be a string matching `DISCORD_SNOWFLAKE_REGEX` (else `PlainTextGuardError('invalid_reply_target')`).
4. **`attachments` validation**:
   - When `attachments !== undefined && attachments !== null`:
     - Must be an array (else `PlainTextGuardError('invalid_attachment')`).
     - For each item:
       - `filename` must be a non-empty string with `filename === filename.trim()`, no `/`, `\`, `..`, or control chars (`[\x00-\x1f\x7f]`) (else `PlainTextGuardError('invalid_attachment_filename')`), a case-insensitive `.txt` or `.md` extension (else `PlainTextGuardError('disallowed_attachment_type')`), and a non-empty trimmed stem before the extension (not starting with `.`, else `PlainTextGuardError('invalid_attachment_filename')`).
       - `content` must be a `string` (converted via `Buffer.from(content, 'utf8')`) or `Buffer`, with `0 < buffer.byteLength <= MAX_PLAIN_TEXT_ATTACHMENT_BYTES` (`8 MiB`).
       - Violations throw `PlainTextGuardError` (`invalid_attachment_filename`, `disallowed_attachment_type`, `empty_attachment`, or `attachment_too_large`).
5. **Non-empty check**:
   - Payload MUST contain either non-empty trimmed `content` (`content.trim().length > 0`) OR at least one valid attachment (`attachments.length > 0`). Otherwise throws `PlainTextGuardError('empty_payload')`.
6. **Clean output**:
   - Returns an `Object.freeze`d `SanitizedPlainTextPayload` containing **only** populated allowed fields (`content`, `attachments`, `replyToMessageId`). `toSelfbotSendOptions()` converts it directly for `discord.js-selfbot-v13` with zero `embeds`, `components`, `stickers`, or `poll` keys.

---

## 3. `PacingMiddleware` (`src/account/pacingMiddleware.ts`)

### Public API

```typescript
export function extractRateLimitInfo(error: unknown): RateLimitDetectionResult;

export class PacingMiddleware {
  constructor(options?: PacingMiddlewareOptions);

  schedule<T>(
    operation: (signal: AbortSignal) => Promise<T>,
    options?: PacingScheduleOptions,
  ): Promise<T>;

  getCachedOrFetch<T>(
    cacheKey: string,
    fetcher: (signal: AbortSignal) => Promise<T>,
    options?: MetadataCacheOptions,
  ): Promise<T>;

  invalidateCache(cacheKey?: string): void;

  getCacheSize(): number;

  getPendingCount(): number;

  isShutdown(): boolean;

  shutdown(): void;

  reopen(): void;
}
```

### Behavioral Contract
1. **Construction & No Bypass / No Speed Profiles**:
   - Validates `maxRateLimitRetries` (if provided, must be a non-negative safe integer; default `3`) and `defaultCacheTtlMs` (if provided, must be a positive safe integer; default `60_000`), throwing `ValidationError` on invalid values.
   - Delay bounds are fixed constants `PACING_MIN_DELAY_MS = 1_000` and `PACING_MAX_DELAY_MS = 2_000`. Neither constructor options nor `schedule()` options accept delay bounds, speed profiles, or bypass flags.
2. **Serialization & Inter-Call Timing**:
   - Calls submitted via `schedule()` execute strictly one at a time in FIFO submission order.
   - First remote call after construction or `reopen()` executes immediately with **0 ms** preceding sleep.
   - Every subsequent remote call draws a fresh randomized integer delay `targetDelayMs` in `[1_000, 2_000]` inclusive using `1_000 + Math.floor(clamp01(random()) * 1_001)` (clamped to `[1_000, 2_000]`).
   - Waits `remainingMs = Math.max(0, targetDelayMs - Math.max(0, now() - lastSettledAtMs))` before invoking `operation(effectiveSignal)`.
   - After `operation()` settles (resolves, rejects with non-429 error, or exhausts 429 retries), records `hasSettledRemoteCall = true` and `lastSettledAtMs = now()`.
3. **Cancellation & Shutdown**:
   - If middleware is shut down (`isShutdown() === true`), `schedule()` rejects immediately with `PacingAbortedError('shutdown')`.
   - If caller `options.signal` aborts while queued, during the 1–2s pacing wait, or during a `429` backoff wait:
     - Only that caller's promise rejects promptly with `PacingAbortedError('caller_abort')`.
     - Subsequent queued calls proceed normally without stalling.
     - If aborted before `operation()` was invoked, `lastSettledAtMs` is NOT overwritten.
   - Calling `shutdown()`:
     - Marks middleware shut down, aborts internal shutdown `AbortController`, rejects all queued/waiting calls with `PacingAbortedError('shutdown')`, and clears the TTL metadata cache.
   - Calling `reopen()` (used by `SelfbotClient` if restarted after clean shutdown):
     - Resets shutdown flag, creates a fresh shutdown `AbortController`, resets `hasSettledRemoteCall = false` / `lastSettledAtMs = null`, and ensures cache is empty.
4. **HTTP `429` Detection & Retry-After Normalization (`extractRateLimitInfo`)**:
   - Detects `429` from:
     - `error.name === 'RateLimitError'`
     - `error.httpStatus === 429`, `error.status === 429`, `error.statusCode === 429`, `error.code === 429`, or `error.response?.status === 429`
   - Normalizes `retryAfterMs` (rounded up with `Math.ceil`):
     1. Explicit ms fields (`RateLimitError.timeout`, `error.retryAfterMs`, or `retryAfterUnit === 'ms'`) → `Math.ceil(val)`.
     2. HTTP header (`headers['retry-after']` / `headers.get('retry-after')`) → numeric seconds `* 1_000` (or positive HTTP-date delta).
     3. Discord body `retry_after` → seconds `* 1_000`.
     4. Generic `retryAfter` → seconds `* 1_000` if non-integer or `<= 60`; milliseconds if integer `> 60`.
     5. Missing, zero, negative, `NaN`, or malformed → `DEFAULT_RATE_LIMIT_FALLBACK_MS` (`1_000` ms).
   - Retries up to `maxRateLimitRetries` (default `3`) inside the same serialized slot; if all retries return `429`, records `lastSettledAtMs = now()` and throws `PacingRateLimitError(attempts, lastRetryAfterMs)`.
   - Non-429 errors are NOT retried, record `lastSettledAtMs = now()`, and propagate verbatim while keeping the queue healthy.
5. **Metadata TTL Cache (`getCachedOrFetch`)**:
   - Validates `cacheKey.trim().length > 0` and optional `ttlMs` (positive safe integer).
   - If entry exists and `now() < entry.expiresAtMs` → returns cached `entry.value` immediately without calling `schedule()` or consuming a pacing delay.
   - If missing or expired → removes stale entry, invokes `schedule(fetcher, { signal })`, stores `{ value, cachedAtMs: now(), expiresAtMs: now() + ttlMs }` ONLY on fulfillment, and returns `value`. Rejected fetches are never cached.
   - `invalidateCache(key)` removes `key`; `invalidateCache()` clears all entries.
