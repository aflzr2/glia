# Implementation Plan: User Account Runtime, Safety Guards, Natural Pacing, and Owner DM Bridge

**Branch**: `002-user-account-and-pacing` | **Date**: 2026-12-30 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/002-user-account-and-pacing/spec.md`

## Summary

Phase 2 delivers Glia's stealth, safety-hardened User Account execution foundation and bidirectional Owner DM bridge on top of Phase 1's validated configuration and `InteractionBus`:
1. **Shared Phase 2 Domain Types & Typed Error Hierarchy** (`src/types/phase2.ts`): Fixed constitutional pacing bounds (`1,000–2,000` ms), attachment/message limits, readiness state snapshots, outbound plain-text contracts, DM routing decision types, and dedicated guard/lifecycle/delivery error classes with secret sanitization.
2. **Structural Safety Guards & Centralized Pacing Middleware**:
   - `SingleGuildGuard` (`src/account/guildGuard.ts`): Immutable single-guild lock to `TARGET_GUILD_ID` (`1424000843795136645`) rejecting missing, malformed, or foreign guild/resource IDs synchronously before hitting Discord.
   - `PlainTextGuard` (`src/account/plainTextGuard.ts`): Structural outbound payload validator allowing only plain text (`<= 2,000` chars), `.txt`/`.md` report attachments (`<= 8 MiB`, safe base filenames), and optional reply snowflake while rejecting embeds, components/buttons, stickers, polls, and unknown rich fields and stripping empty arrays.
   - `PacingMiddleware` (`src/account/pacingMiddleware.ts`): Serialized FIFO execution with fixed randomized `1,000–2,000` ms inter-call delays measured from prior call settlement (immediate first call), automatic HTTP `429` `Retry-After` normalization and bounded retries (default 3), per-call abort vs. shutdown abort semantics, and a guild/channel metadata TTL cache (default 60s) with zero bypass flags or multi-speed profiles.
3. **Unicode-Safe Message Formatter & Link Builders** (`src/core/messageFormatter.ts`): Priority-ordered 2,000-character auto-splitting (`\n\n` → `\n` → whitespace → `Intl.Segmenter` grapheme fallback) preserving clickable Discord links and multi-byte emojis, automatic `.md`/`.txt` attachment fallback above 4 inline chunks with a concise Arabic default cover note, and strict snowflake-validated `https://discord.com/channels/...` URL builders.
4. **Owner-Locked Plain-Text DM Sender & User Account Runtime** (`src/account/ownerDmSender.ts`, `src/account/selfbotClient.ts`): `discord.js-selfbot-v13` runtime wrapper behind an injectable transport adapter managing `disconnected`/`connecting`/`ready`/`shutting_down` idempotency, secret-safe diagnostics (zero `USER_TOKEN` leakage and zero automated health/disconnect DMs), cached owner DM channel delivery with immediate halt-on-error semantics, and an Owner-Only DM Listener routing verbatim owner replies first to Phase 1's `InteractionBus` (`source: 'user_dm'`) and otherwise dispatching exact `"الغ"`/`"cancel"` or new-task enqueue callbacks.

All technical decisions are documented in [research.md](./research.md), entities and state transitions in [data-model.md](./data-model.md), module interfaces in [contracts/](./contracts/), and end-to-end verification scenarios in [quickstart.md](./quickstart.md).

## Technical Context

**Language/Version**: Node.js 20+ (LTS) with TypeScript 5.8 (`strict: true`, `noUncheckedIndexedAccess: true`, native ESM `NodeNext`)

**Primary Dependencies**: `discord.js-selfbot-v13` (`3.7.1`, `^3.6.0` in `package.json`), Phase 1 core (`src/types/phase1.ts`, `src/core/interactionBus.ts`)

**Storage**: In-memory TTL metadata cache (`Map<string, MetadataCacheEntry>`) and cached owner DM channel handle (no new SQLite tables or migrations in Phase 2)

**Testing**: `vitest` (`^3.1.3`), `eslint` (`^9.26.0`), `tsc --noEmit`

**Target Platform**: Linux VPS (Node.js 20+ local single-process service, containerized via Docker / Docker Compose)

**Project Type**: Single Node.js/TypeScript backend service & internal User Account gateway/safety layer (consumed by Phase 3 `serverActions.ts`/MCP server and Phase 4 Bot/Watchers)

**Performance Goals**: Zero remote calls on cached metadata hits within 60s TTL; deterministic 1,000–2,000 ms randomized spacing between consecutive remote User Account calls; immediate prompt rejection on caller abort or guard violation without waiting in queue

**Constraints**: Single-guild lock strictly to `TARGET_GUILD_ID`; zero embeds/components/buttons on User Account outbound messages; fixed 1,000–2,000 ms pacing with zero bypass/multi-speed profiles; zero `USER_TOKEN` leakage in errors/logs/readiness; zero server-channel DM fallbacks; zero automated disconnect/health DM alerts; zero of the 13 constitutional Permanent Out-of-Scope features

**Scale/Scope**: Single-owner personal Discord User Account runtime (`OWNER_USER_ID=610106151060635649`) locked to one Discord guild (`TARGET_GUILD_ID=1424000843795136645`), serialized single-stream remote API pacing

## Constitution Check

*GATE: Evaluated before Phase 0 research and re-evaluated after Phase 1 design.*

### Pre-Phase 0 & Post-Phase 1 Gate Matrix

| Principle / Gate | Applicability to Phase 2 | Pre-Design Status | Post-Design Status | Design Enforcement |
| --- | --- | --- | --- | --- |
| **I. Strict Owner Lock** | Core responsibility of `OwnerDmSender` & `SelfbotClient` DM listener | PASS | PASS | `OwnerDmSender` permanently locks to `OWNER_USER_ID` (rejects any other explicit recipient with `OwnerLockError`); `SelfbotClient` silently ignores all non-owner and self DMs. |
| **II. Strict Single-Guild Lock** | Core responsibility of `SingleGuildGuard` & `SelfbotClient` | PASS | PASS | `SingleGuildGuard` enforces single immutable `TARGET_GUILD_ID` before any remote call; `executeGuardedServerCall()` & `getGuardedServerMetadata()` validate guild ID synchronously before hitting Discord. |
| **III. Strict Stealth & DM-Only Feedback** | Core responsibility of `OwnerDmSender` & `MessageFormatter` | PASS | PASS | Outbound owner notifications deliver plain text via User Account DM with 2,000-char auto-splitting, `.md`/`.txt` attachment fallback, clickable Discord links, and zero fallback to server channels on failure. |
| **IV. Mandatory Dual-Language Rule** | Enforced on Owner DM default cover note & Arabic text preservation | PASS | PASS | `MessageFormatter` preserves RTL Arabic + mixed English/URL text losslessly and uses a concise Arabic default cover note (`DEFAULT_ARABIC_ATTACHMENT_COVER`) on attachment fallback. |
| **V. Plain-Text-Only User Account Safety** | Core responsibility of `PlainTextGuard` | PASS | PASS | `PlainTextGuard` structurally rejects non-empty `embeds`, singular `embed`, `components`, `stickers`, `poll`, and unknown rich fields, strips empty arrays, and runs before every outbound User Account send. |
| **VI. Dual DM Reply Routing & Approval Gating** | Core responsibility of `SelfbotClient` Owner DM Listener | PASS | PASS | Valid Owner DMs route verbatim first to shared `InteractionBus` tagged `source: 'user_dm'`; when idle, exact `"الغ"` / case-insensitive `"cancel"` triggers `onCancelTask` and all other text invokes `onEnqueueTask`. |
| **VII. Fixed Natural Pacing & Sequential Execution** | Core responsibility of `PacingMiddleware` | PASS | PASS | Serialized FIFO execution with hardcoded `1,000–2,000` ms randomized inter-call delay, automatic HTTP `429` `Retry-After` backoff (default 3 retries), and TTL metadata cache; zero bypass flags or speed profiles. |
| **VIII. Token-Efficient Follow-Up Context** | Preserved (no prompt/history dumping in Phase 2) | PASS | PASS | Phase 2 handles transport/formatting only and does not alter Phase 1's compact task pointer or on-demand history design. |
| **IX. Full Atomic Tool Freedom (Zero Hardcoded Workflows)** | Preserved across all Phase 2 primitives | PASS | PASS | All Phase 2 modules expose general-purpose guards, pacing, formatting, and DM bridge primitives with zero hardcoded ticket or domain workflows. |
| **X. Secret Hygiene** | Core responsibility of `SelfbotClient` & `OwnerDmSender` | PASS | PASS | `sanitizeUserToken()` / `sanitizeError()` strip `USER_TOKEN` from all errors and diagnostics; `getReadinessStatus()`, `toJSON()`, and `util.inspect` never expose `USER_TOKEN`. |
| **Approved Technical Stack** | Node 20+, TS strict ESM, `discord.js-selfbot-v13`, `vitest`, `eslint`, `tsc` | PASS | PASS | Strictly uses already-installed approved dependencies (`discord.js-selfbot-v13`); zero unapproved packages added. |
| **13 Permanent Out-of-Scope Exclusions** | Audited across all Phase 2 entities & flows (FR-027) | PASS | PASS | Explicitly audited in [data-model.md](./data-model.md) Section 4; 0 of 13 forbidden capabilities exist (including #4, #5, #6, #7, #8, #11, #12). |
| **4 Mandatory Automated Exit Gates** | `lint`, `typecheck`, `test`, `build` | PASS | PASS | All 4 gates verified in [quickstart.md](./quickstart.md) with 6 targeted unit test suites. |

**Gate Decision**: **PASS** (Zero violations pre-design and post-design; ready for `/speckit-tasks`).

## Project Structure

### Documentation (this feature)

```text
specs/002-user-account-and-pacing/
├── plan.md                                  # This implementation plan
├── research.md                              # Phase 0 technical decisions & trade-offs
├── data-model.md                            # Entities, validation rules, error catalog & state machine
├── quickstart.md                            # Exit gates & runnable validation scenarios
├── contracts/
│   ├── guards-and-pacing.md                 # SingleGuildGuard, PlainTextGuard & PacingMiddleware contracts
│   ├── message-formatter.md                 # MessageFormatter & Discord link builder contracts
│   └── owner-dm-and-runtime.md              # OwnerDmSender & SelfbotClient lifecycle/DM listener contracts
├── checklists/
│   └── requirements.md                      # Spec quality checklist
└── tasks.md                                 # Generated later by /speckit-tasks (NOT created here)
```

### Source Code (repository root)

Strictly aligned with `PLAN.md` Section 7 project layout for Phase 2:

```text
src/
├── index.ts                      # Re-export Phase 2 public modules alongside Phase 1 exports
├── types/
│   ├── phase1.ts                 # Existing Phase 1 shared types & errors (reused)
│   └── phase2.ts                 # Shared Phase 2 constants, DTOs, state types, secret sanitizer & typed errors
├── core/
│   ├── interactionBus.ts         # Existing Phase 1 InteractionBus (consumed with origin: 'user_dm')
│   ├── taskQueue.ts              # Existing Phase 1 TaskQueue
│   └── messageFormatter.ts       # 2,000-char Unicode-safe auto-splitter, .md/.txt attachment fallback & link builders
└── account/
    ├── guildGuard.ts             # Immutable Single-Guild Guard locked to TARGET_GUILD_ID
    ├── plainTextGuard.ts         # Structural Plain-Text-Only Outbound Guard forbidding embeds/components/rich fields
    ├── pacingMiddleware.ts       # Fixed 1,000–2,000 ms serialized pacing, HTTP 429 Retry-After backoff & TTL cache
    ├── ownerDmSender.ts          # Owner-locked plain-text DM delivery with cached DM channel & halt-on-failure
    └── selfbotClient.ts          # discord.js-selfbot-v13 lifecycle wrapper, readiness state & Owner DM listener

tests/
└── unit/
    ├── guildGuard.test.ts        # Single-guild allow/reject, resource checks & zero-remote-call enforcement
    ├── plainTextGuard.test.ts    # Plain-text allowlist, embed/component/rich rejection, empty strip & attachment rules
    ├── pacingMiddleware.test.ts  # First-call vs 1–2s jitter spacing, 429 Retry-After normalization, aborts & TTL cache
    ├── messageFormatter.test.ts  # Split priority, link preservation, emoji safety, >4 chunk attachment fallback & links
    ├── ownerDmSender.test.ts     # Owner lock, DM channel caching, multi-chunk pacing, attachment fallback & partial fail
    └── selfbotClient.test.ts     # State transitions, idempotency, disconnect cache clear, secret redaction & DM routing
```

**Structure Decision**: Single TypeScript ESM project matching `PLAN.md` Section 7 verbatim, introducing `src/types/phase2.ts` to house Phase 2 constants, interfaces, secret sanitization helpers, and typed errors without circular imports across `src/account/` and `src/core/`. All relative imports MUST use explicit `.js` extensions per `tsconfig.json` (`"module": "NodeNext"`).

## Phase 2 Module Dependency Architecture

```mermaid
flowchart TD
    P1Types["src/types/phase1.ts"]
    P1Bus["src/core/interactionBus.ts"]
    P2Types["src/types/phase2.ts"]
    GuildGuard["src/account/guildGuard.ts"]
    PlainTextGuard["src/account/plainTextGuard.ts"]
    Pacing["src/account/pacingMiddleware.ts"]
    Formatter["src/core/messageFormatter.ts"]
    DmSender["src/account/ownerDmSender.ts"]
    Selfbot["src/account/selfbotClient.ts"]

    P2Types --> P1Types
    GuildGuard --> P2Types
    GuildGuard --> P1Types
    PlainTextGuard --> P2Types
    PlainTextGuard --> P1Types
    Pacing --> P2Types
    Formatter --> P2Types
    Formatter --> P1Types
    DmSender --> P2Types
    DmSender --> PlainTextGuard
    DmSender --> Pacing
    DmSender --> Formatter
    Selfbot --> P2Types
    Selfbot --> P1Bus
    Selfbot --> GuildGuard
    Selfbot --> PlainTextGuard
    Selfbot --> Pacing
    Selfbot --> DmSender
```

### Key Cross-Module Integration Invariants
1. **Guarded Server Call Ordering (Phase 3 ready)**: `SelfbotClient.executeGuardedServerCall()` validates `SingleGuildGuard.assertGuildId()` synchronously first (guaranteeing `SingleGuildGuardError` with 0 remote calls on any foreign/invalid guild), then calls `assertReady()` (guaranteeing `UserAccountNotReadyError` when disconnected/connecting/shutting down), and only then schedules the remote operation through `PacingMiddleware.schedule()`.
2. **Owner DM Send Pipeline**: `OwnerDmSender.send()` verifies `recipientUserId` lock (`OwnerLockError`) → formats via `formatOutboundMessage()` → pre-validates every payload via `PlainTextGuard.validate()` (`PlainTextGuardError`) → asserts runtime readiness (`UserAccountNotReadyError`) → resolves/caches `OWNER_USER_ID`'s DM channel through `PacingMiddleware` → sends each chunk sequentially through `PacingMiddleware`. Any failure invalidates the cached DM channel, halts remaining chunks, never falls back to any server channel, and throws a sanitized `OwnerDmDeliveryError`.
3. **Owner DM Inbound Precedence**: `SelfbotClient.handleIncomingMessage()` enforces strict filter order (`non-DM/group-DM` → `self echo` → `non-owner` → `empty/attachment-only`), passes valid owner text verbatim to `InteractionBus.handleOwnerMessage({ senderId, text, source: 'user_dm' })`, and only when `handled === false` routes trimmed exact `"الغ"` / case-insensitive `"cancel"` to `onCancelTask` or trimmed non-empty text to `onEnqueueTask`, catching and sanitizing any callback errors via `onDiagnostic`.
4. **Disconnect & Shutdown Cleanup**: Both unexpected disconnects (`shardDisconnect`/`invalidated`) and explicit `shutdown()` clear the cached DM channel handle and TTL metadata cache and emit zero automated health/disconnect/token-expiry DMs; `shutdown()` additionally detaches all client listeners, aborts all pending pacing/backoff waits with `PacingAbortedError('shutdown')`, and destroys the underlying client idempotently.

## Complexity Tracking

No Constitution Check violations exist. Zero complexity exceptions required.
