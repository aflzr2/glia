# Data Model & State Machines: Phase 2 User Account Runtime, Guards, Pacing, and Owner DM Bridge

**Feature**: `002-user-account-and-pacing` | **Date**: 2026-12-30 | **Spec**: [spec.md](./spec.md)

Phase 2 introduces **no new SQLite tables or migrations** (Phase 1's `memories`, `tasks`, and `watchers` tables remain unchanged). Instead, Phase 2 defines strict in-memory domain entities, validation contracts, error types, and lifecycle state machines in `src/types/phase2.ts` and the Phase 2 runtime modules.

---

## 1. Constants & Fixed Constitutional Bounds (`src/types/phase2.ts`)

| Constant | Value | Mutability / Constitutional Basis |
| --- | --- | --- |
| `PACING_MIN_DELAY_MS` | `1_000` | Fixed constant — Principle VII & Out-of-Scope #4 (never configurable/bypassable) |
| `PACING_MAX_DELAY_MS` | `2_000` | Fixed constant — Principle VII & Out-of-Scope #4 (never configurable/bypassable) |
| `DEFAULT_RATE_LIMIT_MAX_RETRIES` | `3` | Operational default for HTTP `429` retry cap (FR-010) |
| `DEFAULT_RATE_LIMIT_FALLBACK_MS` | `1_000` | Fallback wait when `Retry-After` is missing/zero/malformed (FR-010) |
| `DEFAULT_METADATA_CACHE_TTL_MS` | `60_000` | Operational default TTL for target guild/channel metadata cache (FR-012) |
| `DISCORD_MAX_MESSAGE_LENGTH` | `2_000` | Discord UTF-16 message length ceiling (FR-015, FR-016) |
| `DEFAULT_INLINE_CHUNK_CAP` | `4` | Max inline chunks before auto-switching to attachment fallback (FR-018) |
| `MAX_PLAIN_TEXT_ATTACHMENT_BYTES` | `8_388_608` (`8 * 1024 * 1024`) | 8 MiB per plain-text report attachment ceiling (FR-015) |
| `ALLOWED_PLAIN_TEXT_EXTENSIONS` | `['.txt', '.md']` | Allowed plain-text attachment extensions, case-insensitive (FR-015) |
| `DEFAULT_ATTACHMENT_FILENAME_MD` | `'report.md'` | Default filename for Markdown report attachment fallback (FR-018) |
| `DEFAULT_ATTACHMENT_FILENAME_TXT` | `'report.txt'` | Default filename for plain-text report attachment fallback (FR-018) |
| `DEFAULT_ARABIC_ATTACHMENT_COVER` | `'التقرير طويل وتم إرفاقه في ملف نصي كامل أدناه.'` | Default concise Arabic cover note (`<= 2,000` chars, FR-018, Principle IV) |

Reused from `src/types/phase1.ts`:
- `DISCORD_SNOWFLAKE_REGEX` (`/^\d{17,20}$/`)
- `ValidationError`
- `DmSource` (`'bot_dm' | 'user_dm'`)
- `IncomingDmMessage` & `InteractionResolutionResult`

---

## 2. Core Entities & Validation Rules

### 2.1 User Account Readiness State & Snapshot

```typescript
export type UserAccountReadinessState =
  | 'disconnected'
  | 'connecting'
  | 'ready'
  | 'shutting_down';

export interface UserAccountReadinessSnapshot {
  readonly state: UserAccountReadinessState;
  readonly isReady: boolean;
  readonly userId: string | null;
  readonly targetGuildId: string;
  readonly ownerUserId: string;
}
```

**Invariants**:
- `isReady === (state === 'ready')`.
- `userId` is populated only when `state === 'ready'`; `null` otherwise.
- Never includes `userToken` or any credential field; safe for `/status` display and JSON serialization.

#### Lifecycle State Machine

```mermaid
stateDiagram-v2
    [*] --> disconnected
    disconnected --> connecting : start()
    connecting --> ready : login + ready event
    connecting --> disconnected : auth failure / error (clear caches, sanitized diagnostic, 0 DMs)
    ready --> disconnected : unexpected shardDisconnect / invalidated (clear caches, sanitized diagnostic, 0 DMs)
    disconnected --> shutting_down : shutdown() (no-op / returns immediately)
    connecting --> shutting_down : shutdown() (abort startup, detach listeners)
    ready --> shutting_down : shutdown() (detach listeners, abort pacing, clear caches, destroy)
    shutting_down --> disconnected : teardown complete
```

**Idempotency & Concurrency Rules**:
- `start()` while `connecting` → joins and awaits the in-flight startup promise.
- `start()` while `ready` → resolves immediately (idempotent, zero duplicate listeners).
- `start()` while `shutting_down` → rejects with `UserAccountLifecycleError('shutting_down', 'start')`.
- `shutdown()` while `shutting_down` → joins and awaits the in-flight shutdown promise.
- `shutdown()` while `disconnected` → resolves immediately (idempotent).

---

### 2.2 Guarded Server Scope (`SingleGuildGuard`)

```typescript
export interface GuardedGuildResource {
  readonly guildId?: string | null;
  readonly guild?: { readonly id?: string | null } | null;
}
```

**Validation Rules**:
- Configured `targetGuildId` MUST match `DISCORD_SNOWFLAKE_REGEX` (throws `ValidationError` on construction if invalid).
- Every incoming `guildId` or resource guild identifier MUST be a non-empty string matching `DISCORD_SNOWFLAKE_REGEX` AND strictly equal to `targetGuildId`.
- Missing, `null`, `undefined`, empty, malformed, or foreign guild IDs MUST throw `SingleGuildGuardError` synchronously before any remote Discord call.
- Zero multi-guild arrays or bypass options exist.

---

### 2.3 Sanitized Plain-Text Outbound Payload (`PlainTextGuard`)

```typescript
export interface PlainTextAttachmentInput {
  readonly filename: string;
  readonly content: string | Buffer;
}

export interface SanitizedPlainTextAttachment {
  readonly filename: string;
  readonly content: Buffer;
  readonly byteLength: number;
}

export interface OutboundMessageInput {
  readonly content?: string | null;
  readonly attachments?: readonly PlainTextAttachmentInput[];
  readonly replyToMessageId?: string | null;
  readonly embeds?: readonly unknown[] | null;
  readonly components?: readonly unknown[] | null;
  readonly [key: string]: unknown;
}

export interface SanitizedPlainTextPayload {
  readonly content?: string;
  readonly attachments?: readonly SanitizedPlainTextAttachment[];
  readonly replyToMessageId?: string;
}
```

**Validation & Sanitization Rules**:
1. **Forbidden rich/interactive structures (immediate `PlainTextGuardError`)**:
   - `embeds`: rejected (`embeds_forbidden`) if non-empty array OR defined non-null non-array; omitted if `undefined`, `null`, or `[]`.
   - `embed`: rejected (`embeds_forbidden`) if defined and non-null (singular embed evasion); omitted if `undefined` or `null`.
   - `components`: rejected (`components_forbidden`) if non-empty array OR defined non-null non-array; omitted if `undefined`, `null`, or `[]`.
   - `stickers`, `poll`, `activity`, `forward`, `buttons`, `actionRows`, `files`: rejected (`rich_field_forbidden`) if defined, non-null, and (for arrays) non-empty; omitted if `undefined`, `null`, or `[]`.
   - Any other unknown top-level field outside `{ content, attachments, replyToMessageId, embeds, components, embed, stickers, poll, activity, forward, buttons, actionRows, files }` with value `!== undefined`: rejected with `PlainTextGuardError` (`unknown_field`) so future Discord rich payload fields cannot bypass the guard.
2. **`content`**:
   - If provided and non-null: MUST be `typeof content === 'string'` and `content.length <= 2_000`.
3. **`replyToMessageId`**:
   - If provided and non-null: MUST be a string matching `DISCORD_SNOWFLAKE_REGEX`.
4. **`attachments`**:
   - If provided: MUST be an array; each item MUST have:
     - `filename`: non-empty string with `filename === filename.trim()`, no path separators (`/` or `\`), no `..`, no NUL/control chars (`[\x00-\x1f\x7f]`), case-insensitive extension `.txt` or `.md` (else `disallowed_attachment_type`), and non-empty trimmed stem before the extension (else `invalid_attachment_filename`).
     - `content`: `string` (UTF-8 encoded to `Buffer`) or `Buffer`, `byteLength > 0` and `byteLength <= 8_388_608` (8 MiB).
5. **Non-empty payload rule**:
   - MUST have either `(typeof content === 'string' && content.trim().length > 0)` OR `(attachments.length > 0)`.
6. **Structural guarantee on output**:
   - Returned `SanitizedPlainTextPayload` is `Object.freeze()`d and contains **strictly** only valid populated keys among `content`, `attachments`, `replyToMessageId` — zero `embeds`, `components`, `stickers`, or `poll` keys ever exist on the sanitized object.

### 2.3.1 Transport & Runtime Shared Interfaces (`src/types/phase2.ts`)

To preserve an acyclic dependency graph (`src/types/phase2.ts` imports only `./phase1.js`), the following pure transport/event DTOs and literal unions also live in `src/types/phase2.ts` (see [contracts/guards-and-pacing.md](./contracts/guards-and-pacing.md) and [contracts/owner-dm-and-runtime.md](./contracts/owner-dm-and-runtime.md) for exact field shapes):
- `SelfbotPlainTextSendOptions` (`content?`, `files?`, `reply?`)
- `OwnerDmChannelHandle`, `OwnerDmTransport`
- `IncomingSelfbotMessageEvent`, `SelfbotTransportClient`, `OwnerDmCommandEvent`, `SelfbotDiagnosticEvent`
- `PlainTextGuardErrorReason`: `'invalid_payload' | 'embeds_forbidden' | 'components_forbidden' | 'rich_field_forbidden' | 'unknown_field' | 'invalid_content' | 'content_too_long' | 'invalid_reply_target' | 'invalid_attachment' | 'invalid_attachment_filename' | 'disallowed_attachment_type' | 'empty_attachment' | 'attachment_too_large' | 'empty_payload'`
- `PacingAbortReason`: `'caller_abort' | 'shutdown'`
- `UserAccountLifecycleAction`: `'start' | 'shutdown'`

Options interfaces that reference runtime classes (`OwnerDmSenderOptions` in `src/account/ownerDmSender.ts`, `SelfbotClientOptions` in `src/account/selfbotClient.ts`) are defined in their owning modules to prevent circular imports.

---

### 2.4 Pacing Policy, Rate-Limit Info & TTL Cache Entry (`PacingMiddleware`)

```typescript
export interface PacingMiddlewareOptions {
  readonly maxRateLimitRetries?: number;     // default 3 (non-negative safe integer)
  readonly defaultCacheTtlMs?: number;       // default 60_000 (positive safe integer)
  readonly random?: () => number;            // test seam; default Math.random
  readonly now?: () => number;               // test seam; default Date.now
  readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>; // test seam
}

export interface PacingScheduleOptions {
  readonly signal?: AbortSignal;
}

export interface MetadataCacheOptions {
  readonly ttlMs?: number;                   // positive safe integer; defaults to defaultCacheTtlMs
  readonly signal?: AbortSignal;
}

export interface RateLimitDetectionResult {
  readonly isRateLimited: boolean;
  readonly retryAfterMs: number;
}

export interface MetadataCacheEntry<T> {
  readonly value: T;
  readonly cachedAtMs: number;
  readonly expiresAtMs: number;
}
```

**Invariants**:
- Delay bounds are **not** present in `PacingMiddlewareOptions` or `PacingScheduleOptions`; they are hardcoded to `[1_000, 2_000]` ms.
- Cache entries are valid iff `now() < entry.expiresAtMs`.
- Failed fetches never write to the cache map.
- `shutdown()` aborts all pending queued pacing/backoff waits with `PacingAbortedError('shutdown')` and clears the cache map.

---

### 2.5 Formatted Message Output (`MessageFormatter`)

```typescript
export type AttachmentFormat = 'md' | 'txt';

export interface FormatMessageOptions {
  readonly maxChunkLength?: number;          // default 2_000 (1..2_000)
  readonly maxInlineChunks?: number;         // default 4 (>= 1)
  readonly forceAttachment?: boolean;        // default false
  readonly attachmentFormat?: AttachmentFormat; // default 'md'
  readonly attachmentFilename?: string;      // default 'report.md' or 'report.txt'
  readonly coverMessage?: string;            // default DEFAULT_ARABIC_ATTACHMENT_COVER (<= 2_000)
}

export type FormattedMessageOutput =
  | {
      readonly mode: 'inline';
      readonly chunks: readonly string[];
    }
  | {
      readonly mode: 'attachment';
      readonly coverText: string;
      readonly attachment: {
        readonly filename: string;
        readonly content: string;
      };
    };
```

**Invariants**:
- Input `text` MUST have `text.trim().length > 0` (throws `ValidationError` otherwise).
- In `'inline'` mode: `1 <= chunks.length <= maxInlineChunks`, every `chunk.length <= maxChunkLength`, zero split surrogate pairs/graphemes, zero dropped content characters.
- In `'attachment'` mode: `coverText.trim().length > 0 && coverText.length <= 2_000`, `attachment.content === text` (full unmodified report), `attachment.filename` is a safe `.md`/`.txt` base filename.

---

### 2.6 Owner DM Delivery Result & Routing Decision

```typescript
export interface SendOwnerDmOptions extends FormatMessageOptions {
  readonly recipientUserId?: string;         // optional explicit check; MUST equal ownerUserId
  readonly signal?: AbortSignal;
}

export interface OwnerDmSendResult {
  readonly mode: 'inline' | 'attachment';
  readonly recipientUserId: string;
  readonly chunksSent: number;
  readonly messageIds: readonly string[];
  readonly attachmentFilename?: string;
}

export type OwnerDmRoutingDecision =
  | { readonly decision: 'ignored_non_dm' }
  | { readonly decision: 'ignored_self' }
  | { readonly decision: 'ignored_unauthorized' }
  | { readonly decision: 'ignored_empty' }
  | {
      readonly decision: 'routed_to_interaction';
      readonly taskId: number;
      readonly interactionOutcome: 'replied' | 'cancelled';
    }
  | { readonly decision: 'triggered_cancel' }
  | { readonly decision: 'enqueued_task' };
```

---

## 3. Typed Error Catalog (`src/types/phase2.ts`)

| Error Class | Key Properties | When Thrown |
| --- | --- | --- |
| `SingleGuildGuardError` | `expectedGuildId`, `receivedGuildId` | Any server operation with missing, malformed, or foreign guild ID (FR-006, FR-007) |
| `PlainTextGuardError` | `reason: PlainTextGuardErrorReason`, `forbiddenFields` | Any outbound payload containing embeds, components, stickers, polls, unknown fields, empty payload, content >2,000 chars, invalid reply snowflake, or invalid/oversized attachment (FR-014, FR-015) |
| `PacingRateLimitError` | `attempts`, `retryAfterMs` | HTTP `429` persists beyond configured max retries (FR-010) |
| `PacingAbortedError` | `reason: PacingAbortReason` | Waiting call aborted by caller `AbortSignal` or runtime `shutdown()` (FR-011) |
| `OwnerLockError` | `expectedOwnerUserId`, `receivedUserId` | Explicit Owner DM recipient differs from `OWNER_USER_ID` (FR-020) |
| `OwnerDmDeliveryError` | `sentChunks`, `totalChunks`, `cause` | DM channel lookup or chunk send fails; reports sanitized message & completed chunk count (FR-022) |
| `UserAccountNotReadyError` | `currentState` | Guarded server operation or Owner DM send invoked while runtime is not `'ready'` (FR-002) |
| `UserAccountLifecycleError` | `currentState`, `action: UserAccountLifecycleAction` | Invalid lifecycle call (e.g., `start()` invoked while `'shutting_down'`) (FR-001) |

**Secret Hygiene Guarantee**: Every error constructed from underlying Discord client failures passes through `sanitizeUserToken(text, userToken)` / `sanitizeError(error, userToken)` so `USER_TOKEN` is replaced with `[REDACTED]` and can never appear in error messages, stack summaries, or diagnostic callbacks (FR-003, FR-004, FR-022, FR-026, SC-007).

---

## 4. Constitutional Permanent Out-of-Scope Audit (Phase 2)

| # | Forbidden Capability | Phase 2 Verification |
| --- | --- | --- |
| 1 | Incremental summary watermarks/cursors | Absent — zero cursor/watermark fields or storage |
| 2 | Scheduled prompts / cron jobs | Absent — zero scheduler/cron timers |
| 3 | Pre-close ticket transcript export/backup | Absent — attachment fallback is strictly for oversized plain-text DM reports (`.md`/`.txt`), never ticket transcript backups |
| 4 | Multi-speed pacing profiles (`safe`/`fast`) | Absent — `1_000–2_000` ms constants are hardcoded with zero override/bypass options |
| 5 | Multi-server / cross-guild execution | Absent — `SingleGuildGuard` accepts only one immutable `TARGET_GUILD_ID` |
| 6 | User Account embeds or buttons/components | Structurally blocked — `PlainTextGuard` rejects all non-empty embeds/components/rich fields and strips empty arrays |
| 7 | Interactive approval buttons (`✅` / `❌`) | Absent — Owner DMs are strictly plain text |
| 8 | Public server-channel AI feedback / error fallback | Absent — `OwnerDmSender` halts and throws on DM failure, never falls back to server channels |
| 9 | Saved command macros / aliases | Absent — DM listener handles only exact `"الغ"`/`"cancel"` and plain-text enqueue |
| 10 | Reply-to-act on `/watch` alerts | Absent — zero reply-to-act alert routing |
| 11 | Automated account health/disconnect/token-expiry DM alerts | Absent — disconnect & startup failures update state and emit sanitized diagnostics only, sending 0 DMs |
| 12 | Attachment / image vision analysis on DMs | Absent — attachment-only DMs with empty text are silently ignored (`ignored_empty`) |
| 13 | Compiled zero-token `/watch` pre-filter engine | Absent — watcher listener is Phase 4 and uses no compiled pre-filter engine |
