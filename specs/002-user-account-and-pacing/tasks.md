# Tasks: User Account Runtime, Safety Guards, Natural Pacing, and Owner DM Bridge

**Input**: Design documents from `/specs/002-user-account-and-pacing/`

**Prerequisites**: [plan.md](./plan.md) (required), [spec.md](./spec.md) (required for user stories), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/](./contracts/), [quickstart.md](./quickstart.md)

**Tests**: Unit tests ARE explicitly requested across all Phase 2 modules (`tests/unit/guildGuard.test.ts`, `tests/unit/plainTextGuard.test.ts`, `tests/unit/pacingMiddleware.test.ts`, `tests/unit/messageFormatter.test.ts`, `tests/unit/ownerDmSender.test.ts`, `tests/unit/selfbotClient.test.ts`) to satisfy constitutional Structural Guard Verification and the 4 mandatory automated exit gates.

**Organization**: Tasks are grouped by user story in strict priority order (P1: US1 → US2 → US3; P2: US4 → US5 → US6; P3: US7) so every story is independently implementable and testable.

## Format: `- [ ] [TaskID] [P?] [Story?] [ROUTING] Description with file path`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: User story traceability (`[US1]`–`[US7]`; omitted on Setup, Foundational, and Polish phases)
- **[ROUTING]**: Mandatory agent assignment tag on every task:
  - **`[WORKER]`** (github copilot): Setup (`src/account/`), `src/types/phase2.ts`, `src/core/messageFormatter.ts`, `tests/unit/messageFormatter.test.ts`, and pure contract unit tests for guards (`tests/unit/guildGuard.test.ts`, `tests/unit/plainTextGuard.test.ts`).
  - **`[ORCHESTRATOR]`** (neon medium): `src/account/guildGuard.ts`, `src/account/plainTextGuard.ts`, `src/account/pacingMiddleware.ts`, `src/account/ownerDmSender.ts`, `src/account/selfbotClient.ts`, stateful/async unit tests (`tests/unit/pacingMiddleware.test.ts`, `tests/unit/ownerDmSender.test.ts`, `tests/unit/selfbotClient.test.ts`), `src/index.ts` exports, constitutional FR-027 audit, and exit gates.
- **ESM Convention**: All relative TypeScript imports in `src/` and `tests/` MUST use explicit `.js` extensions per `tsconfig.json` (`"module": "NodeNext"`).

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Ensure Phase 2 account directory layout and baseline dependencies/exports are ready before foundational types begin.

- [ ] T001 [WORKER] Create `src/account/` directory and verify `package.json` (`discord.js-selfbot-v13`), `tsconfig.json` (`NodeNext` strict ESM), and Phase 1 reused modules (`src/types/phase1.ts`, `src/core/interactionBus.ts`) match the project structure in `specs/002-user-account-and-pacing/plan.md`

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Shared Phase 2 constants, domain interfaces, secret sanitization helpers, and typed error catalog that MUST complete before any user story begins.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

- [ ] T002 [WORKER] Implement shared Phase 2 constants (`PACING_MIN_DELAY_MS`, `PACING_MAX_DELAY_MS`, `DEFAULT_RATE_LIMIT_MAX_RETRIES`, `DEFAULT_RATE_LIMIT_FALLBACK_MS`, `DEFAULT_METADATA_CACHE_TTL_MS`, `DISCORD_MAX_MESSAGE_LENGTH`, `DEFAULT_INLINE_CHUNK_CAP`, `MAX_PLAIN_TEXT_ATTACHMENT_BYTES`, `ALLOWED_PLAIN_TEXT_EXTENSIONS`, `DEFAULT_ATTACHMENT_FILENAME_MD`, `DEFAULT_ATTACHMENT_FILENAME_TXT`, `DEFAULT_ARABIC_ATTACHMENT_COVER`), secret sanitization helpers (`sanitizeUserToken()`, `sanitizeError()`), pure transport/event/domain interfaces & literal unions (`PlainTextGuardErrorReason`, `PacingAbortReason`, `UserAccountLifecycleAction`, `SelfbotPlainTextSendOptions`, `OwnerDmChannelHandle`, `OwnerDmTransport`, `IncomingSelfbotMessageEvent`, `SelfbotTransportClient`, `OwnerDmCommandEvent`, `SelfbotDiagnosticEvent` — keeping class-referencing `*Options` in their owning modules to avoid circular imports), and all 8 typed error classes in `src/types/phase2.ts`, defining canonical models per `specs/002-user-account-and-pacing/data-model.md`, `specs/002-user-account-and-pacing/contracts/guards-and-pacing.md`, and `specs/002-user-account-and-pacing/contracts/owner-dm-and-runtime.md` for `UserAccountReadinessSnapshot.state`, `UserAccountReadinessSnapshot.isReady`, `UserAccountReadinessSnapshot.userId`, `UserAccountReadinessSnapshot.targetGuildId`, `UserAccountReadinessSnapshot.ownerUserId`, `GuardedGuildResource.guildId`, `GuardedGuildResource.guild`, `PlainTextAttachmentInput.filename`, `PlainTextAttachmentInput.content`, `SanitizedPlainTextAttachment.filename`, `SanitizedPlainTextAttachment.content`, `SanitizedPlainTextAttachment.byteLength`, `OutboundMessageInput.content`, `OutboundMessageInput.attachments`, `OutboundMessageInput.replyToMessageId`, `OutboundMessageInput.embeds`, `OutboundMessageInput.components`, `SanitizedPlainTextPayload.content`, `SanitizedPlainTextPayload.attachments`, `SanitizedPlainTextPayload.replyToMessageId`, `PacingMiddlewareOptions.maxRateLimitRetries`, `PacingMiddlewareOptions.defaultCacheTtlMs`, `PacingMiddlewareOptions.random`, `PacingMiddlewareOptions.now`, `PacingMiddlewareOptions.sleep`, `PacingScheduleOptions.signal`, `MetadataCacheOptions.ttlMs`, `MetadataCacheOptions.signal`, `RateLimitDetectionResult.isRateLimited`, `RateLimitDetectionResult.retryAfterMs`, `MetadataCacheEntry.value`, `MetadataCacheEntry.cachedAtMs`, `MetadataCacheEntry.expiresAtMs`, `FormatMessageOptions.maxChunkLength`, `FormatMessageOptions.maxInlineChunks`, `FormatMessageOptions.forceAttachment`, `FormatMessageOptions.attachmentFormat`, `FormatMessageOptions.attachmentFilename`, `FormatMessageOptions.coverMessage`, `FormattedMessageOutput.mode`, `FormattedMessageOutput.chunks`, `FormattedMessageOutput.coverText`, `FormattedMessageOutput.attachment`, `SendOwnerDmOptions.recipientUserId`, `SendOwnerDmOptions.signal`, `OwnerDmSendResult.mode`, `OwnerDmSendResult.recipientUserId`, `OwnerDmSendResult.chunksSent`, `OwnerDmSendResult.messageIds`, `OwnerDmSendResult.attachmentFilename`, `OwnerDmRoutingDecision.decision`, `OwnerDmRoutingDecision.taskId`, `OwnerDmRoutingDecision.interactionOutcome`, `SingleGuildGuardError.expectedGuildId`, `SingleGuildGuardError.receivedGuildId`, `PlainTextGuardError.reason`, `PlainTextGuardError.forbiddenFields`, `PacingRateLimitError.attempts`, `PacingRateLimitError.retryAfterMs`, `PacingAbortedError.reason`, `OwnerLockError.expectedOwnerUserId`, `OwnerLockError.receivedUserId`, `OwnerDmDeliveryError.sentChunks`, `OwnerDmDeliveryError.totalChunks`, `OwnerDmDeliveryError.cause`, `UserAccountNotReadyError.currentState`, `UserAccountLifecycleError.currentState`, and `UserAccountLifecycleError.action` (depends on T001)

**Checkpoint**: Foundation ready — US1, US2, US3, and US4 can now begin in parallel across `[WORKER]` and `[ORCHESTRATOR]`.

---

## Phase 3: User Story 1 - Strict Single-Guild Isolation Guard (Priority: P1) 🎯 MVP

**Goal**: Lock every User Account server operation structurally to the single configured `TARGET_GUILD_ID`, rejecting foreign, missing, or malformed guild and channel/resource identifiers synchronously with `0` remote calls.

**Independent Test**: Run `npx vitest run tests/unit/guildGuard.test.ts` and verify target guild acceptance, constructor validation, synchronous `SingleGuildGuardError` on foreign/missing/malformed guild and resource IDs (`0` remote calls), and absence of multi-guild/override APIs.

### Tests for User Story 1 ⚠️

> **NOTE: Write these tests FIRST, ensure they FAIL before implementation**

- [ ] T003 [P] [US1] [WORKER] Write unit tests for `SingleGuildGuard` in `tests/unit/guildGuard.test.ts` covering valid `TARGET_GUILD_ID` allowance, constructor `ValidationError` on invalid guild IDs, synchronous `SingleGuildGuardError` rejection on foreign/missing/empty/malformed guild IDs and `GuardedGuildResource` channel/resource contexts with `0` remote callback invocations in `guardOperation()`, and absence of multi-guild or override options per `specs/002-user-account-and-pacing/contracts/guards-and-pacing.md` Section 1 and `specs/002-user-account-and-pacing/quickstart.md` Scenario A (depends on T002)

### Implementation for User Story 1

- [ ] T004 [US1] [ORCHESTRATOR] Implement `SingleGuildGuard` (`isTargetGuild()`, `assertGuildId()`, `assertResourceGuild()`, `assertChannelInTargetGuild()`, `guardOperation()`) in `src/account/guildGuard.ts` per `specs/002-user-account-and-pacing/contracts/guards-and-pacing.md` Section 1 and `specs/002-user-account-and-pacing/data-model.md` (`GuardedGuildResource.guildId`, `GuardedGuildResource.guild`, `SingleGuildGuardError.expectedGuildId`, `SingleGuildGuardError.receivedGuildId`) (depends on T003)

**Checkpoint**: User Story 1 is independently functional and passes `tests/unit/guildGuard.test.ts`.

---

## Phase 4: User Story 2 - Plain-Text-Only Outbound Safety Guard (Priority: P1)

**Goal**: Enforce a strict structural plain-text outbound contract across all User Account messages, stripping empty `embeds`/`components` arrays and rejecting embeds, components/buttons, rich/unknown fields, empty payloads, and invalid/oversized attachments before contacting Discord.

**Independent Test**: Run `npx vitest run tests/unit/plainTextGuard.test.ts` and verify valid plain-text + `.txt`/`.md` attachment + reply snowflake acceptance, empty-array stripping, frozen clean output, and `PlainTextGuardError` rejection of all forbidden or invalid payloads.

### Tests for User Story 2 ⚠️

> **NOTE: Write these tests FIRST, ensure they FAIL before implementation**

- [ ] T005 [P] [US2] [WORKER] Write unit tests for `PlainTextGuard`, `sanitizePlainTextPayload()`, and `toSelfbotSendOptions()` in `tests/unit/plainTextGuard.test.ts` covering valid plain-text payloads, `.txt`/`.md` attachments, optional reply snowflake, empty `embeds: []`/`components: []` omission, frozen clean output, and `PlainTextGuardError` rejection for non-empty `embeds`, singular `embed`, non-empty `components`, `stickers`/`poll`/`activity`/`forward`/`buttons`/`actionRows`/`files`, unknown fields, empty payloads, over-limit content, invalid reply snowflakes, path-traversal/disallowed/empty/oversized attachments per `specs/002-user-account-and-pacing/contracts/guards-and-pacing.md` Section 2 and `specs/002-user-account-and-pacing/quickstart.md` Scenario B (depends on T002)

### Implementation for User Story 2

- [ ] T006 [US2] [ORCHESTRATOR] Implement `PlainTextGuard`, `sanitizePlainTextPayload()`, and `toSelfbotSendOptions()` in `src/account/plainTextGuard.ts` per `specs/002-user-account-and-pacing/contracts/guards-and-pacing.md` Section 2 and `specs/002-user-account-and-pacing/data-model.md` (`OutboundMessageInput.content`, `OutboundMessageInput.attachments`, `OutboundMessageInput.replyToMessageId`, `OutboundMessageInput.embeds`, `OutboundMessageInput.components`, `PlainTextAttachmentInput.filename`, `PlainTextAttachmentInput.content`, `SanitizedPlainTextAttachment.filename`, `SanitizedPlainTextAttachment.content`, `SanitizedPlainTextAttachment.byteLength`, `SanitizedPlainTextPayload.content`, `SanitizedPlainTextPayload.attachments`, `SanitizedPlainTextPayload.replyToMessageId`, `PlainTextGuardError.reason`, `PlainTextGuardError.forbiddenFields`) (depends on T005)

**Checkpoint**: User Story 2 is independently functional and passes `tests/unit/plainTextGuard.test.ts`.

---

## Phase 5: User Story 3 - Fixed Natural Pacing, Rate-Limit Backoff, and Metadata Caching (Priority: P1)

**Goal**: Serialize every User Account remote API call with fixed randomized `1,000–2,000` ms inter-call delays measured from prior settlement (immediate first call), automatic HTTP `429` `Retry-After` normalization and bounded retries, per-call vs. shutdown aborts, and a bounded TTL metadata cache with zero bypass flags or speed profiles.

**Independent Test**: Run `npx vitest run tests/unit/pacingMiddleware.test.ts` and verify FIFO serialization (`maxConcurrent === 1`), `[1,000, 2,000]` ms spacing, HTTP `429` normalization & retry exhaustion, non-429 isolation, caller vs. shutdown aborts, TTL cache hits/expiry/invalidation, and absence of bypass controls.

### Tests for User Story 3 ⚠️

> **NOTE: Write these tests FIRST, ensure they FAIL before implementation**

- [ ] T007 [P] [US3] [ORCHESTRATOR] Write unit tests for `extractRateLimitInfo()` and `PacingMiddleware` in `tests/unit/pacingMiddleware.test.ts` covering immediate first call vs. serialized FIFO randomized delays measured from prior settlement (`maxConcurrent === 1`), HTTP `429` detection & `Retry-After` normalization (`RateLimitError.timeout`, HTTP header seconds/HTTP-date, `retry_after` seconds, camelCase `retryAfter`, missing/zero/malformed fallback), retry exhaustion (`PacingRateLimitError`), non-429 propagation without queue stall, caller `AbortSignal` (`PacingAbortedError('caller_abort')`) vs. `shutdown()` (`PacingAbortedError('shutdown')`) and `reopen()`, TTL metadata cache hits (`0` remote calls / `0` delay), expiry, non-caching of rejected fetches, targeted/full `invalidateCache()`, and absence of bypass/speed-profile controls per `specs/002-user-account-and-pacing/contracts/guards-and-pacing.md` Section 3 and `specs/002-user-account-and-pacing/quickstart.md` Scenario C (depends on T002)

### Implementation for User Story 3

- [ ] T008 [US3] [ORCHESTRATOR] Implement `extractRateLimitInfo()` and `PacingMiddleware` (`schedule()`, `getCachedOrFetch()`, `invalidateCache()`, `getCacheSize()`, `getPendingCount()`, `isShutdown()`, `shutdown()`, `reopen()`) in `src/account/pacingMiddleware.ts` per `specs/002-user-account-and-pacing/contracts/guards-and-pacing.md` Section 3 and `specs/002-user-account-and-pacing/data-model.md` (`PacingMiddlewareOptions.maxRateLimitRetries`, `PacingMiddlewareOptions.defaultCacheTtlMs`, `PacingMiddlewareOptions.random`, `PacingMiddlewareOptions.now`, `PacingMiddlewareOptions.sleep`, `PacingScheduleOptions.signal`, `MetadataCacheOptions.ttlMs`, `MetadataCacheOptions.signal`, `RateLimitDetectionResult.isRateLimited`, `RateLimitDetectionResult.retryAfterMs`, `MetadataCacheEntry.value`, `MetadataCacheEntry.cachedAtMs`, `MetadataCacheEntry.expiresAtMs`, `PacingRateLimitError.attempts`, `PacingRateLimitError.retryAfterMs`, `PacingAbortedError.reason`) (depends on T007)

**Checkpoint**: All Priority P1 user stories (US1, US2, US3) are independently functional and verified.

---

## Phase 6: User Story 4 - Message Formatting, Auto-Splitting, Attachment Fallback, and Clickable Links (Priority: P2)

**Goal**: Provide Unicode-safe 2,000-character auto-splitting preserving clickable Discord links and emojis, automatic `.md`/`.txt` attachment fallback with concise Arabic default cover note when exceeding the inline chunk cap, and strict snowflake-validated clickable Discord link builders.

**Independent Test**: Run `npx vitest run tests/unit/messageFormatter.test.ts` and verify empty input rejection, short fast-path, priority split order (`\n\n` → `\n` → whitespace → `Intl.Segmenter`), intact Discord URLs, emoji safety, `> 4` chunk attachment fallback, and exact channel/message URL formatting.

### Tests for User Story 4 ⚠️

> **NOTE: Write these tests FIRST, ensure they FAIL before implementation**

- [ ] T009 [P] [US4] [WORKER] Write unit tests for `buildChannelLink()`, `buildMessageLink()`, `splitMessage()`, and `formatOutboundMessage()` in `tests/unit/messageFormatter.test.ts` covering snowflake validation and exact URL formats, empty/whitespace `ValidationError`, short single-chunk preservation, priority-ordered splitting (`\n\n` → `\n` → whitespace → `Intl.Segmenter` grapheme fallback), intact clickable Discord URLs in mixed Arabic/English text, cut-point whitespace trimming without content loss, surrogate-pair/emoji safety on unbroken long tokens, automatic attachment fallback above the inline chunk cap (`DEFAULT_ARABIC_ATTACHMENT_COVER`, `report.md`/`report.txt`, full unmodified report content), `forceAttachment`, custom filename validation, and over-limit cover message rejection per `specs/002-user-account-and-pacing/contracts/message-formatter.md` and `specs/002-user-account-and-pacing/quickstart.md` Scenario D (depends on T002)

### Implementation for User Story 4

- [ ] T010 [US4] [WORKER] Implement `buildChannelLink()`, `buildMessageLink()`, `splitMessage()`, and `formatOutboundMessage()` in `src/core/messageFormatter.ts` per `specs/002-user-account-and-pacing/contracts/message-formatter.md` and `specs/002-user-account-and-pacing/data-model.md` (`FormatMessageOptions.maxChunkLength`, `FormatMessageOptions.maxInlineChunks`, `FormatMessageOptions.forceAttachment`, `FormatMessageOptions.attachmentFormat`, `FormatMessageOptions.attachmentFilename`, `FormatMessageOptions.coverMessage`, `FormattedMessageOutput.mode`, `FormattedMessageOutput.chunks`, `FormattedMessageOutput.coverText`, `FormattedMessageOutput.attachment`) (depends on T009)

**Checkpoint**: User Story 4 is independently functional and passes `tests/unit/messageFormatter.test.ts`.

---

## Phase 7: User Story 5 - Owner-Locked Plain-Text DM Sender (Priority: P2)

**Goal**: Deliver formatted plain-text Arabic DMs (inline chunks or `.md`/`.txt` attachment fallback) strictly to `OWNER_USER_ID` through `PlainTextGuard` and `PacingMiddleware`, caching the DM channel handle locally and halting immediately on partial failure without ever falling back to server channels.

**Independent Test**: Run `npx vitest run tests/unit/ownerDmSender.test.ts` and verify recipient lock (`OwnerLockError`), plain-text pre-validation (`PlainTextGuardError`), DM channel caching across multi-chunk sends, attachment fallback delivery, and immediate halt + cache invalidation + sanitized `OwnerDmDeliveryError` on partial chunk failure with zero server-channel fallback.

### Tests for User Story 5 ⚠️

> **NOTE: Write these tests FIRST, ensure they FAIL before implementation**

- [ ] T011 [P] [US5] [ORCHESTRATOR] Write unit tests for `OwnerDmSender` in `tests/unit/ownerDmSender.test.ts` covering constructor `ownerUserId` validation, `OwnerLockError` on non-owner `recipientUserId` (`0` Discord calls), `PlainTextGuardError` on embeds/components via `sendPayload()` before hitting Discord, `UserAccountNotReadyError` when transport is not ready, short Arabic inline delivery, multi-chunk Arabic delivery reusing a single cached DM channel opened via `PacingMiddleware`, oversized report attachment fallback with zero embeds/components, immediate halt on chunk `k` failure with cache invalidation, sanitized `OwnerDmDeliveryError` reporting `sentChunks` (omitting `USER_TOKEN`), and zero server-channel fallback per `specs/002-user-account-and-pacing/contracts/owner-dm-and-runtime.md` Section 1 and `specs/002-user-account-and-pacing/quickstart.md` Scenario E (depends on T006, T008, T010)

### Implementation for User Story 5

- [ ] T012 [US5] [ORCHESTRATOR] Implement `OwnerDmSender` (`send()`, `sendPayload()`, `invalidateDmChannelCache()`, `hasCachedDmChannel()`) in `src/account/ownerDmSender.ts` per `specs/002-user-account-and-pacing/contracts/owner-dm-and-runtime.md` Section 1 and `specs/002-user-account-and-pacing/data-model.md` (`SendOwnerDmOptions.recipientUserId`, `SendOwnerDmOptions.signal`, `OwnerDmSendResult.mode`, `OwnerDmSendResult.recipientUserId`, `OwnerDmSendResult.chunksSent`, `OwnerDmSendResult.messageIds`, `OwnerDmSendResult.attachmentFilename`, `OwnerLockError.expectedOwnerUserId`, `OwnerLockError.receivedUserId`, `OwnerDmDeliveryError.sentChunks`, `OwnerDmDeliveryError.totalChunks`, `OwnerDmDeliveryError.cause`) (depends on T011)

**Checkpoint**: User Story 5 is independently functional and passes `tests/unit/ownerDmSender.test.ts`.

---

## Phase 8: User Story 6 - Owner-Only DM Listener and Reply/Cancel/Enqueue Routing (Priority: P2)

**Goal**: Capture plain-text DMs strictly from `OWNER_USER_ID` (silently ignoring non-DM/group-DM channels, self echoes, non-owner users, and whitespace/attachment-only DMs), route valid messages verbatim to `InteractionBus` (`source: 'user_dm'`) first, and when idle dispatch exact `"الغ"` / case-insensitive `"cancel"` to `onCancelTask` or other non-empty text to `onEnqueueTask` with isolated, sanitized callback error handling.

**Independent Test**: Run `npx vitest run tests/unit/selfbotClient.test.ts` (Owner DM Listener suite) and verify all 4 silent ignore filters, `InteractionBus` precedence with `user_dm` origin, exact vs. multi-word cancel matching, and sanitized callback error isolation.

### Tests for User Story 6 ⚠️

> **NOTE: Write these tests FIRST, ensure they FAIL before implementation**

- [ ] T013 [US6] [ORCHESTRATOR] Write Owner DM Listener unit tests in `tests/unit/selfbotClient.test.ts` covering strict filter precedence (`ignored_non_dm` for guild channels and group DMs, `ignored_self` for self-echo prevention, `ignored_unauthorized` for non-owner users, `ignored_empty` for whitespace-only and attachment-only DMs with zero attachment/vision analysis), verbatim routing to `InteractionBus` tagged `source: 'user_dm'` resolving pending `ask_owner`/`need-approval` waits without triggering cancel/enqueue callbacks, idle-state exact trimmed `"الغ"` / case-insensitive `"cancel"` invoking `onCancelTask`, multi-word instructions (e.g. `"cancel only ticket 2"`) invoking `onEnqueueTask`, and callback error isolation emitting sanitized `onDiagnostic` omitting `USER_TOKEN` per `specs/002-user-account-and-pacing/contracts/owner-dm-and-runtime.md` Section 2 and `specs/002-user-account-and-pacing/quickstart.md` Scenario F (depends on T004, T006, T008, T012)

### Implementation for User Story 6

- [ ] T014 [US6] [ORCHESTRATOR] Implement `SelfbotClient` core construction (`SelfbotClientOptions`, validating `userToken`, `ownerUserId`, `targetGuildId` and wiring `SingleGuildGuard`, `PlainTextGuard`, `PacingMiddleware`, and `OwnerDmSender`), direct re-export of `sanitizeUserToken`/`sanitizeError` from `../types/phase2.js`, minimal `start()`/`onMessageCreate` transport listener wiring (capturing `selfUserId` and dispatching incoming events), and `handleIncomingMessage()` routing in `src/account/selfbotClient.ts` per `specs/002-user-account-and-pacing/contracts/owner-dm-and-runtime.md` Section 2 and `specs/002-user-account-and-pacing/data-model.md` (`OwnerDmRoutingDecision.decision`, `OwnerDmRoutingDecision.taskId`, `OwnerDmRoutingDecision.interactionOutcome`) (depends on T013)

**Checkpoint**: User Story 6 is independently functional and passes its Owner DM Listener test suite in `tests/unit/selfbotClient.test.ts`.

---

## Phase 9: User Story 7 - User Account Runtime Lifecycle and Readiness Management (Priority: P3)

**Goal**: Complete `SelfbotClient`'s full 4-state lifecycle machine (`disconnected` ↔ `connecting` ↔ `ready` ↔ `shutting_down`), idempotent `start()`/`shutdown()`, guarded server execution/caching helpers, secret-safe diagnostics/serialization, zero automated disconnect/health DMs, and the production `discord.js-selfbot-v13` transport adapter.

**Independent Test**: Run `npx vitest run tests/unit/selfbotClient.test.ts` and verify all lifecycle transitions, concurrent `start()` coalescing, idempotent `shutdown()`, not-ready & single-guild enforcement, disconnect/startup-failure cache clearing with `0` automated DMs, and `0` `USER_TOKEN` occurrences in errors/diagnostics/readiness/`toJSON`/`util.inspect`.

### Tests for User Story 7 ⚠️

> **NOTE: Write these tests FIRST, ensure they FAIL before implementation**

- [ ] T015 [US7] [ORCHESTRATOR] Add User Account runtime lifecycle, guarded execution, and secret hygiene unit tests to `tests/unit/selfbotClient.test.ts` covering `disconnected` → `connecting` → `ready` → `shutting_down` → `disconnected` state transitions, restart after `shutdown()` reopening `PacingMiddleware`, concurrent `start()` coalescing, idempotent `start()` while `ready` (zero duplicate listeners), `start()` while `shutting_down` throwing `UserAccountLifecycleError`, `UserAccountNotReadyError` when not `ready`, `executeGuardedServerCall()` and `getGuardedServerMetadata()` validating `SingleGuildGuard` (`0` remote calls on foreign/invalid guild) before readiness and pacing/caching, startup failure and unexpected disconnect clearing DM channel and TTL caches with `0` automated health/disconnect/token-expiry DMs, `onError` sanitized diagnostics, idempotent `shutdown()` across all states detaching listeners and aborting pending pacing waits, and zero `USER_TOKEN` exposure in thrown errors, `onDiagnostic`, `getReadinessStatus()`, `JSON.stringify()`, and `util.inspect()` per `specs/002-user-account-and-pacing/contracts/owner-dm-and-runtime.md` Section 2 and `specs/002-user-account-and-pacing/quickstart.md` Scenario F (depends on T014)

### Implementation for User Story 7

- [ ] T016 [US7] [ORCHESTRATOR] Complete `SelfbotClient` full 4-state lifecycle machine (`getReadinessStatus()`, `assertReady()`, idempotent/coalescing `start()` invoking `pacingMiddleware.reopen()` if shut down, idempotent `shutdown()`, `onDisconnect`/`onError` handling, `sendOwnerDm()`, `executeGuardedServerCall()`, `getGuardedServerMetadata()`, `toJSON()`, `Symbol.for('nodejs.util.inspect.custom')`) and default `discord.js-selfbot-v13` (`Client` + `MessageAttachment`) transport adapter factory in `src/account/selfbotClient.ts` per `specs/002-user-account-and-pacing/contracts/owner-dm-and-runtime.md` Section 2 and `specs/002-user-account-and-pacing/data-model.md` (`UserAccountReadinessSnapshot.state`, `UserAccountReadinessSnapshot.isReady`, `UserAccountReadinessSnapshot.userId`, `UserAccountReadinessSnapshot.targetGuildId`, `UserAccountReadinessSnapshot.ownerUserId`, `UserAccountNotReadyError.currentState`, `UserAccountLifecycleError.currentState`, `UserAccountLifecycleError.action`) (depends on T015)

**Checkpoint**: All 7 user stories (US1–US7) are complete and independently verified.

---

## Phase 10: Polish & Cross-Cutting Concerns

**Purpose**: Phase 2 barrel exports, cross-module integration verification, FR-027/SC-007 constitutional audit, and the 4 mandatory automated exit gates.

- [ ] T017 [ORCHESTRATOR] Wire Phase 2 barrel exports in `src/index.ts` (re-exporting `src/types/phase2.js`, `src/core/messageFormatter.js`, `src/account/guildGuard.js`, `src/account/plainTextGuard.js`, `src/account/pacingMiddleware.js`, `src/account/ownerDmSender.js`, and `src/account/selfbotClient.js` while preserving all Phase 1 exports and `GLIA_VERSION`/`getAppInfo()`) (depends on T016)
- [ ] T018 [ORCHESTRATOR] Add cross-module Phase 2 integration test in `tests/unit/selfbotClient.test.ts` verifying end-to-end flow across `SelfbotClient` → `SingleGuildGuard` → `PacingMiddleware` → `MessageFormatter` → `PlainTextGuard` → `OwnerDmSender` → `InteractionBus` (`source: 'user_dm'`) → unexpected disconnect cache invalidation → restart and idempotent `shutdown()` per `specs/002-user-account-and-pacing/plan.md` Key Cross-Module Integration Invariants (depends on T017)
- [ ] T019 [P] [ORCHESTRATOR] Audit all Phase 2 source files (`src/types/phase2.ts`, `src/core/messageFormatter.ts`, `src/account/guildGuard.ts`, `src/account/plainTextGuard.ts`, `src/account/pacingMiddleware.ts`, `src/account/ownerDmSender.ts`, `src/account/selfbotClient.ts`, `src/index.ts`) against FR-027, SC-007, and `specs/002-user-account-and-pacing/data-model.md` Section 4 confirming zero of the 13 constitutional Permanent Out-of-Scope capabilities exist and zero `USER_TOKEN` leakage paths remain (depends on T017)
- [ ] T020 [ORCHESTRATOR] Execute all four mandatory automated exit gates (`npm run lint`, `npm run typecheck`, `npm test`, `npm run build` in `package.json`) and confirm every validation scenario in `specs/002-user-account-and-pacing/quickstart.md` passes cleanly (depends on T018, T019)

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — start immediately (`T001`).
- **Foundational (Phase 2)**: Depends on Setup (`T001`) — BLOCKS all user stories (`T002`).
- **User Stories (Phases 3–9)**: All depend on Foundational completion (`T002`):
  - **US1 (Phase 3, P1)** (`T003`–`T004`): Independent after Phase 2.
  - **US2 (Phase 4, P1)** (`T005`–`T006`): Independent after Phase 2.
  - **US3 (Phase 5, P1)** (`T007`–`T008`): Independent after Phase 2.
  - **US4 (Phase 6, P2)** (`T009`–`T010`): Independent after Phase 2.
  - **US5 (Phase 7, P2)** (`T011`–`T012`): Depends on US2 (`PlainTextGuard` in `T006`), US3 (`PacingMiddleware` in `T008`), and US4 (`MessageFormatter` in `T010`).
  - **US6 (Phase 8, P2)** (`T013`–`T014`): Depends on US1 (`T004`), US2 (`T006`), US3 (`T008`), and US5 (`T012`) to compose `SelfbotClient` and test DM listener routing.
  - **US7 (Phase 9, P3)** (`T015`–`T016`): Extends `src/account/selfbotClient.ts` and `tests/unit/selfbotClient.test.ts` cleanly after US6 (`T014`).
- **Polish & Exit Gates (Phase 10)**: Depends on all User Stories (`T003`–`T016`) being complete (`T017`–`T020`).

### Dependency Graph

```mermaid
flowchart TD
    P1["Phase 1: Setup [WORKER] (T001)"] --> T002["Phase 2: src/types/phase2.ts [WORKER] (T002)"]

    T002 --> US1["Phase 3: US1 SingleGuildGuard (T003 [WORKER] -> T004 [ORCHESTRATOR])"]
    T002 --> US2["Phase 4: US2 PlainTextGuard (T005 [WORKER] -> T006 [ORCHESTRATOR])"]
    T002 --> US3["Phase 5: US3 PacingMiddleware [ORCHESTRATOR] (T007 -> T008)"]
    T002 --> US4["Phase 6: US4 MessageFormatter [WORKER] (T009 -> T010)"]

    US2 --> US5["Phase 7: US5 OwnerDmSender [ORCHESTRATOR] (T011 -> T012)"]
    US3 --> US5
    US4 --> US5

    US1 --> US6["Phase 8: US6 Owner DM Listener [ORCHESTRATOR] (T013 -> T014)"]
    US5 --> US6

    US6 --> US7["Phase 9: US7 SelfbotClient Lifecycle [ORCHESTRATOR] (T015 -> T016)"]

    US7 --> P10["Phase 10: Exports, Integration, Audit & Exit Gates [ORCHESTRATOR] (T017 -> T020)"]
```

### Parallel Opportunities

- **Wave 1 (After T002 completes — 4 independent parallel streams across `[WORKER]` and `[ORCHESTRATOR]`)**:
  - **`[WORKER]` Stream A (US4)**: `T009` (`tests/unit/messageFormatter.test.ts`) → `T010` (`src/core/messageFormatter.ts`).
  - **`[WORKER]` Stream B (US1 & US2 tests)**: `T003` (`tests/unit/guildGuard.test.ts`) and `T005` (`tests/unit/plainTextGuard.test.ts`) in parallel.
  - **`[ORCHESTRATOR]` Stream C (US3)**: `T007` (`tests/unit/pacingMiddleware.test.ts`) → `T008` (`src/account/pacingMiddleware.ts`) runs concurrently while `[WORKER]` builds `T003`, `T005`, `T009`, `T010`.
- **Wave 2 (As `T003` and `T005` complete)**:
  - **`[ORCHESTRATOR]`**: `T004` (`src/account/guildGuard.ts`) and `T006` (`src/account/plainTextGuard.ts`) run in parallel (different files).
- **Wave 3 (Once US2 `T006`, US3 `T008`, US4 `T010` finish)**:
  - **`[ORCHESTRATOR]`**: US5 (`T011` → `T012`) → US6 (`T013` → `T014`) → US7 (`T015` → `T016`).
- **Wave 4 (Phase 10)**:
  - `T018` (cross-module integration test in `tests/unit/selfbotClient.test.ts`) and `T019` (FR-027/SC-007 audit) run in parallel before final exit gates (`T020`).

---

## Parallel Execution Examples

### Post-Foundational Dual-Agent Wave (US1–US4)

```text
[WORKER] Parallel Batch (after T002):
  - T003 [P] [US1] [WORKER] tests/unit/guildGuard.test.ts
  - T005 [P] [US2] [WORKER] tests/unit/plainTextGuard.test.ts
  - T009 [P] [US4] [WORKER] tests/unit/messageFormatter.test.ts
  -> then T010 [US4] [WORKER] src/core/messageFormatter.ts

[ORCHESTRATOR] Concurrent Track (after T002):
  - T007 [P] [US3] [ORCHESTRATOR] tests/unit/pacingMiddleware.test.ts
  - T008 [US3] [ORCHESTRATOR] src/account/pacingMiddleware.ts
  -> then (as T003 & T005 complete):
  - T004 [US1] [ORCHESTRATOR] src/account/guildGuard.ts
  - T006 [US2] [ORCHESTRATOR] src/account/plainTextGuard.ts
```

### Phase 10 Parallel Verification Wave

```text
After T017 (src/index.ts):
  - T018 [ORCHESTRATOR] Cross-module integration test in tests/unit/selfbotClient.test.ts
  - T019 [P] [ORCHESTRATOR] FR-027 / SC-007 Permanent Out-of-Scope & secret hygiene audit
  -> then T020 [ORCHESTRATOR] npm run lint && npm run typecheck && npm test && npm run build
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 1: Setup (`T001`).
2. Complete Phase 2: Foundational (`T002` — `src/types/phase2.ts`).
3. Complete Phase 3: User Story 1 (`T003`–`T004` — `SingleGuildGuard`).
4. **STOP and VALIDATE**: Run `npx vitest run tests/unit/guildGuard.test.ts` to confirm strict single-guild isolation with `0` remote calls on foreign/invalid guild IDs.

### Incremental Delivery (Priority Order)

1. **Foundation** (Phases 1–2): `src/account/` setup and `src/types/phase2.ts`.
2. **P1 Safety & Pacing Core** (Phases 3–5): US1 (`SingleGuildGuard`), US2 (`PlainTextGuard`), US3 (`PacingMiddleware` + TTL cache).
3. **P2 Formatting & Bidirectional Owner DM Bridge** (Phases 6–8): US4 (`MessageFormatter` + link builders), US5 (`OwnerDmSender`), US6 (`SelfbotClient` Owner DM Listener & `InteractionBus` routing).
4. **P3 Runtime Lifecycle & Readiness** (Phase 9): US7 (`SelfbotClient` 4-state lifecycle, guarded server execution, secret redaction, default `discord.js-selfbot-v13` adapter).
5. **Release Readiness** (Phase 10): `src/index.ts` exports, cross-module integration test, FR-027/SC-007 audit, and all 4 mandatory automated exit gates (`lint`, `typecheck`, `test`, `build`).

---

## Routing Summary

| Routing Tag | Agent | Scope | Task IDs | Count |
| --- | --- | --- | --- | --- |
| `[WORKER]` | GitHub Copilot | Setup, `src/types/phase2.ts`, `src/core/messageFormatter.ts`, `tests/unit/messageFormatter.test.ts`, `tests/unit/guildGuard.test.ts`, `tests/unit/plainTextGuard.test.ts` | T001–T003, T005, T009–T010 | 6 |
| `[ORCHESTRATOR]` | Neon Medium | `src/account/guildGuard.ts`, `src/account/plainTextGuard.ts`, `src/account/pacingMiddleware.ts`, `src/account/ownerDmSender.ts`, `src/account/selfbotClient.ts`, `tests/unit/pacingMiddleware.test.ts`, `tests/unit/ownerDmSender.test.ts`, `tests/unit/selfbotClient.test.ts`, `src/index.ts`, FR-027 audit & exit gates | T004, T006–T008, T011–T020 | 14 |
| **Total** | — | **All Phase 2 Tasks** | **T001–T020** | **20** |
