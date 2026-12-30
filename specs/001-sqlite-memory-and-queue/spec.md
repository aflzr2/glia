# Feature Specification: Persistent Memory, Task Store, Sequential Queue, and Owner Interaction Bridge

**Feature Branch**: `001-sqlite-memory-and-queue`

**Created**: 2026-12-30

**Status**: Draft

**Input**: User description: "Phase 1 foundation for Glia: strict startup environment configuration validation, durable local persistence with idempotent schema initialization for memories, tasks, and watchers, memory management (save/upsert by key, search, list, delete for entity IDs, playbooks, preferences, and facts), task lifecycle persistence with a token-efficient compact latest-task pointer and on-demand task history search, watcher rule CRUD with active/all listing and pause/resume toggling, a single-worker FIFO task queue with active task tracking, queue inspection, and cancellation of active/waiting/queued tasks, and an owner-only interaction pause/resume bridge for clarifying questions and approval gates with configurable timeout (default 20 minutes) and cancellation keywords ('الغ' / 'cancel'), strictly adhering to all 13 constitutional Permanent Out-of-Scope exclusions."

## Clarifications

### Session 2026-12-30

- Q: What are the exact allowed task status transitions, whether a task may pause for owner input multiple times, and what terminal status applies on interaction timeout versus cancellation? → A: Allowed transitions are `queued` → `running` | `cancelled` | `failed` (startup crash reconciliation only), `running` → `waiting_owner` | `completed` | `cancelled` | `failed`, and `waiting_owner` → `running` | `cancelled` | `failed`; terminal states (`completed`, `cancelled`, `failed`) are strictly immutable. A task may cycle `running` ↔ `waiting_owner` multiple times (e.g., clarifying question followed by approval gate). Interaction timeout terminates the task as `failed` (with a timeout summary), whereas explicit cancellation always finalizes as `cancelled` and cannot be overwritten by a late executor return or error.
- Q: Which tasks are eligible for the compact latest-task pointer during a queued burst, and what deterministic ordering and tie-breaking apply to memory, watcher, and task listings? → A: The compact latest-task pointer selects strictly from terminal tasks (`completed`, `cancelled`, `failed`), excluding any specified task identifier and all non-terminal (`queued`, `running`, `waiting_owner`) tasks, ordered by completion timestamp descending then unique numeric identifier descending. Deterministic tie-broken ordering is: task history search by creation timestamp descending then identifier descending; memory list and search by last-updated timestamp descending then identifier descending; watcher active and full listings by unique numeric identifier ascending so list positions stay stable across pause/resume toggles.
- Q: What is the exact schema, size bound, and malformed-read behavior for compact task entity references and concise task summaries? → A: Each entity reference contains `type` (`channel`, `message`, `user`, or `role`), `id` (valid 17–20 digit numeric Discord snowflake), `label` (non-empty string, max 120 characters), and optional `channelId` (valid 17–20 digit numeric Discord snowflake for message references); no foreign guild identifiers may be stored. Each task allows at most 50 entity references and a summary of at most 1,000 characters. Writes violating these rules are rejected with a validation error; on read, absent or unexpectedly corrupted stored reference payloads degrade safely to an empty list.
- Q: During active-task cancellation or graceful shutdown, must the sequential queue wait for the cancelled executor to settle before starting the next task? → A: Yes. To strictly preserve single-worker concurrency (at most 1 active executor at any time), cancelling an active or waiting task immediately signals cancellation to the executor and aborts any pending owner-interaction wait, awaits executor settlement, persists `cancelled`, and only then starts the next queued task. On graceful shutdown, the queue stops accepting new tasks, cancels any active/waiting task and pending interaction wait, marks unstarted queued tasks as `cancelled`, awaits active executor settlement, and closes the local data store cleanly.
- Q: How should startup configuration handle whitespace, blank optional settings, non-integer timeout strings, multiple simultaneous config errors, and task `source_channel_id` validation? → A: All configuration values are trimmed before validation; blank or whitespace-only optional settings fall back to their defaults while blank required settings fail. Timeout settings must match strict base-10 digits parsing to a positive safe integer (`> 0`). Startup validation aggregates and reports every missing or invalid setting name in a single error while never exposing `BOT_TOKEN` or `USER_TOKEN`. Whenever `source_channel_id` is supplied on task creation, it must also be validated as a 17–20 digit numeric Discord snowflake.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Fail-Fast Secret-Safe Startup Configuration (Priority: P1)

Before Glia starts accepting commands or persisting data, the operator relies on strict startup configuration validation so that missing credentials, invalid identity locks, or unusable timeout settings halt startup immediately with a clear diagnostic message that never exposes secret values.

**Why this priority**: Every security boundary in Glia—including Strict Owner Lock, Strict Single-Guild Lock, and Secret Hygiene—depends on validated configuration being present before any operational component runs.

**Independent Test**: Can be fully tested by supplying valid, missing, malformed, and default-omitted configuration sets at startup and verifying that valid setups succeed with expected defaults while invalid setups abort immediately without printing any secret credential values.

**Acceptance Scenarios**:

1. **Given** all required configuration settings (`BOT_TOKEN`, `BOT_CLIENT_ID`, `USER_TOKEN`, `OWNER_USER_ID`, `TARGET_GUILD_ID`) are provided with valid values and optional settings are omitted, **When** configuration is loaded at startup, **Then** startup succeeds and default values are applied for the local data store path, interaction wait timeout (20 minutes / 1,200,000 ms), assistant executable path, and assistant execution timeout (5 minutes / 300,000 ms).
2. **Given** any required configuration setting is missing or blank, or an identifier setting (`BOT_CLIENT_ID`, `OWNER_USER_ID`, `TARGET_GUILD_ID`) is not a valid numeric Discord identifier, **When** configuration is loaded at startup, **Then** startup fails immediately with an actionable message naming every invalid or missing setting.
3. **Given** a startup validation failure occurs while secret credentials (`BOT_TOKEN` or `USER_TOKEN`) are present in the environment, **When** the error output is inspected, **Then** neither secret credential value appears anywhere in the error message or diagnostic output.
4. **Given** a timeout configuration setting (`INTERACTION_TIMEOUT_MS` or `COPILOT_CLI_TIMEOUT_MS`) is zero, negative, or non-numeric, **When** configuration is loaded at startup, **Then** startup fails immediately and identifies the invalid timeout setting.

---

### User Story 2 - Sequential Single-Worker Task Execution & Cancellation (Priority: P1)

When the owner submits one or more assistant tasks in rapid succession, Glia executes them strictly one at a time in first-in-first-out (FIFO) order so concurrent bursts never occur, lets the owner inspect the active task and queue depth at any moment, and allows the owner to cancel an active, waiting, or queued task cleanly.

**Why this priority**: Sequential single-worker execution is a constitutional safety invariant protecting the owner's account from concurrent bursts, and cancellation is essential so the owner always retains immediate control over long-running or unintended work.

**Independent Test**: Can be fully tested by enqueueing multiple tasks in sequence, inspecting queue state while one task runs, cancelling queued, running, and paused tasks, and confirming FIFO ordering, single-active-task enforcement, and clean progression to subsequent tasks.

**Acceptance Scenarios**:

1. **Given** an idle task queue, **When** three tasks are enqueued in order (Task A, Task B, Task C), **Then** Task A starts immediately while Tasks B and C remain queued, Task B begins only after Task A reaches a terminal state, and Task C begins only after Task B reaches a terminal state.
2. **Given** Task A is currently active and Tasks B and C are waiting in line, **When** the queue status is inspected, **Then** the inspection reports Task A as active (with its current status), reports a queued count of 2, and lists Tasks B and C in FIFO order.
3. **Given** Task A is running and Task B is queued, **When** the owner requests cancellation of Task B by identifier, **Then** Task B is removed from the queue before execution, recorded as cancelled, and Task A continues uninterrupted.
4. **Given** Task A is actively running (or paused awaiting owner input) and Task B is queued, **When** the owner cancels the active task, **Then** Task A is signalled to abort immediately, transitions to cancelled, releases the active slot, and Task B begins executing next.
5. **Given** Task A fails with an unexpected error while Task B is queued, **When** Task A terminates as failed, **Then** the queue clears the active slot and automatically starts Task B without stalling.

---

### User Story 3 - Owner-Only Interactive Pause, Resume & Approval Bridge (Priority: P1)

When an executing task needs a clarifying answer (`ask_owner`) or pre-write confirmation (`need-approval`), execution pauses until the configured owner responds with a plain-text reply from either private DM channel, immediately cancels if the owner sends a cancellation keyword, ignores all non-owner senders, and times out cleanly if no reply arrives within the configured window.

**Why this priority**: Human-in-the-loop clarification and plain-text approval gating are core constitutional workflows; without a reliable owner-locked pause/resume bridge, tasks cannot safely ask questions or await confirmation before making changes.

**Independent Test**: Can be fully tested by initiating a pending interaction wait for a task, testing non-owner rejection, resolving via plain-text reply (including inline modification text), cancelling via `"الغ"` and `"cancel"`, cancelling externally from the queue, and verifying timeout expiration.

**Acceptance Scenarios**:

1. **Given** an active task opens a pending interaction wait (for `ask_owner` or `need-approval`), **When** the configured owner sends a plain-text reply (such as `"اعتمد"` or `"قفل أول ثنتين بس"`), **Then** the pending wait resolves immediately with the owner's verbatim reply text and marks no interaction as pending.
2. **Given** an active task has a pending interaction wait, **When** any user whose identifier does not match `OWNER_USER_ID` attempts to reply or send `"cancel"`, **Then** the input is rejected/ignored and the pending wait remains active and unchanged.
3. **Given** an active task has a pending interaction wait, **When** the configured owner sends `"الغ"` or `"cancel"` (with any letter casing or surrounding whitespace), **Then** the pending wait terminates with a cancelled outcome so the waiting task aborts cleanly instead of executing write actions.
4. **Given** an active task has a pending interaction wait and no valid owner reply arrives within `INTERACTION_TIMEOUT_MS` (default 20 minutes), **When** the wait timer expires, **Then** the pending wait terminates with a timeout outcome and clears the pending interaction state so subsequent tasks are never blocked.
5. **Given** an active task has a pending interaction wait, **When** the task is cancelled externally (for example via a cancel command), **Then** the pending interaction wait aborts immediately without waiting for the timeout to expire.
6. **Given** no interaction wait is currently pending, **When** the system checks whether an owner reply can resolve a wait, **Then** it reports no active wait so the caller knows the owner's message is not answering a pending prompt.

---

### User Story 4 - Persistent Memory Store for Learned Context & Playbooks (Priority: P2)

Glia persistently remembers important server identifiers, learned playbooks, owner preferences, and facts across restarts so the owner does not have to repeat instructions, while also allowing the owner to list, search, update, or forget stored memories at any time.

**Why this priority**: Persistent memory enables general-purpose dynamic workflows without hardcoding domain logic, fulfilling the constitutional principle of zero hardcoded workflows.

**Independent Test**: Can be fully tested by saving memories across all four categories, updating an existing memory by key, searching by keyword, listing all or by category, deleting a memory, and verifying persistence across a fresh reopening of the local data store.

**Acceptance Scenarios**:

1. **Given** an empty memory store, **When** a new memory is saved with a unique key, category (`entity_id`, `playbook`, `preference`, or `fact`), and content, **Then** the memory is persisted with creation and update timestamps and can be retrieved afterward.
2. **Given** a memory already exists for key `"ticket_category_id"`, **When** a memory is saved with the same key and updated content, **Then** the existing record is updated in place (preserving uniqueness of the key and refreshing its update timestamp) rather than creating a duplicate entry.
3. **Given** multiple memories exist across different categories, **When** a keyword search is executed (optionally filtered by category), **Then** only matching memories (matching key or content, and category if supplied) are returned.
4. **Given** multiple memories exist, **When** the owner lists memories and then forgets a specific memory by its identifier, **Then** the deleted memory no longer appears in subsequent lists or searches, while remaining memories stay intact.
5. **Given** memories have been saved, **When** the application restarts and reconnects to the same local data store, **Then** all previously saved memories remain intact and searchable.

---

### User Story 5 - Task History Persistence & Token-Efficient Recent Context Lookup (Priority: P2)

Glia records each task's lifecycle, concise outcome summary, and compact referenced entity metadata so follow-up commands can understand recent context without dumping raw historical transcripts, while still supporting on-demand search across past tasks when needed.

**Why this priority**: Compact follow-up pointers and on-demand history lookup directly enforce the constitutional Token-Efficient Follow-Up Context principle while enabling natural multi-turn follow-ups.

**Independent Test**: Can be fully tested by creating tasks through their lifecycle states, storing concise summaries and compact entity references, retrieving the latest-task compact pointer, and searching historical tasks by keyword.

**Acceptance Scenarios**:

1. **Given** a task is created from an owner prompt with an approval requirement flag and optional target-server channel identifier, **When** the task progresses through its lifecycle (`queued` -> `running` -> `waiting_owner` -> `running` -> `completed`), **Then** each state transition is persisted accurately and the completion timestamp is recorded upon reaching a terminal state (`completed`, `cancelled`, or `failed`).
2. **Given** several tasks have completed with concise summaries and compact lists of referenced entities (channel/message identifiers and labels), **When** the compact latest-task pointer is requested for a new task run, **Then** only the single most recent task's identifier, status, concise summary, and compact entity references are returned—never bulk historical transcripts or unrelated prior tasks.
3. **Given** multiple historical tasks exist with distinct prompts, summaries, and entity references, **When** an on-demand task history search is performed with a keyword query and optional result limit, **Then** matching tasks are returned in most-recent-first order without exceeding the requested limit.
4. **Given** a task is invoked outside the locked target server, **When** the task record is created, **Then** its source channel identifier is stored as absent so no foreign server context is persisted.

---

### User Story 6 - Persistent Watcher Rule Management (Priority: P3)

The owner can create, list, pause, resume, and delete natural-language passive monitoring rules persisted across restarts so passive event monitoring knows which rules are active and the owner can manage them at any time.

**Why this priority**: Durable watcher rule management provides the storage foundation for passive monitoring and interactive pause/resume/delete controls in later phases while remaining completely self-contained and testable now.

**Independent Test**: Can be fully tested by creating multiple watcher rules, listing all rules versus active-only rules, toggling pause/resume on a rule, deleting a rule, and confirming state survives a store reopen.

**Acceptance Scenarios**:

1. **Given** the owner adds a new natural-language watcher rule, **When** the watcher is saved, **Then** it is persisted as active by default with creation and update timestamps and assigned a unique identifier.
2. **Given** three watchers exist and one is paused, **When** active watchers are listed for event evaluation, **Then** only the two active watchers are returned; **When** all watchers are listed for owner management, **Then** all three watchers are returned with their active/paused status.
3. **Given** an active watcher exists, **When** its active state is toggled, **Then** it becomes paused and its update timestamp refreshes; **When** toggled again, **Then** it resumes as active.
4. **Given** an existing watcher, **When** the owner deletes it by identifier, **Then** it is permanently removed and no longer appears in either active or full listings.

---

### Edge Cases

- **Unexpected process restart with in-flight tasks**: When the application starts up and finds task records still marked as `running`, `waiting_owner`, or `queued` from a prior crashed session, the system reconciles those stale non-terminal records cleanly (marking them as `failed` with a restart-interruption summary and completion timestamp) so the single-worker queue starts clean with no phantom active task.
- **Repeated startup initialization**: Initializing the local data store multiple times against an already-initialized store succeeds idempotently without duplicating storage structures or losing existing memories, tasks, or watchers.
- **Missing parent directory for local data store**: If the configured local data store path points inside a parent directory that does not yet exist, initialization creates the parent directory automatically before opening the store.
- **Blank or invalid memory / watcher inputs**: Saving a memory with an empty key, empty content, or unrecognized category—or saving a watcher with empty/whitespace-only rule text—is rejected with a clear validation error rather than persisting malformed records.
- **Deleting or toggling non-existent records**: Requesting deletion of a non-existent memory or watcher, cancelling a non-existent or already-terminal task, or toggling a non-existent watcher returns a clean "not found" / no-op outcome rather than throwing an unhandled error or corrupting state.
- **Concurrent interaction wait attempt**: Because only one task may execute at a time, attempting to open a second interaction wait while one is already pending is rejected explicitly to prevent clobbering or deadlocking the active wait.
- **Duplicate or late owner replies**: If the owner sends a second reply after a pending wait has already resolved, timed out, or been cancelled, the interaction bridge reports no active wait rather than throwing an error or corrupting future waits.
- **Empty or whitespace-only owner replies**: If the configured owner sends an empty or whitespace-only message while an interaction wait is pending, the reply is ignored and the pending wait remains active until a non-empty reply, cancellation keyword, external cancellation, or timeout occurs.
- **Exact vs. substring cancellation matching**: Only replies whose trimmed text matches `"الغ"` or `"cancel"` (case-insensitive for `"cancel"`) trigger cancellation; a longer instruction containing those words as part of a larger sentence (for example, `"cancel only the second one, approve the first"`) is treated as a normal plain-text reply so inline owner modifications are never misclassified as full cancellations.
- **Empty search queries and empty stores**: Searching memories or task history when the store is empty returns an empty result set; requesting the compact latest-task pointer when no tasks exist returns absent/none cleanly.
- **Invalid or malformed stored entity references**: Task entity references are validated on write (each entry requiring `type` in `channel` | `message` | `user` | `role`, a 17–20 digit numeric Discord snowflake `id`, a non-empty `label` up to 120 characters, optional snowflake `channelId` for message references, zero foreign guild IDs, and at most 50 entries per task; task summary at most 1,000 characters), rejecting invalid writes with a validation error; on read, absent or unexpectedly corrupted stored reference payloads degrade safely to an empty list without crashing.
- **Blank optional configuration values**: If an optional startup setting (`SQLITE_DB_PATH`, `INTERACTION_TIMEOUT_MS`, `COPILOT_CLI_PATH`, or `COPILOT_CLI_TIMEOUT_MS`) is present but empty or whitespace-only, startup trims it and applies its documented default; if a required setting is blank or multiple settings are invalid simultaneously, startup reports every missing or invalid setting name in a single failure diagnostic.
- **Late executor settlement after cancellation**: If an active task executor finishes normally or throws an error after cancellation has already been triggered for that task, the queue ignores the late outcome and preserves the task's `cancelled` terminal status.

## Requirements *(mandatory)*

### Functional Requirements

#### Startup Configuration & Secret Hygiene

- **FR-001**: System MUST validate all startup configuration settings before initializing operational components, trimming leading and trailing whitespace, requiring non-empty values for `BOT_TOKEN`, `BOT_CLIENT_ID`, `USER_TOKEN`, `OWNER_USER_ID`, and `TARGET_GUILD_ID`, and aggregating all missing or invalid setting names into a single startup failure message.
- **FR-002**: System MUST validate that `BOT_CLIENT_ID`, `OWNER_USER_ID`, and `TARGET_GUILD_ID` conform to valid numeric Discord snowflake identifier format (digits only, 17–20 digits) and that `INTERACTION_TIMEOUT_MS` and `COPILOT_CLI_TIMEOUT_MS` consist strictly of base-10 digits representing strictly positive safe integers (`> 0`).
- **FR-003**: System MUST apply deterministic defaults for optional configuration settings when omitted or blank/whitespace-only: `SQLITE_DB_PATH` defaulting to `./data/glia.db`, `INTERACTION_TIMEOUT_MS` defaulting to `1200000` (20 minutes), `COPILOT_CLI_PATH` defaulting to `copilot`, and `COPILOT_CLI_TIMEOUT_MS` defaulting to `300000` (5 minutes).
- **FR-004**: System MUST ensure secret configuration values (`BOT_TOKEN` and `USER_TOKEN`) are never included in validation errors, thrown exceptions, diagnostic logs, or serialized output.

#### Durable Local Persistence & Schema Lifecycle

- **FR-005**: System MUST persist memories, tasks, and watchers in a local durable data store configured for crash-resilient storage and safe concurrent reads alongside writes, creating parent directories automatically when needed.
- **FR-006**: System MUST apply schema initialization and migrations idempotently on startup so repeated startups preserve all existing records without error.
- **FR-007**: System MUST provide clean graceful shutdown and lifecycle closing of the local data store (stopping new queue admissions, cancelling any active/waiting task and pending interaction wait, marking remaining unstarted queued tasks as `cancelled`, awaiting active executor settlement, and closing storage cleanly) and reconcile any stale non-terminal task records left behind by an unexpected prior crash on startup so queue execution never deadlocks.

#### Persistent Memory Management

- **FR-008**: System MUST allow saving a memory entry with a unique `key`, a `category` restricted strictly to `entity_id`, `playbook`, `preference`, or `fact`, and non-empty `content`, automatically recording creation and update timestamps.
- **FR-009**: System MUST upsert by `key` when saving a memory: if a memory with the same `key` already exists, its `category`, `content`, and update timestamp MUST be updated in place while preserving its identifier and creation timestamp.
- **FR-010**: System MUST support searching memories by keyword query across `key` and `content` (case-insensitive substring match), with optional filtering by `category`, ordered by last-updated timestamp descending then unique numeric identifier descending.
- **FR-011**: System MUST support listing all memories (or memories filtered by `category`) ordered deterministically by last-updated timestamp descending then unique numeric identifier descending.
- **FR-012**: System MUST support deleting a memory by unique identifier or by `key`, indicating whether an entry was deleted.

#### Task Lifecycle Persistence & Token-Efficient Context Lookup

- **FR-013**: System MUST persist tasks with their original prompt, `need_approval` flag (default false), optional `source_channel_id`, lifecycle status (`queued`, `running`, `waiting_owner`, `completed`, `cancelled`, or `failed`), optional concise summary (max 1,000 characters), optional compact structured entity references (at most 50 entries, each containing `type` in `channel` | `message` | `user` | `role`, a 17–20 digit numeric Discord snowflake `id`, a non-empty `label` up to 120 characters, and optional 17–20 digit snowflake `channelId` for message references, with no foreign guild identifiers), creation timestamp, and completion timestamp.
- **FR-014**: System MUST enforce the task status transition matrix (`queued` → `running` | `cancelled` | `failed` [startup crash reconciliation only]; `running` → `waiting_owner` | `completed` | `cancelled` | `failed`; `waiting_owner` → `running` | `cancelled` | `failed`), permit multiple `running` ↔ `waiting_owner` cycles within a single task, reject any transition out of a terminal status (`completed`, `cancelled`, or `failed`), and automatically record the completion timestamp whenever a task enters a terminal status.
- **FR-015**: System MUST provide a compact latest-task pointer query returning only the single most recent terminal task's (`completed`, `cancelled`, or `failed`) identifier, status, concise summary, and compact entity references (omitting full historical prompts, multi-task dumps, and all non-terminal `queued`/`running`/`waiting_owner` tasks), ordered by completion timestamp descending then unique numeric identifier descending, supporting optional exclusion of a task identifier, and returning none when no eligible terminal task exists.
- **FR-016**: System MUST provide on-demand task history search matching a keyword query across task prompts, summaries, and entity references in most-recent-first order (creation timestamp descending, then unique numeric identifier descending) with a configurable result limit (defaulting to a bounded count such as 10), as well as retrieval of a single task by identifier.
- **FR-017**: System MUST validate that any supplied `source_channel_id` conforms to valid numeric Discord snowflake format (17–20 digits) and MUST omit `source_channel_id` (storing it as absent) whenever a task is created without a validated target-server channel context so foreign server identifiers are never stored.

#### Watcher Rule Management

- **FR-018**: System MUST allow creating a watcher rule with non-empty natural-language rule text, defaulting to active (`is_active = true`) with creation and update timestamps.
- **FR-019**: System MUST support retrieving a single watcher by identifier, listing active watchers only, and listing all watchers regardless of active state in deterministic creation order (unique numeric identifier ascending) so list ordering remains stable when individual watchers are paused or resumed.
- **FR-020**: System MUST support toggling a watcher's active state between active and paused (as well as setting active/paused explicitly), updating its modification timestamp and returning the updated watcher (or not-found when absent).
- **FR-021**: System MUST support deleting a watcher by identifier, indicating whether a watcher was removed.

#### Single-Worker Sequential Task Queue

- **FR-022**: System MUST execute enqueued tasks strictly sequentially through a single worker in FIFO order so that at most one task is active (`running` or `waiting_owner`) at any time.
- **FR-023**: System MUST track the currently active task and all queued tasks, exposing a read-only inspection snapshot reporting the active task (if any), its status, the total queued count, and the ordered list of queued tasks.
- **FR-024**: System MUST synchronize task lifecycle transitions with the persistent task store as tasks are enqueued (`queued`), started (`running`), paused for owner input (`waiting_owner`), resumed (`running`), and finalized (`completed`, `cancelled`, or `failed`).
- **FR-025**: System MUST support cancelling the currently active or waiting task by immediately delivering a cancellation signal to the active task executor and aborting any active owner-interaction wait, awaiting the cancelled executor's settlement before starting the next queued task (preserving strict single-worker concurrency), persisting `cancelled` as its final status (preventing late returns or errors from overwriting `cancelled`), and advancing to the next queued task; when no task is active or matching, cancellation MUST return a clean not-found/no-op outcome without error.
- **FR-026**: System MUST support cancelling a specific queued task by identifier before it begins executing, removing it from the FIFO queue and marking it `cancelled` without interrupting the currently active task.
- **FR-027**: System MUST isolate task execution errors so that if an active task fails or is cancelled, the active slot is always released and the next queued task begins execution cleanly.

#### Owner-Only Interactive Pause/Resume Bridge

- **FR-028**: System MUST provide an interaction wait mechanism supporting both clarifying questions (`ask_owner`) and approval gates (`need-approval`) that pauses the active task until resolved, cancelled, or timed out, while exposing whether a wait is currently pending and for which task/mode.
- **FR-029**: System MUST enforce Strict Owner Lock on interaction resolution: only replies accompanied by a sender identifier strictly equal to `OWNER_USER_ID` MUST be accepted; replies from any other sender MUST be ignored/rejected without affecting the pending wait.
- **FR-030**: System MUST accept valid owner plain-text replies regardless of which private DM channel delivered them (Bot DM or User Account DM), routing both into the same pending interaction wait.
- **FR-031**: System MUST treat an owner reply whose trimmed text equals `"الغ"` or equals `"cancel"` (case-insensitive) as an explicit cancellation signal that terminates the pending interaction wait with a cancelled outcome.
- **FR-032**: System MUST resolve the pending interaction wait with the owner's verbatim plain-text message for any other non-empty owner reply, enabling direct answers, confirmations, and inline action modifications.
- **FR-033**: System MUST enforce the configured interaction wait timeout (`INTERACTION_TIMEOUT_MS`, default 20 minutes / 1,200,000 ms), automatically expiring the pending wait with a timeout outcome and clearing pending state when the timer elapses; when a task terminates due to an interaction timeout, its final persisted status MUST be `failed` with a clear timeout summary (distinct from explicit owner `cancelled`).
- **FR-034**: System MUST allow immediate external cancellation of a pending interaction wait (such as when the owner cancels the active task via the queue) and MUST clear the pending timer and state on every resolution path (replied, cancelled, or timed out) to prevent resource leaks or stale waits.

#### Constitutional Out-of-Scope Enforcement

- **FR-035**: Phase 1 data models, configuration schemas, queue controls, and interaction flows MUST strictly exclude all 13 constitutional Permanent Out-of-Scope capabilities—specifically including: no incremental message watermarks or cursors on tasks or watchers (#1), no scheduled prompts or recurring cron jobs in the queue or persistent store (#2), no transcript export/backup storage (#3), no multi-speed pacing configuration flags (#4), no multi-guild target lists (#5), no embed/component payloads or interactive approval button states (#6, #7), no public channel feedback states (#8), no saved command macros or prompt aliases (#9), no reply-to-act watcher alert state (#10), no automated account health/disconnect/token-expiry alert mechanisms (#11), no attachment/image vision metadata storage (#12), and no compiled pre-filter rule engine fields on watchers (#13).

### Key Entities *(include if feature involves data)*

- **Runtime Configuration**: Validated, immutable startup configuration holding required credentials (`BOT_TOKEN`, `USER_TOKEN`), identity locks (`BOT_CLIENT_ID`, `OWNER_USER_ID`, `TARGET_GUILD_ID`), local persistence path (`SQLITE_DB_PATH`), interaction wait timeout (`INTERACTION_TIMEOUT_MS`), and assistant execution settings (`COPILOT_CLI_PATH`, `COPILOT_CLI_TIMEOUT_MS`).
- **Memory**: A durable learned fact or convention consisting of a unique numeric identifier, unique `key`, `category` (`entity_id`, `playbook`, `preference`, or `fact`), text `content`, creation timestamp, and last-updated timestamp.
- **Task**: A unit of owner-requested work consisting of a unique numeric identifier, `prompt`, `need_approval` flag, optional validated target-server snowflake `source_channel_id`, lifecycle `status` (`queued`, `running`, `waiting_owner`, `completed`, `cancelled`, `failed`), optional concise `summary` (max 1,000 characters), optional compact structured entity references (up to 50 entries with `type`, snowflake `id`, concise `label` up to 120 characters, and optional snowflake `channelId`), creation timestamp, and optional completion timestamp.
- **Compact Task Pointer**: A minimal, token-efficient projection of the most recent terminal Task (`completed`, `cancelled`, or `failed`) containing only its task identifier, status, concise summary, and compact entity references.
- **Watcher**: A durable passive monitoring rule consisting of a unique numeric identifier, natural-language `rule_text`, active/paused status (`is_active`), creation timestamp, and last-updated timestamp.
- **Queue Snapshot**: A point-in-time read-only view of the sequential task queue containing the currently active task (if any), its execution state, the number of pending tasks, and the ordered list of queued tasks.
- **Pending Interaction**: An active pause state owned by the currently executing task capturing the task identifier, interaction mode (`ask_owner` or `need-approval`), prompt context, expiration deadline, and resolution outcome (`replied` with verbatim owner text, `cancelled`, or `timed_out`).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of invalid or incomplete startup configurations fail fast before any operational component starts, with 0 occurrences of secret credential values (`BOT_TOKEN` or `USER_TOKEN`) appearing in error outputs or logs.
- **SC-002**: 100% of persisted memories, tasks, and watchers survive process restarts without data loss, and repeated startup initialization against an existing data store succeeds with zero errors or duplicate records.
- **SC-003**: Under any burst of simultaneously submitted tasks, maximum concurrent task execution is strictly 1 and execution order matches submission order 100% of the time.
- **SC-004**: Cancelling an active, waiting, or queued task transitions the task to `cancelled` and unblocks subsequent queued work within 100 milliseconds of the cancellation signal, without waiting for the interaction timeout.
- **SC-005**: 100% of interaction replies from senders other than `OWNER_USER_ID` are rejected without altering pending wait state, while 100% of valid owner replies from either DM channel resolve the pending wait immediately with the exact reply or cancellation outcome.
- **SC-006**: The compact latest-task pointer returns only the single most recent task's bounded summary and entity references (never multi-task dumps or raw transcripts), and on-demand memory and task history searches return accurate results for datasets of 1,000+ records in under 50 milliseconds.
- **SC-007**: Zero of the 13 constitutional Permanent Out-of-Scope capabilities exist in the configuration schema, persisted data structures, queue behavior, or interaction bridge.

## Assumptions

- **Single-instance deployment**: Glia runs as a single local process against a single local persistent data file; multi-node distributed locking or multi-tenant isolation is out of scope.
- **Phase 1 boundary**: Phase 1 delivers the foundational configuration validation, persistent repositories, sequential single-worker task queue, and owner interaction pause/resume bridge. Actual Discord Bot / User Account network clients, pacing middleware, local MCP server, GitHub Copilot CLI invocation, and passive Discord event listeners are implemented in Phases 2–4 and will consume Phase 1's interfaces.
- **Stale in-flight task recovery**: Because Phase 1 operates an in-memory worker loop backed by persistent task records, any task left in `queued`, `running`, or `waiting_owner` after an unexpected process termination is automatically reconciled to `failed` on the next startup rather than auto-replaying potentially side-effecting Discord actions.
- **Cancellation keyword precision**: Trimmed exact match on `"الغ"` or case-insensitive `"cancel"` triggers cancellation so that natural multi-word owner instructions containing those words as modifiers are passed through verbatim to the assistant.
- **Compact latest-task pointer selection**: When selecting the latest task pointer for a newly starting task, the pointer targets strictly the most recent terminal task (`completed`, `cancelled`, or `failed`, ordered by completion timestamp descending then unique numeric identifier descending) excluding the supplied active task identifier, so a newly starting task never points to itself or to an unstarted `queued` task behind it.
- **Timestamp format**: All persisted timestamps use consistent UTC ISO-8601 strings to ensure unambiguous ordering and human readability across environments.
- **Bounded search defaults**: On-demand task history and memory searches apply sensible default limits (for example, up to 10 results for task history unless overridden by the caller) to preserve token efficiency.
