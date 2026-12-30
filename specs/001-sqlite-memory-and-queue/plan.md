# Implementation Plan: Persistent Memory, Task Store, Sequential Queue, and Owner Interaction Bridge

**Branch**: `001-sqlite-memory-and-queue` | **Date**: 2026-12-30 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/001-sqlite-memory-and-queue/spec.md`

## Summary

Phase 1 delivers the durable, secret-safe runtime foundation for Glia:
1. Strict fail-fast startup environment validation (`src/config/env.ts`) with Zod schema aggregation, Discord snowflake and positive base-10 integer enforcement, deterministic defaults, and structural redaction of `BOT_TOKEN` and `USER_TOKEN`.
2. Crash-resilient local SQLite persistence (`src/db/sqlite.ts`) using `better-sqlite3` in WAL mode with idempotent `PRAGMA user_version` migrations and automatic parent directory creation, backing three focused repositories: `MemoryRepository` (`src/db/memoryRepository.ts`), `TaskRepository` (`src/db/taskRepository.ts`), and `WatcherRepository` (`src/db/watcherRepository.ts`).
3. A single-worker FIFO `TaskQueue` (`src/core/taskQueue.ts`) synchronized with `TaskRepository` and an owner-locked `InteractionBus` (`src/core/interactionBus.ts`) supporting dual-DM (`bot_dm` / `user_dm`) plain-text replies, exact cancellation keywords (`"الغ"` / `"cancel"`), configurable timeout (default 20 minutes), settlement-awaited cancellation, startup crash reconciliation, and graceful shutdown.

All technical decisions are documented in [research.md](./research.md), schema and state transitions in [data-model.md](./data-model.md), module interfaces in [contracts/](./contracts/), and end-to-end verification scenarios in [quickstart.md](./quickstart.md).

## Technical Context

**Language/Version**: Node.js 20+ (LTS) with TypeScript 5.8 (`strict: true`, `noUncheckedIndexedAccess: true`, native ESM `NodeNext`)

**Primary Dependencies**: `better-sqlite3` (`^13.2.0`), `zod` (`^3.24.4`), `dotenv` (`^16.5.0`)

**Storage**: Local SQLite file via `better-sqlite3` in WAL mode (`PRAGMA journal_mode = WAL`, `synchronous = NORMAL`, `busy_timeout = 5000`, `foreign_keys = ON`) with tables `memories`, `tasks`, and `watchers`

**Testing**: `vitest` (`^3.1.3`), `eslint` (`^9.26.0`), `tsc --noEmit`

**Target Platform**: Linux VPS (Node.js 20+ local single-process service, containerized via Docker / Docker Compose)

**Project Type**: Single Node.js/TypeScript backend service & internal core foundation library (consumed by Phases 2–4)

**Performance Goals**: On-demand memory and task history searches complete in `<50 ms` on datasets of `1,000+` records (SC-006); task cancellation unblocks subsequent queued work within `<100 ms` of cancellation signal (SC-004)

**Constraints**: Single-worker concurrency strictly `<= 1` active task at any time; zero secret exposure (`BOT_TOKEN`, `USER_TOKEN`) in errors/logs/serialization; zero foreign guild IDs stored; bounded task summaries (`<= 1,000` chars) and entity refs (`<= 50` entries, `<= 120` char labels); zero out-of-scope features from the 13 constitutional exclusions

**Scale/Scope**: Single-owner personal Discord assistant operating on a single locked guild (`TARGET_GUILD_ID`); thousands of persistent memories/tasks and dozens of watchers in a single local SQLite file

## Constitution Check

*GATE: Evaluated before Phase 0 research and re-evaluated after Phase 1 design.*

### Pre-Phase 0 & Post-Phase 1 Gate Matrix

| Principle / Gate | Applicability to Phase 1 | Pre-Design Status | Post-Design Status | Design Enforcement |
| --- | --- | --- | --- | --- |
| **I. Strict Owner Lock** | Enforced in `env.ts` (`OWNER_USER_ID` snowflake lock) and `interactionBus.ts` | PASS | PASS | `InteractionBus.handleOwnerMessage()` strictly requires `senderId === ownerUserId`; non-owners return `unauthorized_sender` without mutating state. |
| **II. Strict Single-Guild Lock** | Enforced in `env.ts` (`TARGET_GUILD_ID` snowflake lock) and `taskRepository.ts` | PASS | PASS | Single `TARGET_GUILD_ID` config only; `source_channel_id` validated as snowflake and stored as `NULL` when omitted; `TaskEntityRef` uses Zod `.strict()` forbidding `guildId`. |
| **III. Strict Stealth & DM-Only Feedback** | Enforced structurally by keeping Phase 1 strictly headless with zero public channel output | PASS | PASS | No channel output surfaces exist in Phase 1; `InteractionBus` routes strictly private DM sources (`bot_dm`, `user_dm`). |
| **IV. Mandatory Dual-Language Rule** | Deferred to Phase 3 (`systemPrompt.ts` & MCP tools); Phase 1 preserves Unicode/Arabic text losslessly | PASS | PASS | UTF-8 SQLite storage and verbatim Arabic/English `replyText` and `"الغ"` cancellation matching in `InteractionBus`. |
| **V. Plain-Text-Only User Account Safety** | Enforced structurally by plain-text-only `InteractionBus` payloads | PASS | PASS | `InteractionBus` accepts/returns strictly plain text strings; zero embed/button/component DTOs or states. |
| **VI. Dual DM Reply Routing & Approval Gating** | Core responsibility of `InteractionBus` & `TaskQueue` | PASS | PASS | Both `'bot_dm'` and `'user_dm'` resolve the single shared `InteractionBus` wait for both `'ask_owner'` and `'need-approval'`; supports `"الغ"`/`"cancel"` and verbatim inline edits. |
| **VII. Fixed Natural Pacing & Sequential Execution** | Sequential single-worker `TaskQueue` (pacing middleware is Phase 2) | PASS | PASS | `TaskQueue` enforces max 1 active executor at all times, awaits cancelled executor settlement before starting the next task, and contains zero pacing-speed switchers. |
| **VIII. Token-Efficient Follow-Up Context** | Core responsibility of `TaskRepository` | PASS | PASS | `getLatestTaskPointer()` returns only 1 terminal task's `{ taskId, status, summary, entityRefs }`; `searchHistory()` provides bounded on-demand lookup (default limit `10`). |
| **IX. Full Atomic Tool Freedom (Zero Hardcoded Workflows)** | Core principle for `MemoryRepository` and `WatcherRepository` | PASS | PASS | Generic 4-category memory store and natural-language watcher rules with zero hardcoded ticket/domain workflow columns or logic. |
| **X. Secret Hygiene** | Core responsibility of `env.ts` | PASS | PASS | `BOT_TOKEN` and `USER_TOKEN` loaded solely from env, never echoed in `EnvValidationError`, and redacted in `toJSON()` and `util.inspect`. |
| **Approved Technical Stack** | Runtime, TS ESM strict, `better-sqlite3` WAL, `vitest`, `eslint`, `tsc` | PASS | PASS | Strictly uses existing approved dependencies (`better-sqlite3`, `zod`, `dotenv`); zero unapproved libraries added. |
| **13 Permanent Out-of-Scope Exclusions** | Enforced across config, schema, queue, and bus (FR-035) | PASS | PASS | Audited in [data-model.md](./data-model.md) and [quickstart.md](./quickstart.md); 0 of 13 forbidden capabilities present. |
| **4 Mandatory Automated Exit Gates** | `lint`, `typecheck`, `test`, `build` | PASS | PASS | All 4 gates wired in `package.json` and documented in [quickstart.md](./quickstart.md). |

**Gate Decision**: **PASS** (Zero violations pre-design and post-design; ready for Phase 2 `/speckit-tasks`).

## Project Structure

### Documentation (this feature)

```text
specs/001-sqlite-memory-and-queue/
├── plan.md                                  # This implementation plan
├── research.md                              # Phase 0 technical decisions & trade-offs
├── data-model.md                            # SQLite DDL, DTOs, validation & state machine
├── quickstart.md                            # Exit gates & runnable validation scenarios
├── contracts/
│   ├── env-config.md                        # src/config/env.ts contract
│   ├── repositories.md                      # src/db/* contracts
│   └── queue-and-interaction-bus.md         # src/core/* contracts
├── checklists/
│   └── requirements.md                      # Spec quality checklist
└── tasks.md                                 # Generated later by /speckit-tasks (NOT created here)
```

### Source Code (repository root)

Strictly aligned with `PLAN.md` Section 7 project layout for Phase 1:

```text
src/
├── index.ts                      # Existing app metadata export (preserved; optional Phase 1 barrel exports)
├── types/
│   └── phase1.ts                 # Shared Phase 1 domain types, enums, constants, and typed errors
├── config/
│   └── env.ts                    # Strict startup env validation, defaults & secret redaction
├── db/
│   ├── sqlite.ts                 # better-sqlite3 WAL connection, mkdirSync & idempotent schema migrations
│   ├── memoryRepository.ts       # Persistent memories CRUD, upsert-by-key, search & deterministic listing
│   ├── taskRepository.ts         # Task lifecycle store, transition guard, crash recovery, pointer & search
│   └── watcherRepository.ts      # /watch rules CRUD, active/all deterministic listing & pause/resume
└── core/
    ├── taskQueue.ts              # Single-worker FIFO queue, active tracking, cancellation & graceful shutdown
    └── interactionBus.ts         # Owner-only dual-DM ask_owner / need-approval pause-resume & timeout bridge

tests/
└── unit/
    ├── smoke.test.ts             # Existing Phase 0 baseline smoke test (preserved)
    ├── env.test.ts               # Startup env validation, defaults, whitespace, multi-error & secret hygiene
    ├── db.test.ts                # WAL init, idempotency, Memory/Task/Watcher repositories & perf benchmark
    ├── taskQueue.test.ts         # FIFO concurrency=1, cancellation settlement, error isolation & shutdown
    └── interactionBus.test.ts    # Owner lock, dual-DM routing, keywords vs inline edits, timeouts & cleanup
```

**Structure Decision**: Single TypeScript ESM project matching `PLAN.md` Section 7 verbatim, adding `src/types/phase1.ts` to house shared DTOs, validation schemas/constants, and typed domain errors (`ValidationError`, `TaskNotFoundError`, `InvalidTaskTransitionError`, `InteractionAlreadyPendingError`, `QueueShutdownError`) without creating circular imports between `src/db/` and `src/core/`. All relative imports MUST use explicit `.js` extensions per `tsconfig.json` (`"module": "NodeNext"`).

## Phase 1 Module Dependency Architecture

```mermaid
flowchart TD
    Types["src/types/phase1.ts"]
    Env["src/config/env.ts"]
    Sqlite["src/db/sqlite.ts"]
    MemRepo["src/db/memoryRepository.ts"]
    TaskRepo["src/db/taskRepository.ts"]
    WatchRepo["src/db/watcherRepository.ts"]
    Bus["src/core/interactionBus.ts"]
    Queue["src/core/taskQueue.ts"]

    Env --> Types
    MemRepo --> Types
    TaskRepo --> Types
    WatchRepo --> Types
    Bus --> Types
    Queue --> Types
    Queue --> TaskRepo
    Queue --> Bus
    MemRepo -. uses DB handle .-> Sqlite
    TaskRepo -. uses DB handle .-> Sqlite
    WatchRepo -. uses DB handle .-> Sqlite
```

### Key Cross-Module Integration Invariants
1. **Startup Sequence (for Phase 2–4 entrypoints & tests)**: `loadEnv()` -> `openDatabase(config.sqliteDbPath)` -> instantiate repositories -> `taskRepository.reconcileStaleTasks()` -> instantiate `InteractionBus({ ownerUserId: config.ownerUserId, defaultTimeoutMs: config.interactionTimeoutMs })` -> instantiate `TaskQueue({ taskRepository, interactionBus, executor })`.
2. **Shutdown Sequence**: `await taskQueue.shutdown()` (rejects new enqueues, cancels unstarted queued tasks, cancels active task & pending interaction wait, awaits active executor settlement) -> `sqliteDb.close()`.
3. **Cancellation Precedence**: Once cancellation is requested for the active task (via `cancelActive()`, `cancelTask(activeId)`, `shutdown()`, or owner `"الغ"`/`"cancel"` during `waitForOwner()`), `TaskQueue` aborts `context.signal`, awaits executor settlement, persists `cancelled` in `TaskRepository`, and ignores any late executor return value or thrown error. `TaskRepository` independently enforces terminal state immutability as defense-in-depth.
4. **Timeout vs. Cancellation Semantics**: Interaction timeouts leave `cancellationRequested = false` and set `interactionTimedOut = true`, ensuring `TaskQueue` finalizes the task as `failed` with a clear timeout summary (FR-033), whereas explicit cancellation always finalizes as `cancelled` (FR-025).

## Complexity Tracking

No Constitution Check violations exist. Zero complexity exceptions required.
