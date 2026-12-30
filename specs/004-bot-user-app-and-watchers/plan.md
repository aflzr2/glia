# Implementation Plan: Official User-Install Bot Interface, Passive Watchers, and Full Runtime Lifecycle

**Branch**: `004-bot-user-app-and-watchers` | **Date**: 2026-12-31 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/004-bot-user-app-and-watchers/spec.md`

## Summary

Phase 4 completes Glia's personal User-Install Discord Bot interface, passive `/watch` monitoring engine, and unified application runtime lifecycle on top of Phase 1 (`db/`, `TaskQueue`, `InteractionBus`), Phase 2 (`SelfbotClient`, `SingleGuildGuard`, `PacingMiddleware`, `PlainTextGuard`, `OwnerDmSender`), and Phase 3 (`ServerActions`, `GliaMcpServer`, `CopilotRunner`):

1. **Shared Phase 4 Constants, Contracts, DTOs & Typed Errors** (`src/types/phase4.ts`): Defines the 5 slash command identifiers, `/watch` button custom ID format & limits (`MAX_WATCH_INTERACTIVE_ROWS = 5`), framework-decoupled Bot interaction & transport seams (`BotSlashCommandInteraction`, `BotButtonInteraction`, `BotDirectMessageEvent`, `BotTransportClient`, `RegisterCommandsTransport`), passive watcher trigger/outcome & event-source types (`WatcherTriggerEvent`, `WatcherEventSource`, `WatcherEvaluationOutcome`), operational status snapshot (`OperationalStatusSnapshot`), runtime lifecycle options/handle (`CreateGliaRuntimeOptions`, `StartGliaOptions`, `GliaRuntime`), typed errors (`BotLifecycleError`, `BotCommandRegistrationError`, `GliaRuntimeLifecycleError`), and secret-redacted diagnostic event types.
2. **Global User-Install Slash Command Registration** (`src/bot/registerCommands.ts`): Builds and publishes all 5 global slash commands (`/agent`, `/watch`, `/status`, `/cancel`, `/memory` with `list` and `forget`) via `discord.js` v14 `SlashCommandBuilder`, `REST`, and `Routes.applicationCommands(botClientId)` locked strictly to `ApplicationIntegrationType.UserInstall` (`[1]`) across `Guild`, `BotDM`, and `PrivateChannel` contexts (`[0, 1, 2]`), with an injectable `RegisterCommandsTransport` seam and `BOT_TOKEN` redaction on errors.
3. **Five Ephemeral-Only Owner-Locked Slash Commands & Interactive `/watch` Controls** (`src/bot/commands/{agentCommand,watchCommand,statusCommand,cancelCommand,memoryCommand}.ts`):
   - `/agent`: Validates prompt, captures `sourceChannelId` strictly when `guildId === TARGET_GUILD_ID` (omitting it in foreign guilds, Bot DMs, and PrivateChannels), enqueues with `need-approval` (default `false`), and replies Ephemerally in Arabic.
   - `/watch`: Saves a new active watcher when `rule` is supplied, or renders an Ephemeral Arabic list ordered by ascending numeric ID with 1 interactive row per watcher (`Pause`/`Resume` + `Delete` buttons for up to 5 watchers plus a bounded plain-text summary & total count `<= 2000` chars when >5 exist); handles button clicks strictly under Owner-Only Guard and updates Ephemeral messages in place.
   - `/status`: Ephemeral Arabic snapshot of active task, queue depth, pending `InteractionBus` wait, and User Account readiness.
   - `/cancel`: Ephemeral Arabic cancellation of ONLY the active/waiting task (leaving queued tasks intact).
   - `/memory list` & `/memory forget`: Bounded Ephemeral Arabic inspection (`<= 2000` chars) and positive-integer ID deletion.
4. **Official Bot Client & Dual Bot DM Listener** (`src/bot/botClient.ts`): Wraps `discord.js` v14 `Client` with minimal non-privileged DM intents (`GatewayIntentBits.DirectMessages`, `Partials.Channel`) behind an injectable `BotTransportClient` seam. Enforces Strict Owner Lock (`OWNER_USER_ID`) and structural Ephemeral-only responses (`MessageFlags.Ephemeral`) across all interactions, silently ignores non-owner/self/non-DM/empty Bot DMs, routes owner Bot DMs first into `InteractionBus` (`source: 'bot_dm'`), and when idle handles `"الغ"`/`"cancel"` cancellation or enqueues a new task (`needApproval: false`, `sourceChannelId: null`) with concise plain-text Arabic receipt acknowledgments ONLY.
5. **Passive `/watch` Listener & Deterministic Rule Matcher** (`src/account/watcherListener.ts`): Subscribes passively to target-server `messageCreate` and `channelCreate` events via `WatcherEventSource` (with live `createSelfbotWatcherEventSource(selfbotClient)` adapter using `SelfbotClient.getRawClient()`). Enforces `SingleGuildGuard` (`TARGET_GUILD_ID`) and self-author skipping before evaluating active watchers with pure deterministic case-insensitive/Arabic-normalized text matching (full phrase substring OR all significant non-stopword tokens across text-only metadata—zero AI rule engine, zero attachment vision). Consolidates multi-watcher matches on a single event into ONE plain-text Arabic alert with clickable Discord links delivered strictly via `OwnerDmSender` (zero embeds, zero buttons, zero reply-to-act bindings).
6. **Unified Application Runtime Bootstrap & Graceful Shutdown** (`src/index.ts`): Exports `createGliaRuntime()`, `startGlia()`, and `isDirectExecution()` alongside Phase 1–4 re-exports (`GLIA_VERSION = '0.5.0'`). Executes deterministic 6-step startup (config -> SQLite & stale-task reconciliation -> core/MCP/runner/queue wiring with dual idle DM parity & fallback Owner DM on unnotified completed/failed/timed-out tasks -> `SelfbotClient` start + `WatcherListener` attach -> global command registration -> `BotClient` start), rolls back on any startup error with secret-redacted errors, and handles `SIGINT`/`SIGTERM` and programmatic `shutdown()` idempotently in strict reverse teardown order.

All technical decisions are documented in [research.md](./research.md), entities and state transitions in [data-model.md](./data-model.md), module interfaces in [contracts/](./contracts/), and runnable verification scenarios in [quickstart.md](./quickstart.md).

## Technical Context

**Language/Version**: Node.js 20+ (LTS) with TypeScript 5.8 (`strict: true`, `noUncheckedIndexedAccess: true`, native ESM `NodeNext`)

**Primary Dependencies**: `discord.js` (`14.29.0`, `^14.19.3` in `package.json`), Phase 1–3 internal modules (`src/config/`, `src/db/`, `src/core/`, `src/account/`, `src/mcp/`, `src/agent/`), Node.js built-ins (`node:path`, `node:url`, `node:fs`)

**Storage**: Zero new SQLite tables or schema migrations; reuses Phase 1's SQLite database (`memories`, `tasks`, `watchers`) via `openDatabase`, `MemoryRepository`, `TaskRepository`, and `WatcherRepository`

**Testing**: `vitest` (`^3.1.3`), `eslint` (`^9.26.0`), `tsc --noEmit`

**Target Platform**: Linux VPS / Docker container running Node.js 20+ single-process Glia runtime

**Project Type**: Single Node.js/TypeScript backend application (Official Discord User-Install Bot + Passive User Account Watcher + Unified Lifecycle Entrypoint)

**Performance Goals**: Sub-10 ms deterministic in-memory `/watch` rule evaluation with zero LLM calls per guild event; single consolidated alert per multi-watcher event to minimize paced DM bursts; zero redundant gateway intents on Bot client (`DirectMessages` + `Partials.Channel` only)

**Constraints**: Strict User-Install App Only (`ApplicationIntegrationType.UserInstall`); 100% Owner-Only (`OWNER_USER_ID=610106151060635649`); 100% Ephemeral-only Bot slash/button replies (`MessageFlags.Ephemeral`); Discord 5-ActionRow & 2,000-character message bounds; Single-Guild Lock (`TARGET_GUILD_ID=1424000843795136645`) on `/agent` `sourceChannelId` and `WatcherListener`; Plain-Text-Only User Account alerts & Owner DMs (zero embeds/buttons); deterministic 6-step startup with fail-fast rollback and idempotent reverse-order shutdown; zero `BOT_TOKEN` or `USER_TOKEN` leakage; zero of the 13 constitutional Permanent Out-of-Scope features

**Scale/Scope**: Single-owner personal assistant (`610106151060635649`), single locked target guild (`1424000843795136645`), 5 global User-Install slash commands, 1 sequential active task at a time, 10 source files + 3 comprehensive unit test suites

## Constitution Check

*GATE: Evaluated before Phase 0 research and re-evaluated after Phase 1 design.*

### Pre-Phase 0 & Post-Phase 1 Gate Matrix

| Principle / Gate | Applicability to Phase 4 | Pre-Design Status | Post-Design Status | Design Enforcement |
| --- | --- | --- | --- | --- |
| **I. Strict Owner Lock** | All 5 slash commands, `/watch` buttons, Bot DM listener, runtime User Account DM wiring | PASS | PASS | `BotClient` rejects every non-owner slash/button interaction strictly with `replyEphemeral` (and handlers enforce owner check in defense-in-depth); non-owner & self-authored Bot DMs are silently ignored (`ignored_unauthorized`, `ignored_self`). |
| **II. Strict Single-Guild Lock** | `/agent` `sourceChannelId` capture & `WatcherListener` | PASS | PASS | `/agent` checks `guildGuard.isTargetGuild(interaction.guildId)` and sets `sourceChannelId = null` everywhere outside `TARGET_GUILD_ID`; `WatcherListener` checks `guildGuard.isTargetGuild(event.guildId)` first on every `messageCreate` / `channelCreate` event before touching watchers. |
| **III. Strict Stealth & DM-Only Feedback** | Command registration, Bot replies, Bot DM, watcher alerts, fallback Owner DM | PASS | PASS | Commands register strictly with `ApplicationIntegrationType.UserInstall` (`[1]`); `BotSlashCommandInteraction` / `BotButtonInteraction` structurally force `MessageFlags.Ephemeral`; Bot DMs emit only concise Arabic receipts; all summaries, fallback notices, and watch alerts go strictly to `OWNER_USER_ID` via User Account `OwnerDmSender`. |
| **IV. Mandatory Dual-Language Rule** | All Bot Ephemeral replies, Bot DM acks, watch alerts, fallback Owner DMs | PASS | PASS | 100% of owner-facing Bot replies, `/watch` list controls, Bot DM acks, watch alerts, and runtime fallback DMs are written in clear, concise Arabic; server-side English enforcement stays active inside Phase 3 `CopilotRunner`. |
| **V. Plain-Text-Only User Account Safety** | Watcher alerts, idle User Account DM acks, fallback Owner DMs, `/watch` Bot UI | PASS | PASS | Every User Account outbound DM routes through `OwnerDmSender` -> `PlainTextGuard` (zero embeds, zero buttons); interactive buttons exist EXCLUSIVELY on the official Bot's Ephemeral `/watch` list (`Pause`/`Resume` and `Delete` only). |
| **VI. Dual DM Reply Routing & Approval Gating** | `BotClient` DM listener & `src/index.ts` User Account DM callbacks | PASS | PASS | Owner plain-text DMs on both `bot_dm` and `user_dm` route first to shared `InteractionBus` (resolving `ask_owner` / `need-approval` or cancelling on `"الغ"`/`"cancel"`) and share identical idle routing (`"الغ"`/`"cancel"` cancels active/waiting task; other text enqueues with `needApproval: false`, `sourceChannelId: null`). |
| **VII. Fixed Natural Pacing & Sequential Execution** | `WatcherListener` alerts, `/agent` & DM enqueueing, runtime queue wiring | PASS | PASS | Watch alerts consolidate multi-watcher matches into 1 DM and pass through Phase 2 fixed 1,000–2,000 ms `PacingMiddleware`; all tasks flow through single-worker FIFO `TaskQueue` (zero pacing bypasses). |
| **VIII. Token-Efficient Follow-Up Context** | Runtime wiring between `TaskQueue`, `TaskRepository`, `CopilotRunner` | PASS | PASS | Runtime reuses Phase 3 `CopilotRunner` (compact latest-task pointer + on-demand context tools) and passes `sourceChannelId` only when captured inside `TARGET_GUILD_ID`. |
| **IX. Full Atomic Tool Freedom (Zero Hardcoded Workflows)** | Runtime wiring & Bot commands | PASS | PASS | `/agent` and DMs forward natural-language prompts directly into `TaskQueue` -> `CopilotRunner` -> `GliaMcpServer` atomic tools with zero hardcoded domain workflows. |
| **X. Secret Hygiene** | `registerCommands.ts`, `botClient.ts`, `watcherListener.ts`, `src/index.ts` | PASS | PASS | `BOT_TOKEN` & `USER_TOKEN` loaded strictly via `loadEnv()`; `BotClient.toJSON()` / `inspect` redact token; every registration, Bot, watcher, startup/rollback, fallback-DM, and CLI error is scrubbed via `redactSecrets` / `sanitizeErrorWithSecrets`. |
| **Approved Technical Stack** | `discord.js` v14, Node 20+, TS strict ESM, `vitest` | PASS | PASS | Uses strictly locked approved packages already present in `package.json`; zero new dependencies added. |
| **13 Permanent Out-of-Scope Exclusions** | Audited across all Phase 4 modules (FR-018) | PASS | PASS | Explicitly audited in [data-model.md](./data-model.md#4-constitutional-permanent-out-of-scope-audit-fr-018); 0 of 13 forbidden capabilities exist (specifically #6, #7, #8, #10, #11, #12, #13). |
| **4 Mandatory Automated Exit Gates** | `lint`, `typecheck`, `test`, `build` | PASS | PASS | All 4 gates + 3 Phase 4 unit test suites specified in [quickstart.md](./quickstart.md). |

**Gate Decision**: **PASS** (Zero violations pre-design and post-design; ready for `/speckit-tasks`).

## Project Structure

### Documentation (this feature)

```text
specs/004-bot-user-app-and-watchers/
├── plan.md                                 # This implementation plan
├── research.md                             # Phase 0 technical decisions & trade-offs
├── data-model.md                           # Entities, state transitions, error catalog & OOS audit
├── quickstart.md                           # Exit gates & runnable validation scenarios
├── contracts/
│   ├── bot-commands-and-client.md          # Global User-Install registration, 5 commands, /watch buttons & BotClient
│   ├── watcher-listener.md                 # Passive WatcherListener, deterministic matcher & plain-text Arabic alerts
│   └── runtime-lifecycle.md                # Unified GliaRuntime bootstrap, fallback DM, dual DM parity & shutdown
├── checklists/
│   └── requirements.md                     # Spec quality checklist
└── tasks.md                                # Generated later by /speckit-tasks (NOT created here)
```

### Source Code (repository root)

Strictly aligned with `PLAN.md` Section 7 project layout for Phase 4:

```text
src/
├── index.ts                                # Application runtime wiring (createGliaRuntime / startGlia / CLI detection) + Phase 1–4 exports
├── types/
│   ├── phase1.ts                           # Existing Phase 1 shared types & errors (reused)
│   ├── phase2.ts                           # Existing Phase 2 shared types & errors (reused)
│   ├── phase3.ts                           # Existing Phase 3 shared types & secret redaction helpers (reused)
│   └── phase4.ts                           # Shared Phase 4 constants, Bot/watcher/runtime DTOs, seams, diagnostics & typed errors
├── bot/
│   ├── registerCommands.ts                 # Global User-Install slash command definitions & REST registration
│   ├── botClient.ts                        # discord.js v14 User-Install Bot client, Owner/Ephemeral guards & Bot DM listener
│   └── commands/
│       ├── agentCommand.ts                 # /agent prompt need-approval (TARGET_GUILD_ID context capture, Ephemeral Arabic)
│       ├── watchCommand.ts                 # /watch rule + Ephemeral ascending-ID list & Pause/Resume/Delete button handlers
│       ├── statusCommand.ts                # /status Ephemeral Arabic live operational snapshot
│       ├── cancelCommand.ts                # /cancel Ephemeral Arabic active/waiting task cancellation
│       └── memoryCommand.ts                # /memory list | forget Ephemeral Arabic inspection & deletion
└── account/
    ├── selfbotClient.ts                    # Existing Phase 2 SelfbotClient (reused unchanged; exposes getRawClient())
    ├── guildGuard.ts                       # Existing Phase 2 SingleGuildGuard (reused)
    ├── ownerDmSender.ts                    # Existing Phase 2 OwnerDmSender (reused)
    └── watcherListener.ts                  # Passive TARGET_GUILD_ID messageCreate/channelCreate watcher & deterministic matcher

tests/
└── unit/
    ├── botCommands.test.ts                 # Command registration schema, all 5 commands, Owner/Ephemeral guards, /watch buttons & bounds
    ├── botClient.test.ts                   # BotClient DM routing/lifecycle + createGliaRuntime()/startGlia() startup, rollback, fallback DM & shutdown
    └── watcherListener.test.ts             # Single-Guild Guard, self-author skip, deterministic matcher, multi-watcher consolidation & alert safety
```

**Structure Decision**: Single TypeScript ESM project directly extending the existing `src/` and `tests/unit/` layout established in Phases 1–3 and locked in `PLAN.md` Section 7. Phase 2's `SelfbotClient` is reused without breaking changes via its existing `getRawClient()` method and constructor callbacks (`onCancelTask`, `onEnqueueTask`).

## Complexity Tracking

No Constitution Check violations exist. All non-trivial Phase 4 design choices (typed transport/interaction seams mirroring Phases 2–3, deterministic Arabic/English text normalization for `/watch`, and strict 6-step startup with reverse-order rollback) directly enforce Constitutional Principles I–X and avoid adding external dependencies or violating any of the 13 Permanent Out-of-Scope exclusions.
