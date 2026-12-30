# Contract: SQLite Connection & Persistence Repositories (`src/db/*`)

**Feature**: `001-sqlite-memory-and-queue` | **Spec Requirements**: FR-005 through FR-021, FR-035

---

## 1. SQLite Connection & Migrations (`src/db/sqlite.ts`)

```ts
export interface SqliteDatabase {
  readonly db: Database.Database;
  readonly dbPath: string;
  readonly schemaVersion: number;
  isOpen(): boolean;
  close(): void;
}

export function openDatabase(dbPath: string): SqliteDatabase;
```

### Behavioral Guarantees
- Creates parent directory recursively via `fs.mkdirSync(path.dirname(dbPath), { recursive: true })` when `dbPath` is not `:memory:` (or `file::memory:` URI).
- Enables `PRAGMA journal_mode = WAL`, `PRAGMA synchronous = NORMAL`, `PRAGMA busy_timeout = 5000`, and `PRAGMA foreign_keys = ON`.
- Executes idempotent schema migrations inside a transaction and sets `PRAGMA user_version = 1`.
- Repeated calls to `openDatabase(samePath)` succeed without errors, schema duplication, or data loss.
- `close()` is idempotent (safe to call more than once).

---

## 2. Memory Repository (`src/db/memoryRepository.ts`)

```ts
export type MemoryCategory = 'entity_id' | 'playbook' | 'preference' | 'fact';

export interface MemoryRecord {
  readonly id: number;
  readonly key: string;
  readonly category: MemoryCategory;
  readonly content: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface SaveMemoryInput {
  key: string;
  category: MemoryCategory;
  content: string;
}

export interface ListMemoriesOptions {
  category?: MemoryCategory;
  limit?: number;
}

export class MemoryRepository {
  constructor(db: Database.Database, options?: { now?: () => Date });

  save(input: SaveMemoryInput): MemoryRecord;
  getById(id: number): MemoryRecord | null;
  getByKey(key: string): MemoryRecord | null;
  list(options?: ListMemoriesOptions): MemoryRecord[];
  search(query: string, options?: ListMemoriesOptions): MemoryRecord[];
  deleteById(id: number): boolean;
  deleteByKey(key: string): boolean;
}
```

### Behavioral Guarantees
- `save()`: Validates trimmed non-empty `key`, valid `category`, trimmed non-empty `content` (throws `ValidationError` on failure). Upserts on `key`, updating `category`, `content`, and `updatedAt` in place while preserving `id` and `createdAt`.
- `list()`: Returns memories ordered by `updated_at DESC, id DESC`, optionally filtered by `category` and bounded by `limit`.
- `search()`: Escapes `LIKE` wildcards (`\`, `%`, `_`); trimmed empty query returns `[]`; matches case-insensitively across `key` and `content`, optionally filtered by `category`, ordered by `updated_at DESC, id DESC`.
- `deleteById()` / `deleteByKey()`: Returns `true` when an existing row was deleted, `false` when not found (never throws on missing record).

---

## 3. Task Repository (`src/db/taskRepository.ts`)

```ts
export type TaskStatus =
  | 'queued'
  | 'running'
  | 'waiting_owner'
  | 'completed'
  | 'cancelled'
  | 'failed';

export type TerminalTaskStatus = 'completed' | 'cancelled' | 'failed';
export type TaskEntityRefType = 'channel' | 'message' | 'user' | 'role';

export interface TaskEntityRef {
  readonly type: TaskEntityRefType;
  readonly id: string;
  readonly label: string;
  readonly channelId?: string;
}

export interface TaskRecord {
  readonly id: number;
  readonly prompt: string;
  readonly needApproval: boolean;
  readonly sourceChannelId: string | null;
  readonly status: TaskStatus;
  readonly summary: string | null;
  readonly entityRefs: readonly TaskEntityRef[];
  readonly createdAt: string;
  readonly completedAt: string | null;
}

export interface CompactTaskPointer {
  readonly taskId: number;
  readonly status: TerminalTaskStatus;
  readonly summary: string | null;
  readonly entityRefs: readonly TaskEntityRef[];
}

export interface CreateTaskInput {
  prompt: string;
  needApproval?: boolean;
  sourceChannelId?: string | null;
}

export interface TransitionTaskOptions {
  summary?: string | null;
  entityRefs?: readonly TaskEntityRef[];
}

export interface SearchTaskHistoryOptions {
  limit?: number; // default: 10
}

export interface ReconcileStaleTasksResult {
  readonly reconciledCount: number;
  readonly taskIds: readonly number[];
}

export class TaskRepository {
  constructor(db: Database.Database, options?: { now?: () => Date });

  create(input: CreateTaskInput): TaskRecord;
  getById(id: number): TaskRecord | null;
  transitionStatus(
    id: number,
    nextStatus: TaskStatus,
    options?: TransitionTaskOptions,
  ): TaskRecord;
  reconcileStaleTasks(summary?: string): ReconcileStaleTasksResult;
  getLatestTaskPointer(options?: { excludeTaskId?: number }): CompactTaskPointer | null;
  searchHistory(query: string, options?: SearchTaskHistoryOptions): TaskRecord[];
}
```

### Behavioral Guarantees
- `create()`: Validates trimmed non-empty `prompt`, defaults `needApproval` to `false`, validates non-null `sourceChannelId` as a 17–20 digit numeric Discord snowflake (stores `NULL` when omitted or `null`), initializes `status = 'queued'`, `completedAt = null`.
- `transitionStatus()`:
  - Validates `summary` (`<= 1,000` chars) and `entityRefs` (`<= 50` entries, strict `TaskEntityRef` schema with no extra/foreign guild properties, and optional `channelId` snowflake permitted ONLY when `type === 'message'`) before updating; throws `ValidationError` on violation.
  - Enforces runtime transition matrix inside a transaction:
    - `queued` → `running` | `cancelled` (rejects `queued -> failed`)
    - `running` → `waiting_owner` | `completed` | `cancelled` | `failed`
    - `waiting_owner` → `running` | `cancelled` | `failed`
    - Terminal states (`completed`, `cancelled`, `failed`) → rejected with `InvalidTaskTransitionError`.
  - Throws `TaskNotFoundError` if `id` does not exist.
  - Automatically sets `completed_at` when entering a terminal state.
- `reconcileStaleTasks()`: Atomically transitions every `queued`, `running`, or `waiting_owner` row to `failed` with `completed_at` set and a restart-interruption summary (default `'Task interrupted by unexpected process restart.'`). Sole permitted path for `queued -> failed`.
- `getLatestTaskPointer()`: Selects strictly from terminal tasks (`completed`, `cancelled`, `failed`), excluding `excludeTaskId` if supplied, ordered by `completed_at DESC, id DESC LIMIT 1`. Returns `null` if no eligible terminal task exists.
- `searchHistory()`: Trimmed empty query returns `[]`; defaults `limit` to `10`; escapes `LIKE` wildcards; matches case-insensitively across `prompt`, `summary`, and `entity_refs_json`; ordered by `created_at DESC, id DESC`.
- Malformed or corrupted `entity_refs_json` stored on disk degrades safely to `[]` on all read methods without throwing.

---

## 4. Watcher Repository (`src/db/watcherRepository.ts`)

```ts
export interface WatcherRecord {
  readonly id: number;
  readonly ruleText: string;
  readonly isActive: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export class WatcherRepository {
  constructor(db: Database.Database, options?: { now?: () => Date });

  create(ruleText: string): WatcherRecord;
  getById(id: number): WatcherRecord | null;
  listActive(): WatcherRecord[];
  listAll(): WatcherRecord[];
  toggleActive(id: number): WatcherRecord | null;
  setActive(id: number, isActive: boolean): WatcherRecord | null;
  deleteById(id: number): boolean;
}
```

### Behavioral Guarantees
- `create()`: Validates trimmed non-empty `ruleText` (throws `ValidationError` if blank), persists `is_active = 1` with `created_at` and `updated_at`.
- `listActive()`: Returns only `is_active = 1` watchers ordered by `id ASC`.
- `listAll()`: Returns all watchers ordered by `id ASC` so display positions stay stable across pause/resume toggles.
- `toggleActive()` / `setActive()`: Updates `is_active` and refreshes `updated_at`, returning updated `WatcherRecord` or `null` if not found.
- `deleteById()`: Returns `true` if deleted, `false` if not found.
