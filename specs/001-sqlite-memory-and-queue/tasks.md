# Tasks: Persistent Memory, Task Store, Sequential Queue, and Owner Interaction Bridge

**Input**: Design documents from `/specs/001-sqlite-memory-and-queue/`

**Prerequisites**: [plan.md](./plan.md) (required), [spec.md](./spec.md) (required for user stories), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/](./contracts/), [quickstart.md](./quickstart.md)

**Tests**: Unit tests ARE explicitly requested across all Phase 1 components (`tests/unit/env.test.ts`, `tests/unit/db.test.ts`, `tests/unit/interactionBus.test.ts`, `tests/unit/taskQueue.test.ts`) to satisfy constitutional Structural Guard Verification and the 4 mandatory exit gates.

**Organization**: Tasks are grouped by user story in priority order (P1 → P2 → P3) and topologically ordered within P1 (`US1`, `US3`, `US2`) so every story is independently testable and `InteractionBus` precedes `TaskQueue`.

## Format: `- [ ] [TaskID] [P?] [Story?] [ROUTING] Description with file path`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: User story traceability (`[US1]`–`[US6]`; omitted on Setup, Foundational, and Polish phases)
- **[ROUTING]**: Mandatory agent assignment tag on every task:
  - **`[WORKER]`** (github copilot): TypeScript types/DTOs (`src/types/phase1.ts`), env config validation (`src/config/env.ts`), SQLite schema/migrations & repositories (`src/db/sqlite.ts`, `src/db/memoryRepository.ts`, `src/db/taskRepository.ts`, `src/db/watcherRepository.ts`), and unit tests for env & db (`tests/unit/env.test.ts`, `tests/unit/db.test.ts`).
  - **`[ORCHESTRATOR]`** (neon medium): `InteractionBus` pause/resume flow (`src/core/interactionBus.ts`), `TaskQueue` single-worker FIFO + cancellation (`src/core/taskQueue.ts`), unit tests for `TaskQueue` and `InteractionBus` (`tests/unit/taskQueue.test.ts`, `tests/unit/interactionBus.test.ts`), integration wiring/exports (`src/index.ts`), and exit gates.
- **ESM Convention**: All relative TypeScript imports in `src/` and `tests/` MUST use explicit `.js` extensions per `tsconfig.json` (`"module": "NodeNext"`).

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Ensure Phase 1 directory layout and baseline build/test toolchain are ready before foundational code begins.

- [ ] T001 [WORKER] Create Phase 1 source directories (`src/types/`, `src/config/`, `src/db/`, `src/core/`) and verify baseline `package.json`, `tsconfig.json`, and `tests/unit/smoke.test.ts` match the project structure in `specs/001-sqlite-memory-and-queue/plan.md`

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Core shared domain contracts, SQLite WAL connection & idempotent schema initialization, and core `TaskRepository` lifecycle persistence that MUST complete before user story implementation begins in parallel.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

- [ ] T002 [P] [WORKER] Implement shared Phase 1 types, constants (`DISCORD_SNOWFLAKE_REGEX`, `ENV_DEFAULTS`), Zod validation schemas, and typed domain errors (`EnvValidationError`, `ValidationError`, `TaskNotFoundError`, `InvalidTaskTransitionError`, `InteractionAlreadyPendingError`, `QueueShutdownError`) in `src/types/phase1.ts`, defining canonical models per `specs/001-sqlite-memory-and-queue/data-model.md` for `GliaConfig.botToken`, `GliaConfig.botClientId`, `GliaConfig.userToken`, `GliaConfig.ownerUserId`, `GliaConfig.targetGuildId`, `GliaConfig.sqliteDbPath`, `GliaConfig.interactionTimeoutMs`, `GliaConfig.copilotCliPath`, `GliaConfig.copilotCliTimeoutMs`, `MemoryRecord.id`, `MemoryRecord.key`, `MemoryRecord.category`, `MemoryRecord.content`, `MemoryRecord.createdAt`, `MemoryRecord.updatedAt`, `TaskRecord.id`, `TaskRecord.prompt`, `TaskRecord.needApproval`, `TaskRecord.sourceChannelId`, `TaskRecord.status`, `TaskRecord.summary`, `TaskRecord.entityRefs`, `TaskRecord.createdAt`, `TaskRecord.completedAt`, `TaskEntityRef.type`, `TaskEntityRef.id`, `TaskEntityRef.label`, `TaskEntityRef.channelId`, `CompactTaskPointer.taskId`, `CompactTaskPointer.status`, `CompactTaskPointer.summary`, `CompactTaskPointer.entityRefs`, `WatcherRecord.id`, `WatcherRecord.ruleText`, `WatcherRecord.isActive`, `WatcherRecord.createdAt`, `WatcherRecord.updatedAt`, `QueueSnapshot.activeTask`, `QueueSnapshot.queuedCount`, `QueueSnapshot.queuedTasks`, `QueueSnapshot.isShuttingDown`, `PendingInteractionSnapshot.taskId`, `PendingInteractionSnapshot.mode`, `PendingInteractionSnapshot.prompt`, `PendingInteractionSnapshot.createdAt`, `PendingInteractionSnapshot.expiresAt`, `InteractionOutcome.status`, `InteractionOutcome.replyText`, `InteractionOutcome.source`, `InteractionOutcome.reason`, `InteractionOutcome.timeoutMs`, and `InteractionOutcome.resolvedAt`
- [ ] T003 [P] [WORKER] Implement `openDatabase()` and `SqliteDatabase` in `src/db/sqlite.ts` per `specs/001-sqlite-memory-and-queue/contracts/repositories.md` Section 1 and `specs/001-sqlite-memory-and-queue/data-model.md` Section 1 (recursive parent directory creation for non-memory paths, WAL/`synchronous=NORMAL`/`busy_timeout=5000`/`foreign_keys=ON` PRAGMAs, transactional idempotent `PRAGMA user_version = 1` migrations for `memories`, `tasks`, `watchers` tables and all 5 composite indexes, and idempotent `close()`)
- [ ] T004 [WORKER] Implement core `TaskRepository` lifecycle methods (`create()`, `getById()`, `transitionStatus()`, `reconcileStaleTasks()`, injectable `now` clock, and safe `entity_refs_json` read degradation) in `src/db/taskRepository.ts` per `specs/001-sqlite-memory-and-queue/contracts/repositories.md` Section 3 and `specs/001-sqlite-memory-and-queue/data-model.md` (`TaskRecord.id`, `TaskRecord.prompt`, `TaskRecord.needApproval`, `TaskRecord.sourceChannelId`, `TaskRecord.status`, `TaskRecord.summary`, `TaskRecord.entityRefs`, `TaskRecord.createdAt`, `TaskRecord.completedAt`, `TaskEntityRef.type`, `TaskEntityRef.id`, `TaskEntityRef.label`, `TaskEntityRef.channelId`, and Section 3 transition matrix; depends on T002, T003)
- [ ] T005 [P] [WORKER] Create initial SQLite connection and migration unit tests in `tests/unit/db.test.ts` covering nested parent directory auto-creation, WAL PRAGMAs, idempotent repeated `openDatabase()` preserving data without duplication, and idempotent `close()` per `specs/001-sqlite-memory-and-queue/quickstart.md` Scenario B (depends on T003)

**Checkpoint**: Foundation ready — user story implementation can now proceed in parallel across `[WORKER]` and `[ORCHESTRATOR]`.

---

## Phase 3: User Story 1 - Fail-Fast Secret-Safe Startup Configuration (Priority: P1) 🎯 MVP

**Goal**: Validate all startup environment configuration in a single fail-fast pass with deterministic defaults and structural redaction of `BOT_TOKEN` and `USER_TOKEN`.

**Independent Test**: Run `npx vitest run tests/unit/env.test.ts` and verify valid defaults, whitespace trimming, aggregated multi-error reporting, snowflake/timeout validation, and zero secret exposure in errors, `JSON.stringify`, and `util.inspect`.

### Tests for User Story 1 ⚠️

> **NOTE: Write these tests FIRST, ensure they FAIL before implementation**

- [ ] T006 [P] [US1] [WORKER] Write unit tests for startup config validation, defaults, whitespace handling, snowflake and positive base-10 integer timeout checks, multi-error aggregation, `loadEnv()` dotenv loading, and secret redaction across `EnvValidationError`, `JSON.stringify(config)`, `util.inspect(config)`, and `redactSecretConfig(config)` in `tests/unit/env.test.ts` per `specs/001-sqlite-memory-and-queue/contracts/env-config.md` and `specs/001-sqlite-memory-and-queue/quickstart.md` Scenario A

### Implementation for User Story 1

- [ ] T007 [US1] [WORKER] Implement `parseEnv()`, `loadEnv()`, and `redactSecretConfig()` in `src/config/env.ts` per `specs/001-sqlite-memory-and-queue/contracts/env-config.md` and `specs/001-sqlite-memory-and-queue/data-model.md` (`GliaConfig.botToken`, `GliaConfig.botClientId`, `GliaConfig.userToken`, `GliaConfig.ownerUserId`, `GliaConfig.targetGuildId`, `GliaConfig.sqliteDbPath`, `GliaConfig.interactionTimeoutMs`, `GliaConfig.copilotCliPath`, `GliaConfig.copilotCliTimeoutMs`), returning a frozen `GliaConfig` with custom `toJSON()` and `Symbol.for('nodejs.util.inspect.custom')` secret redaction (depends on T006)

**Checkpoint**: User Story 1 is independently functional and passes `tests/unit/env.test.ts`.

---

## Phase 4: User Story 3 - Owner-Only Interactive Pause, Resume & Approval Bridge (Priority: P1)

**Goal**: Deliver an owner-locked, dual-DM (`bot_dm` / `user_dm`) interactive pause/resume bridge supporting `ask_owner` and `need-approval`, exact `"الغ"` / `"cancel"` keywords, verbatim inline modification replies, configurable timeout expiration, and leak-free external cancellation.

> **Ordering Note**: Ordered ahead of User Story 2 within Priority P1 because `TaskQueue` (`US2`) depends directly on `InteractionBus` (`US3`), while `InteractionBus` depends only on Phase 2 Foundational types.

**Independent Test**: Run `npx vitest run tests/unit/interactionBus.test.ts` and verify non-owner rejection, dual-DM resolution, exact vs. substring keyword matching, concurrent wait rejection, external cancellation, and fake-timer timeout cleanup.

### Tests for User Story 3 ⚠️

> **NOTE: Write these tests FIRST, ensure they FAIL before implementation**

- [ ] T008 [P] [US3] [ORCHESTRATOR] Write unit tests for `InteractionBus` in `tests/unit/interactionBus.test.ts` covering `'ask_owner'` and `'need-approval'` waits, dual-DM routing (`bot_dm` and `user_dm`), strict `OWNER_USER_ID` lock (`unauthorized_sender`), whitespace-only replies (`empty_message`), idle state (`no_pending_interaction`), exact trimmed `"الغ"` / case-insensitive `"cancel"` vs. multi-word inline modification replies, concurrent wait guard (`InteractionAlreadyPendingError`), external/shutdown `cancelPending()`, and fake-timer `INTERACTION_TIMEOUT_MS` expiration and `AbortSignal`/timer cleanup per `specs/001-sqlite-memory-and-queue/contracts/queue-and-interaction-bus.md` Section 1 and `specs/001-sqlite-memory-and-queue/quickstart.md` Scenario D

### Implementation for User Story 3

- [ ] T009 [US3] [ORCHESTRATOR] Implement `InteractionBus` (`hasPending()`, `getPending()`, `waitForOwnerReply()`, `handleOwnerMessage()`, `cancelPending()`, and centralized idempotent settlement clearing timers and `AbortSignal` listeners) in `src/core/interactionBus.ts` per `specs/001-sqlite-memory-and-queue/contracts/queue-and-interaction-bus.md` Section 1 and `specs/001-sqlite-memory-and-queue/data-model.md` (`PendingInteractionSnapshot.taskId`, `PendingInteractionSnapshot.mode`, `PendingInteractionSnapshot.prompt`, `PendingInteractionSnapshot.createdAt`, `PendingInteractionSnapshot.expiresAt`, `InteractionOutcome.status`, `InteractionOutcome.replyText`, `InteractionOutcome.source`, `InteractionOutcome.reason`, `InteractionOutcome.timeoutMs`, `InteractionOutcome.resolvedAt`) (depends on T008)

**Checkpoint**: User Story 3 is independently functional and passes `tests/unit/interactionBus.test.ts`.

---

## Phase 5: User Story 2 - Sequential Single-Worker Task Execution & Cancellation (Priority: P1)

**Goal**: Execute submitted tasks strictly one at a time in FIFO order synchronized with `TaskRepository` and `InteractionBus`, expose read-only queue inspection snapshots, await cancelled executor settlement before advancing, isolate failures, and support graceful shutdown.

**Independent Test**: Run `npx vitest run tests/unit/taskQueue.test.ts` and verify FIFO single-worker concurrency (`maxConcurrent === 1`), queue snapshots, queued/active/waiting cancellation (`<100 ms` unblock and late-settlement immunity), interaction timeout finalization as `failed`, error isolation, and graceful shutdown.

### Tests for User Story 2 ⚠️

> **NOTE: Write these tests FIRST, ensure they FAIL before implementation**

- [ ] T010 [P] [US2] [ORCHESTRATOR] Write unit tests for `TaskQueue` in `tests/unit/taskQueue.test.ts` covering single-worker FIFO ordering (`maxConcurrent === 1`), `getSnapshot()` inspection, multi-cycle `running <-> waiting_owner` via `context.waitForOwner()`, cancelling a queued task by ID without interrupting the active task, cancelling an active or waiting task awaiting executor settlement before starting the next task (`<100 ms` unblock) with immunity to late executor returns or errors, owner keyword cancellation (`cancelled`) vs. interaction timeout finalization (`failed` with timeout summary), executor error isolation, non-existent/already-terminal cancel no-ops, `whenIdle()`, and graceful `shutdown()` (`QueueShutdownError`) per `specs/001-sqlite-memory-and-queue/contracts/queue-and-interaction-bus.md` Section 2 and `specs/001-sqlite-memory-and-queue/quickstart.md` Scenario C (depends on T004, T009)

### Implementation for User Story 2

- [ ] T011 [US2] [ORCHESTRATOR] Implement single-worker FIFO `TaskQueue` (`enqueue()`, `getSnapshot()`, `cancelActive()`, `cancelTask()`, `whenIdle()`, `shutdown()`, and `TaskExecutionContext.waitForOwner()` lifecycle synchronization with `TaskRepository` and `InteractionBus`) in `src/core/taskQueue.ts` per `specs/001-sqlite-memory-and-queue/contracts/queue-and-interaction-bus.md` Section 2 and `specs/001-sqlite-memory-and-queue/data-model.md` (`QueueSnapshot.activeTask`, `QueueSnapshot.queuedCount`, `QueueSnapshot.queuedTasks`, `QueueSnapshot.isShuttingDown`, `TaskRecord.status`, `TaskRecord.summary`, `TaskRecord.entityRefs`, and Section 3 transition matrix) (depends on T010)

**Checkpoint**: All Priority P1 user stories (US1, US3, US2) are independently functional and verified.

---

## Phase 6: User Story 4 - Persistent Memory Store for Learned Context & Playbooks (Priority: P2)

**Goal**: Persist learned server entity IDs, playbooks, owner preferences, and facts across restarts with upsert-by-key, escaped case-insensitive keyword search, deterministic listing, and safe deletion.

**Independent Test**: Run `npx vitest run tests/unit/db.test.ts` (MemoryRepository suite) and verify CRUD, upsert-by-key preservation of `id`/`createdAt`, wildcard-escaped search, category filtering, deterministic `updated_at DESC, id DESC` ordering, and reopen durability.

### Tests for User Story 4 ⚠️

> **NOTE: Write these tests FIRST, ensure they FAIL before implementation**

- [ ] T012 [US4] [WORKER] Add `MemoryRepository` unit tests to `tests/unit/db.test.ts` covering all 4 memory categories, upsert-by-key preserving `id`/`createdAt` while refreshing `updatedAt`, invalid input `ValidationError` cases, case-insensitive search with escaped `%`/`_`/`\` wildcards and optional category filter, deterministic `updated_at DESC, id DESC` tie-breaking, `deleteById()`/`deleteByKey()` returning `false` when missing, and persistence across DB reopen per `specs/001-sqlite-memory-and-queue/contracts/repositories.md` Section 2 and `specs/001-sqlite-memory-and-queue/quickstart.md` Scenario B (depends on T005)

### Implementation for User Story 4

- [ ] T013 [US4] [WORKER] Implement `MemoryRepository` (`save()`, `getById()`, `getByKey()`, `list()`, `search()` with escaped `LIKE` wildcards, `deleteById()`, `deleteByKey()`) in `src/db/memoryRepository.ts` per `specs/001-sqlite-memory-and-queue/contracts/repositories.md` Section 2 and `specs/001-sqlite-memory-and-queue/data-model.md` (`MemoryRecord.id`, `MemoryRecord.key`, `MemoryRecord.category`, `MemoryRecord.content`, `MemoryRecord.createdAt`, `MemoryRecord.updatedAt`) (depends on T012)

**Checkpoint**: User Story 4 is independently functional and passes its `tests/unit/db.test.ts` suite.

---

## Phase 7: User Story 5 - Task History Persistence & Token-Efficient Recent Context Lookup (Priority: P2)

**Goal**: Complete `TaskRepository` with token-efficient compact latest-task pointer retrieval and bounded on-demand task history search, and verify full task lifecycle validation, crash reconciliation, and `<50 ms` search performance on `1,000+` rows.

**Independent Test**: Run `npx vitest run tests/unit/db.test.ts` (TaskRepository & Performance suites) and verify transition enforcement, `sourceChannelId` validation, `entityRefs`/`summary` bounds, corrupt JSON degradation, terminal-only `getLatestTaskPointer()`, and `<50 ms` history/memory search on `1,000+` records.

### Tests for User Story 5 ⚠️

> **NOTE: Write these tests FIRST, ensure they FAIL before implementation**

- [ ] T014 [US5] [WORKER] Add `TaskRepository` unit and `<50 ms` performance benchmark tests (`1,000+` memory and task records) to `tests/unit/db.test.ts` covering task creation, `sourceChannelId` snowflake validation & omitted `NULL` handling, full transition matrix (including multi-cycle `running <-> waiting_owner`, runtime `queued -> failed` rejection, terminal immutability, and `reconcileStaleTasks()`), `summary`/`entityRefs` bounds and strict foreign `guildId` rejection, corrupted `entity_refs_json` safe read degradation to `[]`, `getLatestTaskPointer()` terminal-only & `excludeTaskId` semantics, and `searchHistory()` escaped `LIKE` bounded ordering per `specs/001-sqlite-memory-and-queue/contracts/repositories.md` Section 3, `specs/001-sqlite-memory-and-queue/quickstart.md` Scenario B, and SC-006 (depends on T004, T012, T013)

### Implementation for User Story 5

- [ ] T015 [US5] [WORKER] Implement `getLatestTaskPointer()` and `searchHistory()` in `src/db/taskRepository.ts` per `specs/001-sqlite-memory-and-queue/contracts/repositories.md` Section 3 and `specs/001-sqlite-memory-and-queue/data-model.md` (`CompactTaskPointer.taskId`, `CompactTaskPointer.status`, `CompactTaskPointer.summary`, `CompactTaskPointer.entityRefs`, `TaskRecord.prompt`, `TaskRecord.summary`, `TaskRecord.entityRefs`, `TaskRecord.createdAt`, `TaskRecord.completedAt`) enforcing terminal-only `completed_at DESC, id DESC LIMIT 1` with optional `excludeTaskId` and bounded escaped-`LIKE` search ordered `created_at DESC, id DESC` (default limit `10`) (depends on T014)

**Checkpoint**: User Story 5 is independently functional and passes all TaskRepository and SC-006 performance tests in `tests/unit/db.test.ts`.

---

## Phase 8: User Story 6 - Persistent Watcher Rule Management (Priority: P3)

**Goal**: Persist natural-language passive monitoring rules across restarts with active/all listing in stable `id ASC` order, pause/resume toggling, and clean deletion.

**Independent Test**: Run `npx vitest run tests/unit/db.test.ts` (WatcherRepository suite) and verify creation, blank input validation, stable `id ASC` order across pause/resume toggles, active vs. all listing, deletion, and reopen durability.

### Tests for User Story 6 ⚠️

> **NOTE: Write these tests FIRST, ensure they FAIL before implementation**

- [ ] T016 [US6] [WORKER] Add `WatcherRepository` unit tests to `tests/unit/db.test.ts` covering active-by-default creation, blank `ruleText` `ValidationError`, `getById()`, `listActive()` vs. `listAll()` preserving stable `id ASC` order across pause/resume toggles, `toggleActive()`/`setActive()` updating `updatedAt` and returning `null` when absent, `deleteById()` returning `true`/`false`, and persistence across DB reopen per `specs/001-sqlite-memory-and-queue/contracts/repositories.md` Section 4 and `specs/001-sqlite-memory-and-queue/quickstart.md` Scenario B (depends on T015)

### Implementation for User Story 6

- [ ] T017 [US6] [WORKER] Implement `WatcherRepository` (`create()`, `getById()`, `listActive()`, `listAll()`, `toggleActive()`, `setActive()`, `deleteById()`) in `src/db/watcherRepository.ts` per `specs/001-sqlite-memory-and-queue/contracts/repositories.md` Section 4 and `specs/001-sqlite-memory-and-queue/data-model.md` (`WatcherRecord.id`, `WatcherRecord.ruleText`, `WatcherRecord.isActive`, `WatcherRecord.createdAt`, `WatcherRecord.updatedAt`) (depends on T016)

**Checkpoint**: All 6 user stories (US1–US6) are complete and independently verified.

---

## Phase 9: Polish & Cross-Cutting Concerns

**Purpose**: Phase 1 barrel exports/integration wiring, end-to-end startup-to-shutdown lifecycle verification, constitutional FR-035 audit, and the 4 mandatory automated exit gates.

- [ ] T018 [ORCHESTRATOR] Wire Phase 1 barrel exports in `src/index.ts` (re-exporting `src/types/phase1.js`, `src/config/env.js`, `src/db/sqlite.js`, `src/db/memoryRepository.js`, `src/db/taskRepository.js`, `src/db/watcherRepository.js`, `src/core/interactionBus.js`, and `src/core/taskQueue.js` while preserving `GLIA_VERSION` and `getAppInfo()` for `tests/unit/smoke.test.ts`)
- [ ] T019 [ORCHESTRATOR] Add cross-module Phase 1 startup-to-shutdown lifecycle integration test in `tests/unit/taskQueue.test.ts` verifying `parseEnv()` → `openDatabase()` → `taskRepository.reconcileStaleTasks()` → `InteractionBus` → `TaskQueue` multi-cycle pause/resume + `getLatestTaskPointer()` → `taskQueue.shutdown()` → `sqliteDb.close()` per `specs/001-sqlite-memory-and-queue/plan.md` Cross-Module Integration Invariants
- [ ] T020 [P] [ORCHESTRATOR] Audit all Phase 1 modules (`src/types/phase1.ts`, `src/config/env.ts`, `src/db/sqlite.ts`, `src/db/memoryRepository.ts`, `src/db/taskRepository.ts`, `src/db/watcherRepository.ts`, `src/core/interactionBus.ts`, `src/core/taskQueue.ts`) against FR-035 and SC-007 confirming zero of the 13 constitutional Permanent Out-of-Scope capabilities exist per `specs/001-sqlite-memory-and-queue/quickstart.md` Scenario E
- [ ] T021 [ORCHESTRATOR] Execute all four mandatory automated exit gates (`npm run lint`, `npm run typecheck`, `npm test`, `npm run build`) and validate every scenario in `specs/001-sqlite-memory-and-queue/quickstart.md` (depends on T018, T019, T020)

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — start immediately (`T001`).
- **Foundational (Phase 2)**: Depends on Setup (`T001`) — BLOCKS all user stories (`T002`–`T005`).
- **User Stories (Phases 3–8)**: All depend on Foundational completion (`T002`–`T005`):
  - **US1 (Phase 3, P1)** (`T006`–`T007`): Independent after Phase 2.
  - **US3 (Phase 4, P1)** (`T008`–`T009`): Independent after Phase 2 (`src/types/phase1.ts`).
  - **US2 (Phase 5, P1)** (`T010`–`T011`): Depends on Phase 2 (`TaskRepository` core in `T004`) and US3 (`InteractionBus` in `T009`).
  - **US4 (Phase 6, P2)** (`T012`–`T013`): Independent after Phase 2 (`T005` establishes `tests/unit/db.test.ts`).
  - **US5 (Phase 7, P2)** (`T014`–`T015`): Extends `src/db/taskRepository.ts` (from `T004`) and `tests/unit/db.test.ts` (after `T012`–`T013` so 1,000+ record memory & task perf benchmarks run cleanly together).
  - **US6 (Phase 8, P3)** (`T016`–`T017`): `src/db/watcherRepository.ts` is independent after Phase 2; `tests/unit/db.test.ts` additions sequence cleanly after `T015` (US5 completion) so `tests/unit/db.test.ts` stays green and free of same-file merge conflicts.
- **Polish & Exit Gates (Phase 9)**: Depends on all User Stories (`T006`–`T017`) being complete (`T018`–`T021`).

### Dependency Graph

```mermaid
flowchart TD
    P1["Phase 1: Setup (T001)"] --> T002["T002: src/types/phase1.ts [WORKER]"]
    P1 --> T003["T003: src/db/sqlite.ts [WORKER]"]
    T002 --> T004["T004: TaskRepository core [WORKER]"]
    T003 --> T004
    T003 --> T005["T005: db.test.ts SQLite [WORKER]"]

    T002 --> US1["Phase 3: US1 env.ts + env.test.ts [WORKER] (T006-T007)"]
    T002 --> US3["Phase 4: US3 InteractionBus [ORCHESTRATOR] (T008-T009)"]
    T004 --> US2["Phase 5: US2 TaskQueue [ORCHESTRATOR] (T010-T011)"]
    US3 --> US2

    T005 --> US4["Phase 6: US4 MemoryRepository [WORKER] (T012-T013)"]
    T002 --> US4
    US4 --> US5["Phase 7: US5 Task Pointer & Search [WORKER] (T014-T015)"]
    T004 --> US5
    US5 --> US6["Phase 8: US6 WatcherRepository [WORKER] (T016-T017)"]

    US1 --> P9["Phase 9: Wiring, Audit & Exit Gates [ORCHESTRATOR] (T018-T021)"]
    US2 --> P9
    US6 --> P9
```

### Parallel Opportunities

- **Within Phase 2**: `T002` (`src/types/phase1.ts`) and `T003` (`src/db/sqlite.ts`) run in parallel; then `T004` (`src/db/taskRepository.ts`) and `T005` (`tests/unit/db.test.ts`) run in parallel.
- **Worker vs. Orchestrator Split (After Phase 2)**:
  - **`[WORKER]` stream**: US1 (`T006`–`T007` on `env.ts`/`env.test.ts`) can run in parallel with repository work (`T012`–`T017` on `memoryRepository.ts`, `taskRepository.ts`, `watcherRepository.ts`, `db.test.ts`).
  - **`[ORCHESTRATOR]` stream**: US3 (`T008`–`T009` on `interactionBus.ts`/`interactionBus.test.ts`) followed immediately by US2 (`T010`–`T011` on `taskQueue.ts`/`taskQueue.test.ts`) runs completely in parallel with `[WORKER]`'s US1, US4, US5, and US6 tasks because `src/types/phase1.ts` and `TaskRepository` core (`T004`) are already complete in Phase 2.
- **Within Phase 9**: `T020` (FR-035 audit) can run in parallel with `T018` (`src/index.ts`) and `T019` (`tests/unit/taskQueue.test.ts`) before final exit gates (`T021`).

---

## Parallel Execution Examples

### Foundational Parallel Wave (`[WORKER]`)

```text
Wave A:
  - T002 [P] [WORKER] src/types/phase1.ts
  - T003 [P] [WORKER] src/db/sqlite.ts

Wave B (after Wave A):
  - T004 [WORKER] src/db/taskRepository.ts (core lifecycle)
  - T005 [P] [WORKER] tests/unit/db.test.ts (SQLite WAL & migrations)
```

### Post-Foundational Dual-Agent Wave (`[WORKER]` + `[ORCHESTRATOR]`)

```text
[WORKER] Track 1 (US1):
  - T006 [P] [US1] [WORKER] tests/unit/env.test.ts
  - T007 [US1] [WORKER] src/config/env.ts

[WORKER] Track 2 (US4 -> US5 -> US6):
  - T012-T013 [US4] [WORKER] tests/unit/db.test.ts + src/db/memoryRepository.ts
  - T014-T015 [US5] [WORKER] tests/unit/db.test.ts + src/db/taskRepository.ts
  - T016-T017 [US6] [WORKER] tests/unit/db.test.ts + src/db/watcherRepository.ts

[ORCHESTRATOR] Track (US3 -> US2, running concurrently with [WORKER]):
  - T008 [P] [US3] [ORCHESTRATOR] tests/unit/interactionBus.test.ts
  - T009 [US3] [ORCHESTRATOR] src/core/interactionBus.ts
  - T010 [P] [US2] [ORCHESTRATOR] tests/unit/taskQueue.test.ts
  - T011 [US2] [ORCHESTRATOR] src/core/taskQueue.ts
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 1: Setup (`T001`).
2. Complete Phase 2: Foundational (`T002`–`T005`).
3. Complete Phase 3: User Story 1 (`T006`–`T007`).
4. **STOP and VALIDATE**: Run `npx vitest run tests/unit/env.test.ts` to confirm fail-fast, secret-safe startup configuration.

### Incremental Delivery (Priority Order)

1. **Foundation** (Phases 1–2): Shared types, SQLite WAL & migrations, core `TaskRepository`.
2. **Core P1 Runtime** (Phases 3–5): US1 (`env.ts`) + US3 (`interactionBus.ts`) + US2 (`taskQueue.ts`) — full fail-fast config, owner-locked interactive pause/resume bridge, and sequential FIFO worker queue.
3. **P2 Persistence & Context** (Phases 6–7): US4 (`memoryRepository.ts`) + US5 (`getLatestTaskPointer()` & `searchHistory()` with `<50 ms` benchmark).
4. **P3 Watchers** (Phase 8): US6 (`watcherRepository.ts`).
5. **Release Readiness** (Phase 9): `src/index.ts` barrel exports, cross-module lifecycle integration test, FR-035 audit, and all 4 mandatory automated exit gates (`lint`, `typecheck`, `test`, `build`).

---

## Routing Summary

| Routing Tag | Agent | Scope | Task IDs | Count |
| --- | --- | --- | --- | --- |
| `[WORKER]` | GitHub Copilot | Setup, `src/types/phase1.ts`, `src/config/env.ts`, `src/db/*`, `tests/unit/env.test.ts`, `tests/unit/db.test.ts` | T001–T007, T012–T017 | 13 |
| `[ORCHESTRATOR]` | Neon Medium | `src/core/interactionBus.ts`, `src/core/taskQueue.ts`, `tests/unit/interactionBus.test.ts`, `tests/unit/taskQueue.test.ts`, `src/index.ts`, FR-035 audit & exit gates | T008–T011, T018–T021 | 8 |
| **Total** | — | **All Phase 1 Tasks** | **T001–T021** | **21** |
