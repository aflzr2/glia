# Research & Technical Decisions: Phase 2 User Account Runtime, Safety Guards, Natural Pacing, and Owner DM Bridge

**Feature**: `002-user-account-and-pacing` | **Date**: 2026-12-30 | **Spec**: [spec.md](./spec.md)

This document consolidates Phase 0 technical research and design decisions resolving all integration, dependency, runtime, and safety questions for Phase 2.

---

## 1. `discord.js-selfbot-v13` ESM Integration & Adapter Boundary

- **Decision**: Import `Client` and `MessageAttachment` from the installed `discord.js-selfbot-v13` (`3.7.1`, CommonJS with verified Node.js ESM named-export interop) inside `src/account/selfbotClient.ts` behind a minimal injectable transport interface (`SelfbotTransportClient` / `SelfbotClientFactory`).
- **Rationale**:
  - Verified directly in the workspace (`node --input-type=module`) that `import { Client, MessageAttachment } from 'discord.js-selfbot-v13'` resolves cleanly under `"type": "module"` + `NodeNext`.
  - Wrapping `discord.js-selfbot-v13` behind an injectable transport adapter decouples unit tests (`selfbotClient.test.ts`, `ownerDmSender.test.ts`) from live Discord gateway sockets, prevents accidental network calls during CI, and provides typed access to `DMChannel` (`type === 'DM'` or numeric `1`), `User.createDM()`, `MessageCreate` events, and disconnect events (`shardDisconnect`, `invalidated`, `error`).
  - Keeping all `discord.js-selfbot-v13` types isolated inside `selfbotClient.ts` (and converting sanitized payloads at the transport boundary) guarantees that upstream modules (`guildGuard.ts`, `plainTextGuard.ts`, `pacingMiddleware.ts`, `messageFormatter.ts`, `ownerDmSender.ts`) remain pure, framework-agnostic TypeScript modules.
- **Alternatives Considered**:
  - *Direct `discord.js-selfbot-v13` Client instantiation without factory seam*: Rejected because unit tests would require brittle module-level mocking (`vi.mock`) and could not cleanly test lifecycle races, disconnect cache invalidation, and self-echo filtering.
  - *Raw REST `fetch` + custom WebSocket gateway*: Rejected because the Constitution locks the approved User Account worker stack to `discord.js-selfbot-v13`.

---

## 2. Single-Guild Guard Enforcement Strategy

- **Decision**: Implement `SingleGuildGuard` (`src/account/guildGuard.ts`) as an immutable single-target guard constructed with a validated 17–20 digit snowflake (`TARGET_GUILD_ID`). Expose `assertGuildId()`, `assertResourceGuild()`, `assertChannelInTargetGuild()`, `isTargetGuild()`, and `guardOperation()`, throwing a dedicated `SingleGuildGuardError` synchronously prior to invoking any remote operation.
- **Rationale**:
  - Synchronous pre-flight validation ensures 0 remote Discord requests are ever issued on foreign, missing, empty, or malformed guild IDs (SC-001, FR-005–FR-007).
  - Accepting only a single `targetGuildId: string` with no array, allowlist, or override flag enforces Constitutional Principle II and Permanent Out-of-Scope #5 structurally at compile time and runtime.
  - Supporting both raw `guildId` checks and resource-object checks (`{ guildId?: string | null; guild?: { id?: string | null } | null }`) protects both top-level guild calls and channel/message-scoped server operations in Phase 3 without ever falling back to a default guild.
- **Alternatives Considered**:
  - *Allowlist array defaulting to `[TARGET_GUILD_ID]`*: Rejected because it violates Permanent Out-of-Scope #5 and weakens the structural single-guild guarantee.
  - *Post-fetch filtering*: Rejected because fetching from a foreign guild before filtering still leaks Discord API traffic outside `TARGET_GUILD_ID`.

---

## 3. Plain-Text-Only Outbound Guard Contract & Evasion Defense

- **Decision**: Implement `PlainTextGuard` (`src/account/plainTextGuard.ts`) using runtime schema/property inspection on `OutboundMessageInput` (accepting unknown/untyped fields at runtime so `as any` casts cannot smuggle rich fields). Emit a frozen `SanitizedPlainTextPayload` containing **only** optional `content` (`<= 2,000` chars), optional `attachments` (`.txt`/`.md`, safe base filename, non-empty, `<= 8 MiB`), and optional `replyToMessageId` (17–20 digit snowflake).
- **Rationale**:
  - `discord.js-selfbot-v13`'s `MessageOptions` supports `embeds`, `components`, `stickers`, `poll`, `activity`, `forward`, `files`, and `attachments`. Inspecting all own keys of the input payload prevents both intentional and accidental smuggling of rich/interactive fields (FR-013–FR-015, Constitutional Principle V, Permanent Out-of-Scope #6 & #7).
  - Empty `embeds: []` or `components: []` (or `undefined`/`null`) are stripped/omitted rather than forwarded to Discord so no empty rich-structure keys are ever serialized on the wire.
  - Any non-empty `embeds`, any defined non-null singular `embed`, any non-empty `components`, or any non-empty/defined `stickers`, `poll`, `activity`, `forward`, `buttons`, or raw `files` immediately throws `PlainTextGuardError` before contacting Discord.
  - Enforcing attachment filename hygiene (no `/`, `\`, `..`, NUL, or control characters; non-empty basename before `.txt`/`.md` case-insensitive extension) prevents path traversal and accidental binary/image uploads.
  - Requiring either non-empty trimmed `content` or at least one valid attachment prevents Discord empty-message rejections before spending a pacing slot.
- **Alternatives Considered**:
  - *TypeScript compile-time-only types (`Omit<MessageOptions, 'embeds' | 'components'>`)*: Rejected because runtime payloads constructed dynamically from LLM/MCP tool outputs can carry extra properties that TypeScript erases at runtime.
  - *Silently stripping non-empty `embeds`/`components` instead of rejecting*: Rejected per Clarification #2 and FR-014; non-empty rich payloads indicate a safety violation and must fail fast with `PlainTextGuardError`.

---

## 4. Pacing Middleware Serialization, HTTP `429` Normalization & TTL Cache

- **Decision**: Implement `PacingMiddleware` (`src/account/pacingMiddleware.ts`) with:
  1. A serialized FIFO async queue guaranteeing strictly 1 active remote User Account call at a time.
  2. Fixed constitutional delay bounds `PACING_MIN_DELAY_MS = 1_000` and `PACING_MAX_DELAY_MS = 2_000` (zero bypass flags, zero speed profiles), where the first remote call executes immediately and every subsequent call waits a fresh randomized integer delay in `[1_000, 2_000]` ms measured from the settlement timestamp (`lastSettledAtMs`) of the immediately preceding remote call.
  3. Abortable waiting via both per-call `AbortSignal` (rejecting only that caller with `PacingAbortedError('caller_abort')` without stalling subsequent queued calls) and middleware-wide shutdown `AbortController` (rejecting all pending waits with `PacingAbortedError('shutdown')`).
  4. Unified HTTP `429` detection & `Retry-After` normalization (up to `maxRateLimitRetries`, default `3`) inside the active serialized slot.
  5. Bounded in-memory TTL cache (default `60_000` ms) with zero pacing delay on cache hits, non-caching of failed fetches, targeted/full invalidation, and clear-on-shutdown.
- **Rationale**:
  - Measuring the 1,000 ms–2,000 ms delay from settlement (`lastSettledAtMs`) of the preceding remote call (including after a `429` retry settles) matches Clarification #1 verbatim and guarantees 100% of burst inter-call intervals fall strictly inside `[1_000, 2_000]` ms (SC-003).
  - Computing randomized integer milliseconds via `1_000 + Math.floor(clamp01(random()) * 1_001)` (clamped to `[1_000, 2_000]`) produces a uniform inclusive distribution across `[1_000, 2_000]` while remaining fully deterministic in unit tests via an injected `random` provider.
  - Holding the serialized queue slot while waiting out an HTTP `429` `Retry-After` backoff prevents another queued request from firing into an active rate limit.
  - **HTTP `429` `Retry-After` Normalization Precedence** (resolving Discord REST vs. `discord.js-selfbot-v13` shapes):
    1. `RateLimitError` (`error.name === 'RateLimitError'`) or explicit `error.retryAfterMs`: numeric value is already in **milliseconds** → `Math.ceil(val)`.
    2. HTTP `Retry-After` header (`headers['retry-after']` or `headers.get('retry-after')`): RFC 9110 / Discord header is in **seconds** (whole or fractional) → `Math.ceil(seconds * 1_000)` (also supports RFC HTTP-date delta if non-numeric).
    3. Discord JSON body field `retry_after` (snake_case): always **seconds** (whole or fractional, e.g. `1.25` → `1_250` ms) unless explicitly tagged `retryAfterUnit === 'ms'`.
    4. Generic camelCase `retryAfter`: if `retryAfterUnit === 'ms'` → ms; if `retryAfterUnit === 's'` → seconds; otherwise if `!Number.isInteger(val)` or `val <= 60` → **seconds** (`Math.ceil(val * 1_000)`), else (`val > 60` integer) → **milliseconds** (`Math.ceil(val)`).
    5. Fallback: if missing, non-numeric, `NaN`, `Infinity`, or `<= 0` → `DEFAULT_RATE_LIMIT_FALLBACK_MS = 1_000` ms.
- **Alternatives Considered**:
  - *Configurable `minDelayMs`/`maxDelayMs` or `bypassPacing` option*: Rejected outright as a direct violation of Constitutional Principle VII and Permanent Out-of-Scope #4.
  - *Token-bucket concurrency allowing parallel bursts*: Rejected because User Accounts require strict sequential human-paced spacing.
  - *Caching rejected promises / negative TTL*: Rejected because transient network or permission errors must never poison the metadata cache (FR-012).

---

## 5. Unicode-Safe 2,000-Character Message Splitting & Link Preservation

- **Decision**: Implement `src/core/messageFormatter.ts` using UTF-16 code-unit budgeting (`<= 2,000`, matching Discord's server-side message length limit) paired with `Intl.Segmenter('und', { granularity: 'grapheme' })` for hard-split fallback, strict boundary priority (`paragraph \n\n` → `line \n` → `whitespace` → `grapheme`), and Discord URL span protection (`https://discord.com/channels/\d{17,20}/\d{17,20}(?:/\d{17,20})?`).
- **Rationale**:
  - Discord enforces the 2,000-character limit on UTF-16 code units (`string.length` in JavaScript), while emojis, Arabic combining marks, and ZWJ sequences span multiple UTF-16 code units. Using UTF-16 length as the budget cap and `Intl.Segmenter` (built into Node.js 20+, zero extra dependencies) when slicing unbroken tokens guarantees **both** `chunk.length <= 2_000` and zero split surrogate pairs or broken emojis (FR-016, SC-004).
  - Detecting Discord link spans before picking a split index prevents slicing inside `https://discord.com/channels/<guildId>/<channelId>[/<messageId>]` whenever any valid boundary exists before the link start within the budget (FR-017).
  - Trimming only the separating boundary whitespace at the cut point preserves all content characters while preventing subsequent chunks from starting with stray spaces or blank newlines.
  - Triggering attachment fallback automatically when `chunks.length > maxInlineChunks` (default `4`, i.e., `> 4` chunks) or when `forceAttachment: true`, emitting a concise Arabic default cover note (`<= 2,000` chars) plus `report.md` (or `report.txt`) containing the complete unmodified original text satisfies FR-018 and Clarification #3.
- **Alternatives Considered**:
  - *Simple `text.slice(0, 2000)`*: Rejected because it cuts mid-word, mid-URL, and mid-emoji surrogate pair.
  - *Counting Unicode code points (`Array.from(text).length`) as the 2,000 cap*: Rejected because 1,500 emojis have 1,500 code points but 3,000 UTF-16 code units, which Discord's API rejects with `Must be 2000 or fewer in length`.

---

## 6. Owner DM Delivery, Channel Caching & Partial-Failure Semantics

- **Decision**: Implement `OwnerDmSender` (`src/account/ownerDmSender.ts`) permanently bound to `ownerUserId`, validating any explicit `recipientUserId` override against `ownerUserId` before touching Discord, formatting via `formatOutboundMessage()`, pre-validating every chunk/attachment through `PlainTextGuard`, caching the resolved `OWNER_USER_ID` DM channel locally (opened via `PacingMiddleware` on first send), and halting immediately on the first failed chunk with cache invalidation and sanitized `OwnerDmDeliveryError`.
- **Rationale**:
  - Pre-validating all chunks via `PlainTextGuard` before sending chunk 1 prevents partially delivered reports when a later payload violates plain-text rules.
  - Caching the resolved DM channel handle avoids burning an extra `createDM` remote call + 1–2s pacing delay before every chunk of a multi-chunk report (Clarification #4).
  - Invalidating the cached DM channel on any delivery error, unexpected disconnect, or shutdown ensures stale channel handles never cause repeat failures.
  - Halting immediately on partial failure and never falling back to any server channel strictly upholds Constitutional Principle III and Permanent Out-of-Scope #8.
- **Alternatives Considered**:
  - *Re-fetching DM channel on every chunk*: Rejected because it doubles API calls and pacing latency for multi-chunk reports.
  - *Continuing to send remaining chunks after an intermediate chunk fails*: Rejected per Clarification #4 because out-of-order or gapped Arabic reports confuse the owner and waste paced calls on a broken DM channel.

---

## 7. User Account Lifecycle Idempotency, DM Listener Precedence & Secret Redaction

- **Decision**: Implement `SelfbotClient` (`src/account/selfbotClient.ts`) with an explicit 4-state machine (`disconnected` | `connecting` | `ready` | `shutting_down`), shared `startupPromise` / `shutdownPromise` coalescing, strict DM listener filtering order (`non-DM` → `self` → `non-owner` → `empty`), verbatim `InteractionBus` routing (`source: 'user_dm'`), fallback cancel/enqueue callbacks isolated with `try/catch`, and centralized `sanitizeUserToken(text, userToken)` / `sanitizeError(error, userToken)` helpers stripping `USER_TOKEN` from every thrown error and diagnostic callback.
- **Rationale**:
  - Coalescing concurrent `start()` calls while `connecting` and making `start()` idempotent when `ready` prevents duplicate `messageCreate` listener registration (Clarification #5, FR-001).
  - Making `shutdown()` idempotent across every state (`disconnected`, `connecting`, `ready`, `shutting_down`) ensures clean process teardown under SIGINT/SIGTERM or repeated test cleanup without dangling timers.
  - Checking `authorId === selfUserId` before routing guarantees zero infinite self-DM echo loops even under misconfiguration.
  - Passing verbatim `message.content` to `InteractionBus.handleOwnerMessage({ senderId, text, source: 'user_dm' })` preserves inline owner reply formatting while reusing Phase 1's exact `"الغ"` / case-insensitive `"cancel"` handling when an interaction is pending; only when `result.handled === false` does the listener apply trimmed exact `"الغ"` / case-insensitive `"cancel"` vs. trimmed non-empty enqueue routing (FR-025, FR-026).
  - Emitting zero outbound DMs on startup failure, unexpected disconnect, or token expiry strictly upholds Constitutional Permanent Out-of-Scope #11 (FR-004).
- **Alternatives Considered**:
  - *Substring matching for `"cancel"` / `"الغ"`*: Rejected because natural instructions like `"cancel only ticket 2"` must be enqueued as new tasks rather than aborting the active task.
  - *Sending an owner DM alert on disconnect/reconnect*: Rejected as an explicit violation of Constitutional Permanent Out-of-Scope #11.
