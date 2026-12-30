# Quickstart & Validation Guide: Phase 2 User Account Runtime, Guards, Pacing & Owner DM Bridge

**Feature**: `002-user-account-and-pacing` | **Date**: 2026-12-30 | **Spec**: [spec.md](./spec.md)

This guide defines prerequisites, exit gate commands, and runnable validation scenarios proving Phase 2 works end-to-end against [data-model.md](./data-model.md) and [contracts/](./contracts/).

---

## 1. Prerequisites & Setup

- **Runtime**: Node.js `>=20.0.0` (native ESM, `Intl.Segmenter` built-in)
- **Dependencies**: Installed via `npm ci` (or `npm install`) from repository root (`discord.js-selfbot-v13`, `zod`, `vitest`, `eslint`, `typescript`)
- **Branch**: `002-user-account-and-pacing`

No live Discord account or `USER_TOKEN` is required to run Phase 2 automated verification; all unit tests use injectable transport adapters, deterministic clocks/RNG seams, and fake timers.

---

## 2. Mandatory Automated Exit Gates

All four constitutional exit gates MUST pass with zero errors before merging `002-user-account-and-pacing` into `main`:

```bash
npm run lint
npm run typecheck
npm test
npm run build
```

Run individual Phase 2 unit suites during focused verification:

```bash
npx vitest run tests/unit/guildGuard.test.ts
npx vitest run tests/unit/plainTextGuard.test.ts
npx vitest run tests/unit/pacingMiddleware.test.ts
npx vitest run tests/unit/messageFormatter.test.ts
npx vitest run tests/unit/ownerDmSender.test.ts
npx vitest run tests/unit/selfbotClient.test.ts
```

---

## 3. End-to-End Validation Scenarios

### Scenario A — Strict Single-Guild Isolation (US1, SC-001)
- **Suite**: `tests/unit/guildGuard.test.ts` | **Contract**: [contracts/guards-and-pacing.md](./contracts/guards-and-pacing.md)
- **Verify**:
  1. `SingleGuildGuard` accepts only `TARGET_GUILD_ID` (`1424000843795136645`) and rejects invalid constructor values with `ValidationError`.
  2. Any foreign guild ID, empty string, `null`, `undefined`, non-snowflake string, or channel/resource lacking a matching `guildId` throws `SingleGuildGuardError` immediately before invoking any remote callback (`0` remote calls).
  3. Zero multi-guild allowlist or override APIs exist.

### Scenario B — Plain-Text-Only Outbound Safety Guard (US2, SC-002)
- **Suite**: `tests/unit/plainTextGuard.test.ts` | **Contract**: [contracts/guards-and-pacing.md](./contracts/guards-and-pacing.md)
- **Verify**:
  1. Valid plain-text `content` (`<= 2,000` chars), optional `.txt`/`.md` attachments (case-insensitive extension, safe base filename, non-empty, `<= 8 MiB`), and optional valid `replyToMessageId` snowflake pass validation and produce a frozen clean payload with zero `embeds`/`components` keys.
  2. Empty `embeds: []` and `components: []` arrays are stripped/omitted rather than transmitted.
  3. Non-empty `embeds`, singular `embed`, non-empty `components`, `stickers`, `poll`, `activity`, `forward`, unknown fields, empty/whitespace-only payloads without attachments, content `> 2,000` chars, disallowed attachment extensions (e.g. `.png`, `.exe`), path traversal filenames (`../a.md`, `dir/a.txt`), 0-byte attachments, and `> 8 MiB` attachments all throw `PlainTextGuardError` prior to any Discord call.

### Scenario C — Fixed Natural Pacing, HTTP `429` Backoff & Metadata TTL Cache (US3, SC-003)
- **Suite**: `tests/unit/pacingMiddleware.test.ts` | **Contract**: [contracts/guards-and-pacing.md](./contracts/guards-and-pacing.md)
- **Verify**:
  1. First remote call executes immediately without preceding sleep; every subsequent sequential or concurrent call executes strictly serially (`maxConcurrent === 1`) with randomized inter-call delays strictly within `[1,000, 2,000]` ms measured from settlement of the immediately preceding call.
  2. HTTP `429` responses (via `RateLimitError.timeout` ms, HTTP `Retry-After` header seconds, fractional/integer `retry_after` seconds, camelCase `retryAfter`, or missing/zero/malformed fallback to `1,000` ms) wait at least the normalized `Retry-After` duration before retrying inside the active slot, enforce the retry cap (default 3 retries -> `PacingRateLimitError`), and apply a fresh `1,000–2,000` ms delay before the next queued call after retry settlement.
  3. Non-429 errors propagate immediately without retrying and do not stall subsequent queued calls.
  4. Per-call `AbortSignal` aborts only that waiting caller (`PacingAbortedError('caller_abort')`) while later queued calls proceed; `shutdown()` aborts all pending waits (`PacingAbortedError('shutdown')`) and clears the cache.
  5. `getCachedOrFetch()` returns cached metadata within TTL (default `60,000` ms) with `0` remote calls and `0` pacing delay, re-fetches after TTL expiry or `invalidateCache()`, and never caches rejected fetches.
  6. No pacing bypass flag or multi-speed profile exists.

### Scenario D — Unicode-Safe Auto-Splitting, Attachment Fallback & Clickable Links (US4, SC-004)
- **Suite**: `tests/unit/messageFormatter.test.ts` | **Contract**: [contracts/message-formatter.md](./contracts/message-formatter.md)
- **Verify**:
  1. Empty/whitespace-only input throws `ValidationError`.
  2. Short text (`<= 2,000` chars) returns 1 inline chunk unchanged.
  3. Multi-chunk Arabic/English text exceeding 2,000 chars splits with priority (`\n\n` → `\n` → whitespace → grapheme), keeping every chunk `<= 2,000` UTF-16 chars, preserving clickable `https://discord.com/channels/...` links intact whenever a prior boundary exists, trimming only cut-point separator whitespace, and never splitting emojis/surrogate pairs on unbroken tokens `> 2,000` chars.
  4. Oversized reports needing `> 4` inline chunks (or `forceAttachment: true`) emit a concise Arabic plain-text cover note (`<= 2,000` chars; custom cover `> 2,000` chars rejected) plus `report.md` (or `report.txt`) holding the full unmodified report text.
  5. `buildChannelLink()` and `buildMessageLink()` validate 17–20 digit snowflakes and output exact `https://discord.com/channels/<guildId>/<channelId>[/<messageId>]` URLs.

### Scenario E — Owner-Locked Plain-Text DM Sender (US5, SC-005)
- **Suite**: `tests/unit/ownerDmSender.test.ts` | **Contract**: [contracts/owner-dm-and-runtime.md](./contracts/owner-dm-and-runtime.md)
- **Verify**:
  1. Short Arabic DMs, multi-chunk Arabic reports, and oversized attachment-fallback reports deliver strictly to `OWNER_USER_ID` through `PlainTextGuard` and `PacingMiddleware` with zero embeds/components.
  2. First send opens and caches `OWNER_USER_ID`'s DM channel through `PacingMiddleware`; subsequent chunks/sends reuse the cache without re-fetching `createDM`.
  3. Explicit non-owner `recipientUserId` throws `OwnerLockError` before touching Discord; embed/component payloads throw `PlainTextGuardError` before touching Discord.
  4. Failure on chunk `k` of `N` halts immediately without sending chunks `k+1..N`, invalidates the cached DM channel, throws sanitized `OwnerDmDeliveryError` reporting `sentChunks: k - 1` (never leaking `USER_TOKEN`), and never falls back to any server channel.

### Scenario F — User Account Runtime Lifecycle, Owner DM Listener & Secret Hygiene (US6, US7, SC-006, SC-007)
- **Suite**: `tests/unit/selfbotClient.test.ts` | **Contract**: [contracts/owner-dm-and-runtime.md](./contracts/owner-dm-and-runtime.md)
- **Verify**:
  1. Startup transitions `disconnected` → `connecting` → `ready`; concurrent `start()` calls join in-progress startup; `start()` while `ready` is idempotent with zero duplicate listeners; `start()` while `shutting_down` rejects with `UserAccountLifecycleError`.
  2. Operations invoked while not `ready` throw `UserAccountNotReadyError`; foreign guild calls throw `SingleGuildGuardError` with `0` remote requests.
  3. Startup failures and unexpected disconnects transition to `disconnected`, clear DM channel and metadata caches, redact `USER_TOKEN` from all errors/diagnostics, and send `0` automated health/disconnect/token-expiry DMs.
  4. `shutdown()` is idempotent across all states, detaches listeners, aborts pending pacing waits, clears caches, and leaves state `disconnected`.
  5. Owner DM Listener silently ignores non-DM/group-DM messages, self-authored echoes, unauthorized users, and whitespace/attachment-only DMs (`0` vision/attachment analysis); routes valid owner DMs verbatim to `InteractionBus` (`source: 'user_dm'`) first; when no interaction is pending, routes trimmed exact `"الغ"` / case-insensitive `"cancel"` to `onCancelTask` and all other text (including `"cancel only ticket 2"`) to `onEnqueueTask`; catches and sanitizes callback errors without crashing runtime or leaking `USER_TOKEN`.
