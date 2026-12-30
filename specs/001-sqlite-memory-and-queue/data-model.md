# Phase 1 Data Model: Persistent Memory, Task Store, Sequential Queue, and Owner Interaction Bridge

**Feature**: `001-sqlite-memory-and-queue` | **Date**: 2026-12-30 | **Spec**: [spec.md](./spec.md)

This document defines the SQLite schema, TypeScript domain entities, validation rules, deterministic ordering rules, and task lifecycle state machine for Phase 1.

---

## 1. SQLite Physical Schema (`src/db/sqlite.ts`)

Schema version `1` (tracked via `PRAGMA user_version = 1`), initialized idempotently inside a single transaction with WAL mode enabled (`PRAGMA journal_mode = WAL`, `PRAGMA synchronous = NORMAL`, `PRAGMA busy_timeout = 5000`, `PRAGMA foreign_keys = ON`).

```sql
CREATE TABLE IF NOT EXISTS memories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL CHECK (category IN ('entity_id', 'playbook', 'preference', 'fact')),
  content TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_memories_updated_id
  ON memories (updated_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_memories_category_updated_id
  ON memories (category, updated_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  prompt TEXT NOT NULL,
  need_approval INTEGER NOT NULL DEFAULT 0 CHECK (need_approval IN (0, 1)),
  source_channel_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'waiting_owner', 'completed', 'cancelled', 'failed')),
  summary TEXT,
  entity_refs_json TEXT,
  created_at TEXT NOT NULL,
  completed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_tasks_status_completed_id
  ON tasks (status, completed_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_tasks_created_id
  ON tasks (created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS watchers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  rule_text TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_watchers_active_id
  ON watchers (is_active, id ASC);
```

### Permanent Out-of-Scope Schema Verification (FR-035)
- Zero watermark or last-seen message cursor columns on `tasks` or `watchers` (#1).
- Zero cron/schedule tables or columns (#2).
- Zero transcript export/backup columns (#3).
- Zero pacing-profile columns (#4).
- Zero multi-guild or foreign `guild_id` columns (#5).
- Zero embed/button/component payload columns (#6, #7).
- Zero public channel feedback columns (#8).
- Zero saved macro/alias tables (#9).
- Zero reply-to-act watcher alert state tables (#10).
- Zero account health/disconnect alert tables (#11).
- Zero attachment/image vision metadata columns (#12).
- Zero compiled pre-filter rule engine columns on `watchers` (#13).

---

## 2. Domain Entities & Validation Rules (`src/types/phase1.ts`)

### 2.1 `GliaConfig` (Runtime Configuration — In-Memory, Immutable)

| Field | Env Key | Type | Required | Default | Validation Rule |
| --- | --- | --- | --- | --- | --- |
| `botToken` | `BOT_TOKEN` | `string` | Yes | — | Trimmed, non-empty. Secret: redacted in errors, `toJSON()`, and `util.inspect`. |
| `botClientId` | `BOT_CLIENT_ID` | `string` | Yes | — | Trimmed, matches `/^\d{17,20}$/` (Discord snowflake). |
| `userToken` | `USER_TOKEN` | `string` | Yes | — | Trimmed, non-empty. Secret: redacted in errors, `toJSON()`, and `util.inspect`. |
| `ownerUserId` | `OWNER_USER_ID` | `string` | Yes | — | Trimmed, matches `/^\d{17,20}$/` (Discord snowflake). |
| `targetGuildId` | `TARGET_GUILD_ID` | `string` | Yes | — | Trimmed, matches `/^\d{17,20}$/` (Discord snowflake). |
| `sqliteDbPath` | `SQLITE_DB_PATH` | `string` | No | `'./data/glia.db'` | Trimmed; omitted or blank falls back to default. |
| `interactionTimeoutMs` | `INTERACTION_TIMEOUT_MS` | `number` | No | `1200000` | Trimmed; omitted or blank falls back to default; otherwise strict `/^\d+$/` parsing to positive safe integer (`> 0`). |
| `copilotCliPath` | `COPILOT_CLI_PATH` | `string` | No | `'copilot'` | Trimmed; omitted or blank falls back to default. |
| `copilotCliTimeoutMs` | `COPILOT_CLI_TIMEOUT_MS` | `number` | No | `300000` | Trimmed; omitted or blank falls back to default; otherwise strict `/^\d+$/` parsing to positive safe integer (`> 0`). |

---

### 2.2 `MemoryRecord` (Table: `memories`)

| Field | DB Column | Type | Constraints & Validation |
| --- | --- | --- | --- |
| `id` | `id` | `number` | Auto-increment positive integer primary key. |
| `key` | `key` | `string` | Unique; trimmed, non-empty string on write. Upsert conflict target. |
| `category` | `category` | `MemoryCategory` | Strictly `'entity_id' \| 'playbook' \| 'preference' \| 'fact'`. |
| `content` | `content` | `string` | Trimmed, non-empty string on write. |
| `createdAt` | `created_at` | `string` | UTC ISO-8601 string; preserved on upsert. |
| `updatedAt` | `updated_at` | `string` | UTC ISO-8601 string; refreshed on upsert. |

**Deterministic Ordering**: `updated_at DESC, id DESC` for both `list()` and `search()`.

---

### 2.3 `TaskRecord` & `TaskEntityRef` (Table: `tasks`)

| Field | DB Column | Type | Constraints & Validation |
| --- | --- | --- | --- |
| `id` | `id` | `number` | Auto-increment positive integer primary key. |
| `prompt` | `prompt` | `string` | Trimmed, non-empty string on creation. |
| `needApproval` | `need_approval` | `boolean` | Stored as `0` / `1`; defaults to `false`. |
| `sourceChannelId` | `source_channel_id` | `string \| null` | Optional. When non-null, MUST match `/^\d{17,20}$/`. Stored as `NULL` when omitted so foreign guild context is never persisted. |
| `status` | `status` | `TaskStatus` | `'queued' \| 'running' \| 'waiting_owner' \| 'completed' \| 'cancelled' \| 'failed'`. Initial status is `'queued'`. |
| `summary` | `summary` | `string \| null` | Optional concise outcome summary; max `1,000` characters on write. |
| `entityRefs` | `entity_refs_json` | `TaskEntityRef[]` | Compact JSON array (max `50` entries on write). Malformed/absent stored JSON degrades safely to `[]` on read. |
| `createdAt` | `created_at` | `string` | UTC ISO-8601 string recorded on creation. |
| `completedAt` | `completed_at` | `string \| null` | `NULL` for non-terminal states; UTC ISO-8601 string set automatically upon entering a terminal state (`completed`, `cancelled`, `failed`). |

#### `TaskEntityRef` Schema (Strict — No Foreign Guild IDs)

| Field | Type | Validation Rule |
| --- | --- | --- |
| `type` | `'channel' \| 'message' \| 'user' \| 'role'` | Required enum value. |
| `id` | `string` | Required 17–20 digit numeric Discord snowflake (`/^\d{17,20}$/`). |
| `label` | `string` | Required trimmed non-empty string, max `120` characters. |
| `channelId` | `string` (optional) | Optional 17–20 digit numeric Discord snowflake (`/^\d{17,20}$/`), permitted ONLY when `type === 'message'` (rejected with `ValidationError` if supplied on `type !== 'message'`). |

*Unknown properties (including any `guildId`) MUST be rejected via strict schema validation.*

#### `CompactTaskPointer` (Projection of Most Recent Terminal `TaskRecord`)

| Field | Type | Notes |
| --- | --- | --- |
| `taskId` | `number` | `TaskRecord.id` of the most recent terminal task (excluding optional `excludeTaskId`). |
| `status` | `TerminalTaskStatus` | `'completed' \| 'cancelled' \| 'failed'`. |
| `summary` | `string \| null` | Concise summary (max 1,000 chars). |
| `entityRefs` | `TaskEntityRef[]` | Compact entity references (max 50 entries; safe `[]` on corrupt read). |

**Deterministic Ordering**:
- `getLatestTaskPointer`: terminal tasks only (`completed`, `cancelled`, `failed`), `completed_at DESC, id DESC LIMIT 1`.
- `searchHistory`: `created_at DESC, id DESC LIMIT ?` (default `10`).

---

### 2.4 `WatcherRecord` (Table: `watchers`)

| Field | DB Column | Type | Constraints & Validation |
| --- | --- | --- | --- |
| `id` | `id` | `number` | Auto-increment positive integer primary key. |
| `ruleText` | `rule_text` | `string` | Trimmed, non-empty natural-language rule text on creation. |
| `isActive` | `is_active` | `boolean` | Stored as `0` / `1`; defaults to `true` (`1`). |
| `createdAt` | `created_at` | `string` | UTC ISO-8601 string recorded on creation. |
| `updatedAt` | `updated_at` | `string` | UTC ISO-8601 string refreshed on `toggleActive` / `setActive`. |

**Deterministic Ordering**: `id ASC` for both `listActive()` and `listAll()` so display positions remain stable across pause/resume toggles.

---

### 2.5 Runtime In-Memory Models (`TaskQueue` & `InteractionBus`)

#### `QueueSnapshot`
- `activeTask: TaskRecord | null` — Currently executing task (`running` or `waiting_owner`), or `null` when idle.
- `queuedCount: number` — Exact count of tasks waiting in the FIFO queue (`queuedTasks.length`).
- `queuedTasks: readonly TaskRecord[]` — Shallow-cloned ordered snapshot of pending `queued` tasks in FIFO submission order.
- `isShuttingDown: boolean` — Indicates whether `shutdown()` has been initiated.

#### `PendingInteractionSnapshot`
- `taskId: number` — Identifier of the active task awaiting owner input.
- `mode: 'ask_owner' | 'need-approval'` — Purpose of the interactive pause.
- `prompt: string` — Context prompt sent to the owner.
- `createdAt: string` — UTC ISO-8601 timestamp when wait opened.
- `expiresAt: string` — UTC ISO-8601 deadline (`createdAt + timeoutMs`).

#### `InteractionOutcome` (Discriminated Union)
- `{ status: 'replied'; replyText: string; source: 'bot_dm' | 'user_dm'; resolvedAt: string }`
- `{ status: 'cancelled'; reason: 'owner_keyword' | 'external_cancel' | 'shutdown'; source?: 'bot_dm' | 'user_dm'; resolvedAt: string }`
- `{ status: 'timed_out'; timeoutMs: number; resolvedAt: string }`

---

## 3. Task Lifecycle State Machine (FR-014)

```mermaid
stateDiagram-v2
    [*] --> queued: create()
    queued --> running: worker starts task
    queued --> cancelled: cancelTask() / shutdown()
    queued --> failed: startup crash reconciliation ONLY
    running --> waiting_owner: waitForOwner()
    waiting_owner --> running: owner replied (multi-cycle allowed)
    running --> completed: executor completes
    running --> cancelled: cancelActive() / shutdown()
    running --> failed: executor throws or fails
    waiting_owner --> cancelled: owner keyword / external cancel / shutdown
    waiting_owner --> failed: interaction timeout / startup crash reconciliation
    completed --> [*]
    cancelled --> [*]
    failed --> [*]
```

### Transition Matrix

| From Status | Allowed Next Statuses | Terminal? | Notes |
| --- | --- | --- | --- |
| `queued` | `running`, `cancelled`, `failed`* | No | *`queued -> failed` is permitted ONLY inside `reconcileStaleTasks()` on startup. |
| `running` | `waiting_owner`, `completed`, `cancelled`, `failed` | No | May transition to `waiting_owner` and back to `running` multiple times. |
| `waiting_owner` | `running`, `cancelled`, `failed` | No | Timeout persists `failed`; explicit cancel persists `cancelled`. |
| `completed` | *(none)* | Yes | Strictly immutable (`completed_at` set). |
| `cancelled` | *(none)* | Yes | Strictly immutable (`completed_at` set); cannot be overwritten by late executor return/error. |
| `failed` | *(none)* | Yes | Strictly immutable (`completed_at` set). |

---

## 4. Entity Relationships

- `TaskQueue` **owns** 0..1 active `TaskRecord` and 0..N queued `TaskRecord` entries, persisting every lifecycle change to `TaskRepository`.
- `TaskQueue` **coordinates** with `InteractionBus` via `TaskExecutionContext.waitForOwner()`, ensuring at most 1 `PendingInteraction` exists at any time and belongs exclusively to the active `TaskRecord`.
- `MemoryRecord` and `WatcherRecord` are independent durable aggregates stored in the same WAL-mode SQLite database managed by `openDatabase()` / `SqliteDatabase`.
