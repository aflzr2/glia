# Module Contracts: Owner DM Sender & User Account Runtime

**Feature**: `002-user-account-and-pacing` | **Modules**:
- `src/account/ownerDmSender.ts`
- `src/account/selfbotClient.ts`

---

## 1. `OwnerDmSender` (`src/account/ownerDmSender.ts`)

### Transport Seam

```typescript
export interface OwnerDmChannelHandle {
  readonly id: string;
  send(
    payload: SanitizedPlainTextPayload,
    signal?: AbortSignal,
  ): Promise<{ readonly id: string }>;
}

export interface OwnerDmTransport {
  assertReady(): void;
  openOwnerDmChannel(
    ownerUserId: string,
    signal?: AbortSignal,
  ): Promise<OwnerDmChannelHandle>;
  sanitizeError?(error: unknown): Error;
}

export interface OwnerDmSenderOptions {
  readonly ownerUserId: string;
  readonly pacingMiddleware: PacingMiddleware;
  readonly plainTextGuard: PlainTextGuard;
  readonly transport: OwnerDmTransport;
}
```

### Public API

```typescript
export class OwnerDmSender {
  constructor(options: OwnerDmSenderOptions);

  readonly ownerUserId: string;

  send(
    text: string,
    options?: SendOwnerDmOptions,
  ): Promise<OwnerDmSendResult>;

  sendPayload(
    payload: OutboundMessageInput,
    options?: {
      readonly recipientUserId?: string;
      readonly signal?: AbortSignal;
    },
  ): Promise<OwnerDmSendResult>;

  invalidateDmChannelCache(): void;

  hasCachedDmChannel(): boolean;
}
```

### Behavioral Contract
1. **Permanent Owner Lock (FR-020, Clarification #4)**:
   - Constructor validates `ownerUserId` against `DISCORD_SNOWFLAKE_REGEX` (throws `ValidationError` if invalid).
   - If `options?.recipientUserId !== undefined && options.recipientUserId !== this.ownerUserId`, BOTH `send()` and `sendPayload()` immediately throw `OwnerLockError` before checking readiness or contacting Discord.
2. **Formatting & Structural Plain-Text Validation (FR-021)**:
   - `send(text, options)` calls `formatOutboundMessage(text, options)`:
     - `'inline'` mode produces `N` payloads `{ content: chunk }`.
     - `'attachment'` mode produces 1 payload `{ content: coverText, attachments: [{ filename, content }] }`.
   - Every payload is validated through `plainTextGuard.validate(...)` **before** any remote Discord call occurs.
   - `sendPayload(payload, options)` validates `payload` directly through `plainTextGuard.validate(...)` (ensuring any caller attempting to send embeds, components, stickers, polls, or disallowed attachments fails with `PlainTextGuardError` before touching Discord).
3. **Readiness & Cached DM Channel Resolution (FR-002, FR-021, Clarification #4)**:
   - Calls `transport.assertReady()` before issuing remote calls (throws `UserAccountNotReadyError` when not ready).
   - On first send (or after invalidation), opens `OWNER_USER_ID`'s DM channel via `pacingMiddleware.schedule((signal) => transport.openOwnerDmChannel(this.ownerUserId, signal), { signal })` and caches the returned `OwnerDmChannelHandle`.
   - Subsequent sends and subsequent chunks in a multi-chunk report reuse the cached handle without re-fetching the DM channel.
4. **Sequential Paced Delivery & Partial-Failure Semantics (FR-021, FR-022, Clarification #4)**:
   - Pre-flight readiness failures (`transport.assertReady()`) throw `UserAccountNotReadyError` directly before entering the paced delivery loop.
   - Sends each validated payload sequentially via `pacingMiddleware.schedule((signal) => dmChannel.send(sanitizedPayload, signal), { signal })`.
   - If DM channel open or any chunk send fails (including after Pacing Middleware's 429 retry handling, caller abort, or shutdown abort):
     - Immediately calls `invalidateDmChannelCache()`.
     - Immediately halts without attempting remaining chunks.
     - NEVER falls back to any server channel (Principle III, Out-of-Scope #8).
     - Throws `OwnerDmDeliveryError` reporting `sentChunks`, `totalChunks`, a sanitized error message omitting `USER_TOKEN`, and the sanitized underlying `cause` (preserving inspectability of `PacingAbortedError`, `PacingRateLimitError`, or Discord transport errors while always satisfying FR-022).

---

## 2. `SelfbotClient` (`src/account/selfbotClient.ts`)

### Injectable Selfbot Adapter & Options

```typescript
export interface IncomingSelfbotMessageEvent {
  readonly id: string;
  readonly channelId: string;
  readonly channelType: string | number;
  readonly authorId: string;
  readonly content: string;
  readonly hasAttachments?: boolean;
}

export interface SelfbotTransportClient {
  readonly userId: string | null;
  login(token: string): Promise<void>;
  destroy(): Promise<void> | void;
  openDmChannel(userId: string): Promise<OwnerDmChannelHandle>;
  onReady(listener: () => void): () => void;
  onMessageCreate(
    listener: (event: IncomingSelfbotMessageEvent) => void,
  ): () => void;
  onDisconnect(listener: (reason: string) => void): () => void;
  onError(listener: (error: unknown) => void): () => void;
}

export interface OwnerDmCommandEvent {
  readonly senderId: string;
  readonly text: string;
  readonly source: 'user_dm';
}

export interface SelfbotDiagnosticEvent {
  readonly level: 'warn' | 'error';
  readonly event:
    | 'startup_failed'
    | 'unexpected_disconnect'
    | 'client_error'
    | 'dm_callback_error';
  readonly message: string; // guaranteed sanitized (zero USER_TOKEN)
}

export interface SelfbotClientOptions {
  readonly userToken: string;
  readonly ownerUserId: string;
  readonly targetGuildId: string;
  readonly interactionBus: InteractionBus;
  readonly onCancelTask?: (event: OwnerDmCommandEvent) => Promise<void> | void;
  readonly onEnqueueTask?: (event: OwnerDmCommandEvent) => Promise<void> | void;
  readonly onDiagnostic?: (event: SelfbotDiagnosticEvent) => void;
  readonly pacingOptions?: PacingMiddlewareOptions;
  readonly clientFactory?: () => SelfbotTransportClient;
}
```

> **Module Ownership Note**: Pure transport/event interfaces (`OwnerDmChannelHandle`, `OwnerDmTransport`, `IncomingSelfbotMessageEvent`, `SelfbotTransportClient`, `OwnerDmCommandEvent`, `SelfbotDiagnosticEvent`) live in `src/types/phase2.ts`. Class-referencing options interfaces (`OwnerDmSenderOptions` and `SelfbotClientOptions`) live in `src/account/ownerDmSender.ts` and `src/account/selfbotClient.ts` respectively to prevent circular imports.

### Public API

```typescript
export { sanitizeUserToken, sanitizeError } from '../types/phase2.js';

export class SelfbotClient {
  constructor(options: SelfbotClientOptions);

  readonly guildGuard: SingleGuildGuard;
  readonly plainTextGuard: PlainTextGuard;
  readonly pacingMiddleware: PacingMiddleware;
  readonly ownerDmSender: OwnerDmSender;

  getReadinessStatus(): UserAccountReadinessSnapshot;
  assertReady(): void;

  start(): Promise<void>;
  shutdown(): Promise<void>;

  sendOwnerDm(
    text: string,
    options?: SendOwnerDmOptions,
  ): Promise<OwnerDmSendResult>;

  executeGuardedServerCall<T>(
    guildId: string | null | undefined,
    operation: string,
    fn: (signal: AbortSignal) => Promise<T>,
    options?: PacingScheduleOptions,
  ): Promise<T>;

  getGuardedServerMetadata<T>(
    guildId: string | null | undefined,
    cacheKey: string,
    fetcher: (signal: AbortSignal) => Promise<T>,
    options?: MetadataCacheOptions,
  ): Promise<T>;

  handleIncomingMessage(
    event: IncomingSelfbotMessageEvent,
  ): Promise<OwnerDmRoutingDecision>;
}
```

### Behavioral Contract
1. **Construction & Secret Hygiene (FR-001, FR-003)**:
   - Validates `userToken.trim().length > 0`, `ownerUserId` snowflake, and `targetGuildId` snowflake (`ValidationError` on invalid input, never echoing `userToken`).
   - Instantiates `SingleGuildGuard(targetGuildId)`, `PlainTextGuard()`, `PacingMiddleware(pacingOptions)`, and `OwnerDmSender(...)`.
   - `toJSON()` and `[Symbol.for('nodejs.util.inspect.custom')]()` return `getReadinessStatus()` with zero secrets.
2. **Startup Lifecycle & Idempotency (FR-001, FR-004, Clarification #5)**:
   - `disconnected` → `connecting` → `ready`.
   - When transitioning from `disconnected` to `connecting`, if `this.pacingMiddleware.isShutdown()` is `true` (e.g., restart after a prior clean `shutdown()`), invokes `this.pacingMiddleware.reopen()` before logging in so subsequent paced operations succeed cleanly.
   - Calling `start()` while `connecting` returns the active startup promise (joins without creating a second client).
   - Calling `start()` while `ready` resolves immediately (idempotent, zero duplicate listeners).
   - Calling `start()` while `shutting_down` rejects with `UserAccountLifecycleError('shutting_down', 'start')`.
   - On login/ready failure: detaches all listeners, destroys client best-effort, clears DM channel & metadata caches, transitions to `disconnected`, calls `onDiagnostic` with sanitized message, sends **0 automated DMs**, and rejects with sanitized error (never containing `userToken`).
3. **Unexpected Disconnect & Client Error Handling (FR-004, Clarification #5)**:
   - On `onDisconnect`: transitions state to `disconnected`, clears `selfUserId`, calls `ownerDmSender.invalidateDmChannelCache()` and `pacingMiddleware.invalidateCache()`, invokes `onDiagnostic({ level: 'warn', event: 'unexpected_disconnect', message })` with sanitized message, and sends **0 automated health/disconnect/token-expiry DMs** (Out-of-Scope #11).
   - On `onError`: invokes `onDiagnostic({ level: 'error', event: 'client_error', message })` with sanitized message (never exposing `USER_TOKEN`) and sends **0 automated DMs**.
4. **Idempotent Graceful Shutdown (FR-001, Clarification #5)**:
   - Safe to call from any state (`disconnected`, `connecting`, `ready`, `shutting_down`), multiple times.
   - Transitions to `shutting_down`, detaches all client listeners, invokes `pacingMiddleware.shutdown()` (aborts all pending pacing/backoff waits + clears TTL cache), invokes `ownerDmSender.invalidateDmChannelCache()`, destroys underlying client best-effort, clears `selfUserId`, transitions to `disconnected`.
5. **Guarded Operations (FR-002, FR-006, FR-007, FR-008, FR-012)**:
   - `executeGuardedServerCall()`: validates `guildGuard.assertGuildId(guildId, operation)` first (throws `SingleGuildGuardError` on any foreign/invalid guild with 0 remote calls) → `assertReady()` (throws `UserAccountNotReadyError` if not `ready`) → `pacingMiddleware.schedule(fn, options)`.
   - `getGuardedServerMetadata()`: validates `guildGuard.assertGuildId(guildId, ...)` → `assertReady()` → `pacingMiddleware.getCachedOrFetch(`${validatedGuildId}:${cacheKey}`, fetcher, options)`.
6. **Owner DM Listener & Routing (`handleIncomingMessage`, FR-023–FR-026, Clarification #5)**:
   - Evaluates in strict order:
     1. Channel must be a 1-on-1 DM (`channelType === 'DM' || channelType === 1`; rejects `'GROUP_DM'`, `3`, and all guild channels) → else `{ decision: 'ignored_non_dm' }`.
     2. Author must NOT equal the User Account's own `userId` (`selfUserId !== null && authorId === selfUserId`) → else `{ decision: 'ignored_self' }`.
     3. Author must strictly equal `ownerUserId` → else `{ decision: 'ignored_unauthorized' }`.
     4. `content.trim().length > 0` (attachment-only / whitespace-only messages ignored without vision/attachment inspection) → else `{ decision: 'ignored_empty' }`.
     5. Route verbatim `content` first to `interactionBus.handleOwnerMessage({ senderId: authorId, text: content, source: 'user_dm' })`. If `handled === true`, return `{ decision: 'routed_to_interaction', taskId, interactionOutcome }` without calling `onCancelTask` or `onEnqueueTask`.
     6. Otherwise (`handled === false`):
        - Let `trimmed = content.trim()`.
        - If `trimmed === 'الغ' || trimmed.toLowerCase() === 'cancel'`: invoke `await onCancelTask?.({ senderId: authorId, text: trimmed, source: 'user_dm' })` inside `try/catch` (errors reported to sanitized `onDiagnostic`), return `{ decision: 'triggered_cancel' }`.
        - Else: invoke `await onEnqueueTask?.({ senderId: authorId, text: trimmed, source: 'user_dm' })` inside `try/catch` (errors reported to sanitized `onDiagnostic`), return `{ decision: 'enqueued_task' }`.
