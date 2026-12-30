# Phase 0 Research & Technical Decisions: Phase 1 Foundation

**Feature**: `001-sqlite-memory-and-queue` | **Date**: 2026-12-30 | **Spec**: [spec.md](./spec.md)

This document consolidates all technical decisions, trade-offs, and best practices for Phase 1 of Glia. All items in the Technical Context are resolved with zero remaining `NEEDS CLARIFICATION` markers.

---

## 1. Environment Configuration Validation & Secret Hygiene (`src/config/env.ts`)

### Decision
- Use `zod` (`^3.24.4`, already installed) with `dotenv` (`^16.5.0`, already installed) to validate startup configuration through a pure `parseEnv(rawEnv)` function and a side-effecting `loadEnv(options?)` wrapper.
- Validate all keys in a single pass so every missing or invalid setting name is aggregated into one `EnvValidationError`.
- Trim all string values before validation; treat empty/whitespace-only optional values as absent (falling back to documented defaults) while rejecting empty/whitespace-only required values.
- Enforce strict base-10 integer regex (`/^\d+$/`) plus `Number.isSafeInteger(n) && n > 0` for timeout fields (`INTERACTION_TIMEOUT_MS`, `COPILOT_CLI_TIMEOUT_MS`) and Discord snowflake regex (`/^\d{17,20}$/`) for `BOT_CLIENT_ID`, `OWNER_USER_ID`, and `TARGET_GUILD_ID`.
- Protect `BOT_TOKEN` and `USER_TOKEN` structurally:
  1. `EnvValidationError` reports only setting names and non-secret diagnostic reasons—never echoing raw environment values for any secret field.
  2. The returned frozen `GliaConfig` object defines custom `toJSON()` and `[Symbol.for('nodejs.util.inspect.custom')]()` methods that redact `botToken` and `userToken` to `"[REDACTED]"`, preventing accidental leakage via `JSON.stringify`, structured loggers, or `console.log`.

### Rationale
- Separating `parseEnv(rawEnv)` from `loadEnv()` makes unit testing (`tests/unit/env.test.ts`) fast, isolated, and deterministic without mutating global `process.env` or touching disk `.env` files.
- Zod's `safeParse` natively aggregates every field failure in one pass, directly satisfying FR-001.
- Relying on JavaScript `Number()` or `parseInt()` alone would falsely accept floats (`"100.5"`), trailing garbage (`"100ms"`), scientific notation (`"1e5"`), or hex (`"0x10"`). Pre-validating with `/^\d+$/` guarantees strict base-10 digits per FR-002.
- Custom serialization/inspect redaction structurally enforces Constitutional Principle X (Secret Hygiene) and FR-004 beyond error paths alone.

### Alternatives Considered
- **Hand-rolled `if` checks without Zod**: Rejected because Zod is already in `package.json`, provides structured issue aggregation, and keeps schema definitions concise and uniform with Phase 3 MCP tool schemas.
- **`envalid` / `convict`**: Rejected to avoid adding unapproved dependencies outside the locked stack.
- **Returning plain mutable objects without redaction hooks**: Rejected because accidental `JSON.stringify(config)` or diagnostic logging could expose `BOT_TOKEN` or `USER_TOKEN`.

---

## 2. SQLite Connection, WAL Mode & Idempotent Migrations (`src/db/sqlite.ts`)

### Decision
- Use `better-sqlite3` (`^13.2.0`, synchronous native SQLite binding, already installed) wrapped by an `openDatabase(dbPath: string): SqliteDatabase` helper.
- Automatically create missing parent directories via `fs.mkdirSync(path.dirname(dbPath), { recursive: true })` whenever `dbPath` is a filesystem path (skipping directory creation for `:memory:` and `file::memory:` URIs used in tests).
- Configure connection pragmas immediately on open:
  - `PRAGMA journal_mode = WAL;` (crash-resilient storage + safe concurrent reads alongside writes; SQLite safely keeps `'memory'` for `:memory:` databases without error)
  - `PRAGMA synchronous = NORMAL;` (standard high-durability / low-overhead WAL pairing)
  - `PRAGMA busy_timeout = 5000;` (prevents transient `SQLITE_BUSY` failures during concurrent read/write activity)
  - `PRAGMA foreign_keys = ON;`
- Manage schema versioning using SQLite's built-in `PRAGMA user_version` combined with idempotent `CREATE TABLE IF NOT EXISTS` and `CREATE INDEX IF NOT EXISTS` statements executed inside a single `db.transaction(...)`.

### Rationale
- `better-sqlite3` is locked by the Constitution and offers synchronous, zero-overhead prepared statements that eliminate race conditions in single-process Node.js services.
- Using `PRAGMA user_version` keeps the schema strictly scoped to the three specified tables (`memories`, `tasks`, `watchers`) with zero extra bookkeeping tables while supporting clean forward migrations in future phases.
- Wrapping schema creation in a transaction ensures atomic initialization and 100% idempotency on repeated startups (FR-006, SC-002).

### Alternatives Considered
- **ORM (Prisma, Drizzle, TypeORM)**: Rejected because it violates simplicity, adds unnecessary runtime/build overhead, and is outside the locked technical stack.
- **Separate `schema_migrations` table**: Rejected in favor of SQLite's native `PRAGMA user_version` header integer, which is simpler, atomic, and keeps the database strictly limited to `memories`, `tasks`, and `watchers`.
- **Async SQLite drivers (`sqlite3`)**: Rejected because `better-sqlite3` is mandated by the Constitution and avoids callback/async transaction hazards.

---

## 3. Search Query Escaping, Indexing & Performance (<50ms on 1,000+ Records)

### Decision
- Escape SQLite `LIKE` metacharacters (`\`, `%`, `_`) in user/agent search terms and execute case-insensitive substring matching using `LOWER(col) LIKE ? ESCAPE '\'`.
- Return `[]` immediately when a trimmed search query is empty so blank searches never accidentally dump the entire table.
- Create targeted composite B-tree indexes aligned with every deterministic sort order:
  - `memories`: `idx_memories_updated_id ON memories (updated_at DESC, id DESC)` and `idx_memories_category_updated_id ON memories (category, updated_at DESC, id DESC)` (in addition to the automatic `UNIQUE` index on `key`).
  - `tasks`: `idx_tasks_status_completed_id ON tasks (status, completed_at DESC, id DESC)` (supports `getLatestTaskPointer` and `reconcileStaleTasks`) and `idx_tasks_created_id ON tasks (created_at DESC, id DESC)` (supports `searchHistory`).
  - `watchers`: `idx_watchers_active_id ON watchers (is_active, id ASC)` (supports `listActive` and `listAll` with stable `id ASC` ordering).
- Default `searchHistory` limit to `10` (configurable positive integer) and support optional `limit` on memory listings/searches.

### Rationale
- Escaping `%`, `_`, and `\` ensures queries containing underscores (such as `ticket_category_id` or Discord channel names like `ticket_0042`) match literally rather than acting as wildcards.
- SQLite in-process `better-sqlite3` scans 1,000–10,000 rows with `LOWER(...) LIKE ...` in ~1–5 ms, comfortably within the 50 ms target in SC-006 without needing FTS5 virtual tables or triggers.
- Note on Arabic/Unicode text: JavaScript `.toLowerCase()` + SQLite `LOWER()` handle ASCII case-folding consistently (e.g., `"Cancel"`, `"Ticket"`), and Arabic script has no letter casing, so `LOWER(...) LIKE ? ESCAPE '\'` with lowercased query parameters works seamlessly for both English and Arabic content.

### Alternatives Considered
- **SQLite FTS5 virtual tables**: Rejected for Phase 1 because FTS5 introduces virtual shadow tables, sync triggers, and tokenization edge cases for Discord snowflake IDs and Arabic/English substrings, whereas standard indexed tables easily achieve <5 ms at 1,000+ records.
- **Unescaped `LIKE '%query%'`**: Rejected because `_` in memory keys like `ticket_category_id` would silently act as a single-character wildcard.

---

## 4. Entity Reference Validation & Defensive Read Degradation (`src/db/taskRepository.ts`)

### Decision
- Validate `summary` (max 1,000 characters) and `entityRefs` (max 50 entries) strictly on write using Zod `.strict()` schemas:
  - `type`: `'channel' | 'message' | 'user' | 'role'`
  - `id`: 17–20 digit numeric Discord snowflake (`/^\d{17,20}$/`)
  - `label`: trimmed non-empty string, max 120 characters
  - `channelId`: optional 17–20 digit numeric Discord snowflake (`/^\d{17,20}$/`), permitted ONLY when `type === 'message'` (rejected with `ValidationError` if malformed or supplied on `type !== 'message'`); any unknown keys such as `guildId` are rejected via `.strict()`.
- Store validated `entityRefs` as compact JSON in `tasks.entity_refs_json` (`NULL` when empty/omitted or serialized `JSON.stringify(entityRefs)`).
- On read (`mapTaskRow`), wrap `JSON.parse` + Zod validation in a safe parser helper: if `entity_refs_json` is `NULL`, empty, malformed JSON, or fails schema validation (e.g., externally corrupted DB row), degrade cleanly to `[]` without throwing.

### Rationale
- Using `.strict()` on `TaskEntityRefSchema` structurally prevents foreign `guildId` or arbitrary out-of-scope metadata from ever being persisted (FR-013, FR-035).
- Rejecting invalid writes loudly protects callers from silent data corruption, while graceful read degradation guarantees a corrupted DB row can never crash `getLatestTaskPointer` or `searchHistory`.

### Alternatives Considered
- **Normalized `task_entity_refs` join table**: Rejected because `PLAN.md` Section 6 locks the schema to `tasks.entity_refs_json TEXT` inside the `tasks` table, and bounded JSON arrays (<=50 items) are simpler, faster to read in one query, and directly searchable in `searchHistory`.
- **Throwing on corrupted read payloads**: Rejected because Spec Edge Cases explicitly require safe degradation to an empty list on read.

---

## 5. Task Lifecycle State Machine & Crash Reconciliation

### Decision
- Enforce the exact transition matrix in `TaskRepository`:
  - Runtime transitions (`transitionStatus`):
    - `queued` → `running` | `cancelled`
    - `running` → `waiting_owner` | `completed` | `cancelled` | `failed`
    - `waiting_owner` → `running` | `cancelled` | `failed`
    - Terminal states (`completed`, `cancelled`, `failed`) → **none** (strictly immutable; throws `InvalidTaskTransitionError`).
  - Startup crash reconciliation (`reconcileStaleTasks`):
    - Atomically transitions all rows in `status IN ('queued', 'running', 'waiting_owner')` to `status = 'failed'`, setting `completed_at` and a clear restart-interruption summary. This is the sole path allowing `queued -> failed`.
- Support injectable clock `now?: () => Date` (defaulting to `() => new Date()`) across repositories and core services for deterministic UTC ISO-8601 timestamps in tests.
- Enforce deterministic tie-breaking on all queries:
  - `getLatestTaskPointer`: `WHERE status IN ('completed', 'cancelled', 'failed')` (and optional `AND id != ?`) `ORDER BY completed_at DESC, id DESC LIMIT 1`.
  - `searchHistory`: `ORDER BY created_at DESC, id DESC LIMIT ?`.
  - `memoryRepository.list` / `search`: `ORDER BY updated_at DESC, id DESC`.
  - `watcherRepository.listActive` / `listAll`: `ORDER BY id ASC`.

### Rationale
- Separating `reconcileStaleTasks()` from runtime `transitionStatus()` structurally guarantees that `queued -> failed` can happen ONLY during startup crash reconciliation (FR-014, Clarification 1).
- Enforcing terminal state immutability at the repository layer provides defense-in-depth alongside `TaskQueue` cancellation flags so a late executor resolution can never overwrite `cancelled`.
- Secondary `id DESC` / `id ASC` tie-breakers guarantee deterministic ordering even when multiple operations execute within the same millisecond.

### Alternatives Considered
- **Allowing `queued -> failed` in general `transitionStatus`**: Rejected because Clarification 1 explicitly restricts `queued -> failed` to startup crash reconciliation only.
- **Auto-replaying stale `queued`/`running` tasks on restart**: Rejected because replaying interrupted Discord tasks risks unintended duplicate writes in the target server (Spec Assumptions).

---

## 6. Single-Worker FIFO `TaskQueue` & Cancellation Settlement (`src/core/taskQueue.ts`)

### Decision
- Implement `TaskQueue` as a single-worker asynchronous FIFO pump backed by `TaskRepository` and `InteractionBus`, accepting a `TaskExecutor` callback `(context: TaskExecutionContext) => Promise<TaskExecutionResult>`.
- Maintain at most one `ActiveTaskState` (`task`, `abortController`, `cancellationRequested`, `cancelSummary`, `interactionTimedOut`, `settledPromise`).
- Provide `context.waitForOwner({ mode, prompt, timeoutMs })` directly on `TaskExecutionContext` so `TaskQueue` atomically coordinates `running -> waiting_owner`, `InteractionBus.waitForOwnerReply(...)`, and `waiting_owner -> running` (or cancellation/timeout finalization).
- Guarantee strict single-worker concurrency during cancellation and shutdown:
  1. Calling `cancelActive()` or `cancelTask(activeId)` sets `cancellationRequested = true`, aborts `InteractionBus.cancelPending({ taskId, reason: 'external_cancel' })`, triggers `abortController.abort()`, and **awaits `settledPromise`** (executor settlement + DB persistence of `cancelled`) before resolving and before the worker loop pops the next queued task.
  2. When the owner sends `"الغ"` or `"cancel"` during `waitForOwner()`, `TaskQueue` sets `cancellationRequested = true` and fires `abortController.abort()`, ensuring the task finalizes as `cancelled` even if the executor returns normally or throws afterward.
  3. Calling `cancelTask(queuedId)` removes the unstarted task from the FIFO array and persists `queued -> cancelled` immediately without affecting the active task.
  4. Calling `shutdown()` stops accepting new `enqueue()` calls (`QueueShutdownError`), marks all unstarted queued tasks as `cancelled` in SQLite, cancels any active task and pending interaction wait (`reason: 'shutdown'`), and awaits full worker loop settlement.
- Isolate all executor errors in `try/catch/finally` so the active slot is always released and the next queued task always starts cleanly (FR-027).

### Rationale
- Awaiting executor settlement before starting the next task guarantees that at most 1 executor is ever alive concurrently—protecting the User Account from overlapping Discord API calls (Constitutional Principle VII, Clarification 4).
- Giving `cancellationRequested` top precedence in finalization ensures late returns or thrown errors after cancellation never overwrite `cancelled` (FR-025).
- Distinguishing `interactionTimedOut` from `cancellationRequested` ensures timeouts persist `failed` with a clear timeout summary while explicit cancellations always persist `cancelled` (FR-033).

### Alternatives Considered
- **Fire-and-forget cancellation (immediately starting next task while old executor still runs)**: Rejected because Clarification 4 explicitly mandates awaiting cancelled executor settlement to preserve strict single-worker concurrency.
- **External job queue (BullMQ / Redis)**: Rejected as massive overkill and outside the approved local-only single-process stack.

---

## 7. Owner-Only `InteractionBus` & Timer Lifecycle (`src/core/interactionBus.ts`)

### Decision
- Implement `InteractionBus` with a single `pending` interaction slot bound to `ownerUserId` and `defaultTimeoutMs` (default `1_200_000` ms).
- Reject concurrent `waitForOwnerReply()` calls with `InteractionAlreadyPendingError` if a wait is already active.
- Enforce Strict Owner Lock in `handleOwnerMessage({ senderId, text, source })`:
  - Any `senderId !== ownerUserId` is immediately rejected/ignored (`{ handled: false, reason: 'unauthorized_sender' }`) without mutating pending state.
  - Both `'bot_dm'` and `'user_dm'` sources route identically into the single pending slot (Constitutional Principle VI, FR-030).
  - Whitespace-only owner replies return `{ handled: false, reason: 'empty_message' }` and keep the wait active.
  - Exact trimmed match against `'الغ'` or case-insensitive `'cancel'` settles the wait as `{ status: 'cancelled', reason: 'owner_keyword', source, resolvedAt }`. Longer sentences containing `"cancel"` or `"الغ"` (e.g., `"cancel only the second one"`) resolve as `{ status: 'replied', replyText: text, source, resolvedAt }` with verbatim text.
- Manage timeout via `setTimeout` and link optional `AbortSignal`; centralize cleanup in a single idempotent `settle()` function that calls `clearTimeout`, removes the `abort` event listener, clears `this.pending = null`, and then resolves the wait promise.

### Rationale
- Centralized idempotent settlement guarantees zero leaked timers, zero leaked `AbortSignal` listeners, and zero stale pending states across all resolution paths (reply, keyword cancel, external cancel, shutdown, timeout — FR-034).
- Using standard `setTimeout` works seamlessly with Vitest fake timers (`vi.useFakeTimers()` + `vi.advanceTimersByTimeAsync()`) for instant deterministic timeout tests in `tests/unit/interactionBus.test.ts`.
- Preserving verbatim `replyText` enables natural Arabic/English answers and inline action modifications without mangling formatting or punctuation.

### Alternatives Considered
- **Node.js `EventEmitter`-based pub/sub for multiple simultaneous waits**: Rejected because Glia is strictly single-worker; a single explicit pending slot prevents accidental concurrent waits and makes state inspection (`hasPending()`, `getPending()`) trivial and race-free.
- **Substring matching for `"cancel"` / `"الغ"`**: Rejected because Spec Edge Cases explicitly prohibit misclassifying inline modification instructions containing `"cancel"` as full cancellations.

---

## 8. Shared Types & Module Boundary Organization

### Decision
- Centralize Phase 1 shared domain types, union literals, constants, and typed error classes in `src/types/phase1.ts`, and re-export relevant module types from each owning module (`src/config/env.ts`, `src/db/*.ts`, `src/core/*.ts`).
- Keep `src/index.ts` clean (optional re-exports of Phase 1 core modules if helpful, while preserving existing `GLIA_VERSION` and `getAppInfo()` so `tests/unit/smoke.test.ts` continues passing).
- Use ESM `.js` relative import extensions throughout `src/` and `tests/` as required by `tsconfig.json` (`"module": "NodeNext"`, `"moduleResolution": "NodeNext"`).

### Rationale
- Placing shared DTOs and error classes in `src/types/phase1.ts` prevents circular imports between `taskRepository.ts`, `interactionBus.ts`, and `taskQueue.ts`, aligns with `PLAN.md` Section 7, and gives Phases 2–4 clean, stable TypeScript contracts.
- Strictly following `NodeNext` `.js` import specifiers prevents `tsc --noEmit` and `npm run build` failures.
