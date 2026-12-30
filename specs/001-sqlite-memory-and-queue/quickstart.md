# Quickstart & Validation Guide: Phase 1 Foundation

**Feature**: `001-sqlite-memory-and-queue` | **Date**: 2026-12-30 | **Spec**: [spec.md](./spec.md)

This guide defines the prerequisites, exit gate commands, and runnable validation scenarios proving Phase 1 works end-to-end against [data-model.md](./data-model.md) and [contracts/](./contracts/).

---

## 1. Prerequisites & Setup

- **Runtime**: Node.js `>=20.0.0` (verified on local environment)
- **Dependencies**: Installed via `npm ci` (or `npm install`) from repository root (`better-sqlite3`, `dotenv`, `zod`, `vitest`, `eslint`, `typescript`)
- **Branch**: `001-sqlite-memory-and-queue`

No live Discord tokens or GitHub Copilot CLI authentication are required to run Phase 1 automated verification; all tests use isolated environment objects, in-memory or temporary SQLite files, and mocked executors.

---

## 2. Mandatory Automated Exit Gates

All four constitutional exit gates MUST pass with zero errors before merging `001-sqlite-memory-and-queue` into `main`:

```bash
npm run lint
npm run typecheck
npm test
npm run build
```

Run individual Phase 1 unit suites during focused verification:

```bash
npx vitest run tests/unit/env.test.ts
npx vitest run tests/unit/db.test.ts
npx vitest run tests/unit/taskQueue.test.ts
npx vitest run tests/unit/interactionBus.test.ts
```

---

## 3. End-to-End Validation Scenarios

### Scenario A — Fail-Fast Secret-Safe Startup Config (US1, SC-001)
- **Suite**: `tests/unit/env.test.ts` | **Contract**: [contracts/env-config.md](./contracts/env-config.md)
- **Verify**:
  1. Valid required env vars with omitted or whitespace-only optional vars load cleanly and apply defaults (`./data/glia.db`, `1200000`, `copilot`, `300000`).
  2. Missing required vars, non-snowflake IDs (`BOT_CLIENT_ID`, `OWNER_USER_ID`, `TARGET_GUILD_ID`), or non-base-10/zero/negative timeout values throw a single `EnvValidationError` listing **every** invalid setting name.
  3. Secret values (`BOT_TOKEN`, `USER_TOKEN`) never appear in thrown error messages, `JSON.stringify(config)`, or `util.inspect(config)`.

### Scenario B — WAL SQLite Persistence, Idempotency & Crash Recovery (US4–US6, SC-002, SC-006)
- **Suite**: `tests/unit/db.test.ts` | **Schema**: [data-model.md](./data-model.md) | **Contract**: [contracts/repositories.md](./contracts/repositories.md)
- **Verify**:
  1. Opening a file-backed DB inside a non-existent nested directory creates parent folders, enables WAL mode, initializes `memories`, `tasks`, and `watchers`, and succeeds idempotently on reopen without data loss.
  2. **Memories**: Save across all 4 categories, upsert by `key` preserving `id`/`createdAt` while refreshing `updatedAt`, search case-insensitively with escaped `_`/`%` wildcards and optional category filter, list ordered by `updated_at DESC, id DESC`, and delete by `id` or `key`.
  3. **Tasks**: Enforce transition matrix (including multi-cycle `running <-> waiting_owner`, strict terminal immutability, and `reconcileStaleTasks()` as the sole path transitioning stale `queued`/`running`/`waiting_owner` rows to `failed`), validate `sourceChannelId` snowflake and `entityRefs` bounds (<=50 refs, <=120 char labels, <=1,000 char summary, zero foreign `guildId`), degrade corrupted `entity_refs_json` safely to `[]` on read, verify `getLatestTaskPointer()` returns only the most recent terminal task (excluding `excludeTaskId` and non-terminal tasks), and verify `searchHistory()` returns bounded most-recent-first results in `<50 ms` on 1,000+ rows.
  4. **Watchers**: Create active-by-default rules, list active vs. all in stable `id ASC` order across pause/resume toggles, set/toggle active state, and delete cleanly.

### Scenario C — Sequential Single-Worker Queue & Cancellation (US2, SC-003, SC-004)
- **Suite**: `tests/unit/taskQueue.test.ts` | **Contract**: [contracts/queue-and-interaction-bus.md](./contracts/queue-and-interaction-bus.md)
- **Verify**:
  1. Enqueueing Tasks A, B, and C simultaneously starts A immediately, reports `queuedCount: 2` with `[B, C]` in `getSnapshot()`, executes strictly one task at a time (`maxConcurrent === 1`), and runs strictly in FIFO order (`A -> B -> C`).
  2. Cancelling queued Task B removes it before execution and marks it `cancelled` without interrupting active Task A.
  3. Cancelling active or `waiting_owner` Task A aborts its `AbortSignal` and pending interaction wait immediately, awaits executor settlement before starting Task B, persists `cancelled` even if the executor resolves/throws late, and advances to Task B within `<100 ms`.
  4. Executor errors transition the failed task to `failed` and automatically unblock the next queued task.
  5. `shutdown()` rejects subsequent `enqueue()` calls, marks unstarted queued tasks `cancelled`, cancels any active task and pending interaction wait, and awaits executor settlement cleanly.

### Scenario D — Owner-Only Interactive Pause, Resume & Approval Bridge (US3, SC-004, SC-005)
- **Suite**: `tests/unit/interactionBus.test.ts` | **Contract**: [contracts/queue-and-interaction-bus.md](./contracts/queue-and-interaction-bus.md)
- **Verify**:
  1. Both `'ask_owner'` and `'need-approval'` waits resolve verbatim when `OWNER_USER_ID` replies via either `'bot_dm'` or `'user_dm'`, including inline modification text like `"cancel only the second one, approve the first"`.
  2. Replies or `"cancel"` from any non-owner sender are rejected (`unauthorized_sender`) without altering the pending wait.
  3. Whitespace-only owner replies are ignored (`empty_message`) while keeping the wait active.
  4. Exact trimmed `"الغ"` or case-insensitive `"cancel"` settles as `{ status: 'cancelled', reason: 'owner_keyword' }`; external `cancelPending()` settles immediately as `external_cancel`.
  5. Concurrent `waitForOwnerReply()` throws `InteractionAlreadyPendingError`; replies when no wait is active return `no_pending_interaction`.
  6. Fake-timer expiration at `INTERACTION_TIMEOUT_MS` settles as `timed_out`, clears pending state and timers, and (when driven via `TaskQueue`) persists task status `failed` with a timeout summary.

### Scenario E — Constitutional Permanent Out-of-Scope Audit (FR-035, SC-007)
- **Verify**:
  1. Inspect `src/config/env.ts`, `src/db/sqlite.ts`, `src/db/*Repository.ts`, `src/core/taskQueue.ts`, and `src/core/interactionBus.ts` to confirm zero occurrences of any of the 13 forbidden out-of-scope features (no watermarks/cursors, no cron/schedules, no transcript exports, no multi-speed pacing, no multi-guild lists, no embeds/buttons, no macros, no reply-to-act watcher states, no health alerts, no vision metadata, no pre-filter rule engines).
