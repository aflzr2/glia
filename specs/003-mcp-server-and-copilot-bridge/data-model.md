# Phase 1 Data Model: Atomic Server Operations, Local MCP Server, System Prompt Wrapper, and Headless Copilot CLI Runner

**Feature Branch**: `003-mcp-server-and-copilot-bridge`  
**Date**: 2026-12-31  
**Spec**: [spec.md](./spec.md)

> **Persistence Scope**: Phase 3 introduces **zero new SQLite tables or schema migrations**. Persistent storage reuses Phase 1's `memories` (`MemoryRepository`) and `tasks` (`TaskRepository`) tables verbatim, and metadata caching reuses Phase 2's in-memory `PacingMiddleware` TTL cache.

---

## 1. Shared Constants & Bounds (`src/types/phase3.ts`)

| Constant | Value | Purpose / Source |
| --- | --- | --- |
| `SERVER_READ_DEFAULT_LIMIT` | `25` | Default message count for `server_read_messages` (FR-004) |
| `SERVER_READ_MAX_LIMIT` | `100` | Hard upper cap for `server_read_messages` (FR-004) |
| `SERVER_SEARCH_DEFAULT_LIMIT` | `25` | Default result count for `server_search_messages` (FR-005) |
| `SERVER_SEARCH_MAX_LIMIT` | `100` | Hard upper cap for `server_search_messages` (FR-005) |
| `SERVER_DELETE_MAX_COUNT` | `50` | Hard per-call cap for `server_delete_messages` (FR-008) |
| `MEMORY_TOOL_DEFAULT_LIMIT` | `20` | Default limit for `memory_search` / `memory_list` (FR-016) |
| `MEMORY_TOOL_MAX_LIMIT` | `100` | Hard cap for `memory_search` / `memory_list` |
| `TASK_HISTORY_DEFAULT_LIMIT` | `10` | Default limit for `search_task_history` (FR-017) |
| `TASK_HISTORY_MAX_LIMIT` | `50` | Hard cap for `search_task_history` |
| `MAX_COLLECTED_ENTITY_REFS` | `25` | Max deduplicated `TaskEntityRef` entries auto-collected per run (FR-025) |
| `DEFAULT_PROCESS_KILL_GRACE_MS` | `3_000` | Grace window between `SIGTERM` and `SIGKILL` on timeout/cancel (FR-027) |
| `GLIA_MCP_SERVER_NAME` | `'glia'` | Registered MCP server identifier used in `--additional-mcp-config` & `--allow-tool=glia` |
| `GLIA_MCP_SERVER_VERSION` | `'0.4.0'` | Phase 3 MCP server implementation version |
| `READ_ONLY_SERVER_TOOLS` | 5 tool names | `server_list_channels`, `server_read_messages`, `server_search_messages`, `server_get_channel_info`, `server_get_member_info` |
| `MUTATING_SERVER_TOOLS` | 10 tool names | `server_send_message`, `server_reply_message`, `server_edit_message`, `server_delete_messages`, `server_add_reaction`, `server_click_button`, `server_select_menu`, `server_send_slash_command`, `server_manage_channel`, `server_manage_roles` |

---

## 2. Core Entities & Validation Rules

### 2.1 Atomic Server Operation Classification

| Classification | Tool Names | Allowed Pre-Approval (`needApproval: true`) | Requires `PlainTextGuard` | Invalidates Channel Cache |
| --- | --- | --- | --- | --- |
| `read_only` (5) | `server_list_channels`, `server_read_messages`, `server_search_messages`, `server_get_channel_info`, `server_get_member_info` | **Yes** | No (read-only; text-only output) | No (`server_list_channels` reads TTL cache) |
| `mutating` (10) | `server_send_message`, `server_reply_message`, `server_edit_message` | **No** (blocked until approved) | **Yes** (plain text 1–2,000 chars only; explicitly rejects `attachments`, embeds, components, stickers, polls) | No |
| `mutating` (10) | `server_delete_messages`, `server_add_reaction`, `server_click_button`, `server_select_menu`, `server_send_slash_command`, `server_manage_roles` | **No** (blocked until approved) | No (non-text interaction/role/delete) | No |
| `mutating` (10) | `server_manage_channel` | **No** (blocked until approved) | No | **Yes** (invalidates channel-list TTL cache keys immediately on success) |

All 15 operations:
- MUST validate target guild (and channel/parent-category owning guild) via `SingleGuildGuard` (`TARGET_GUILD_ID`) before any remote Discord call.
- MUST check `SelfbotClient.assertReady()` before scheduling remote work.
- MUST execute remote Discord calls exclusively through `PacingMiddleware` (`1,000–2,000` ms fixed randomized pacing + HTTP `429` `Retry-After` backoff).

### 2.2 `ChannelSummary` & `ChannelInfo`

- **Fields (`ChannelSummary`)**:
  - `id: string` — 17–20 digit snowflake
  - `guildId: string` — guaranteed equal to `TARGET_GUILD_ID`
  - `name: string`
  - `type: string` — normalized channel type (e.g. `'text' | 'category' | 'voice' | 'announcement' | 'forum' | 'public_thread' | 'private_thread' | 'announcement_thread' | 'unknown'`)
  - `parentId: string | null`
  - `position: number | null`
  - `topic: string | null`
  - `archived: boolean | null` (threads only)
  - `locked: boolean | null` (threads only)
  - `url: string` — `https://discord.com/channels/<guildId>/<id>`
- **Extended Fields (`ChannelInfo`)**: includes `ChannelSummary` plus `parentName: string | null`, `nsfw: boolean | null`, `memberCount: number | null`, `messageCount: number | null`, `createdAt: string | null`.

### 2.3 `MessageSnapshot` (Strictly Text-Only)

- **Fields**:
  - `id: string` — message snowflake
  - `channelId: string` — channel snowflake
  - `guildId: string` — `TARGET_GUILD_ID`
  - `url: string` — `https://discord.com/channels/<guildId>/<channelId>/<id>`
  - `timestamp: string` — ISO 8601 creation timestamp
  - `editedTimestamp: string | null`
  - `author: MessageAuthorSnapshot` — `{ id: string, username: string, displayName: string, bot: boolean }`
  - `content: string` — plain-text message content (may be empty string if bot embed-only)
  - `embeds: readonly EmbedSummary[]` — text-only summary of existing embeds: `{ title: string | null, description: string | null, url: string | null, footer: string | null, fields: readonly { name: string, value: string }[] }` (zero image downloading/OCR)
  - `components: readonly MessageComponentMetadata[]`:
    - `ButtonComponentMetadata`: `{ type: 'button', rowIndex: number, componentIndex: number, customId: string | null, label: string | null, style: string, disabled: boolean, url: string | null }`
    - `SelectMenuComponentMetadata`: `{ type: 'select_menu', menuType: string, rowIndex: number, componentIndex: number, customId: string, placeholder: string | null, minValues: number, maxValues: number, disabled: boolean, options: readonly { label: string, value: string, description: string | null, default: boolean }[] }`
  - `attachmentCount: number` — non-negative integer
  - `attachments: readonly AttachmentMetadata[]` — strictly non-content metadata `{ filename: string, contentType: string | null, sizeBytes: number | null }` (NO download, NO URL fetch, NO image/vision inspection; Constitutional Permanent Out-of-Scope #12)

### 2.4 `MemberInfo`

- **Fields**:
  - `userId: string` — snowflake
  - `guildId: string` — `TARGET_GUILD_ID`
  - `username: string`
  - `displayName: string`
  - `nickname: string | null`
  - `bot: boolean`
  - `joinedAt: string | null` — ISO 8601
  - `roles: readonly { id: string, name: string }[]`

### 2.5 `TaskApprovalGateState` (Per-Task Fail-Closed State Machine)

```mermaid
stateDiagram-v2
    [*] --> not_required : task.needApproval == false
    [*] --> required : task.needApproval == true
    required --> required : ask_owner(mode="ask_owner" or omitted)
    required --> approved : ask_owner(mode="need-approval") -> replied
    required --> blocked : ask_owner(mode="need-approval") -> cancelled | timed_out
    approved --> blocked : ask_owner(mode="need-approval") -> cancelled | timed_out
    blocked --> blocked : latched permanently (cannot reopen)
    approved --> [*] : task session closed
    blocked --> [*] : task session closed
    not_required --> [*] : task session closed
```

- **Invariants**:
  - Instantiated strictly per task inside `ToolExecutionContext`; zero state shared or inherited across tasks.
  - Only `not_required` and `approved` allow the 10 `MUTATING_SERVER_TOOLS`.
  - Both `required` and `blocked` reject every mutating `server_*` tool with `ApprovalRequiredError`.
  - Once `blocked`, no subsequent `ask_owner` call (regardless of `mode` or reply) can transition back to `approved`.
  - On `not_required` tasks, calling `ask_owner(mode: 'need-approval')` is permitted and executes the normal Arabic plain-text DM pause/resume flow without altering the gate.

### 2.6 `ToolExecutionContext` & `EntityRefCollector`

- **Fields**:
  - `readonly task: TaskRecord` — active task (`id`, `prompt`, `needApproval`, `sourceChannelId`, `status`)
  - `readonly signal: AbortSignal` — task cancellation signal from `TaskQueue`
  - `readonly approvalGate: TaskApprovalGate` — per-task fail-closed gate
  - `readonly entityRefs: EntityRefCollector` — deduplicated bounded collector (`<= 25` entries)
  - `ownerNotified: boolean` — starts `false`; flips to `true` only after `dm_owner` confirms delivery
  - `waitForOwner(params: TaskWaitParams): Promise<InteractionOutcome>` — delegated from `TaskQueue`, wrapped with runner timer pause/resume hooks (`onOwnerWaitStart` / `onOwnerWaitEnd`)
  - `closed: boolean` — flipped to `true` on session teardown so any late tool call fails immediately with `McpSessionError('session_closed')`
- **`EntityRefCollector` Rules** (compatible with Phase 1 `TaskRepository.entityRefSchema`):
  - Deduplication key: `${ref.type}:${ref.id}`.
  - Allowed `type`: `'channel' | 'message' | 'user' | 'role'`.
  - `id`: validated against `DISCORD_SNOWFLAKE_REGEX` (silently skipped if invalid).
  - `label`: trimmed, non-empty, truncated to `<= 120` chars (falls back to `${type}:${id}` if empty).
  - `channelId`: included **only** when `type === 'message'` and valid snowflake; stripped/omitted for non-message types.
  - Cap: `MAX_COLLECTED_ENTITY_REFS = 25`; once at 25 unique keys, updates to existing keys are allowed (to enrich labels) while new keys beyond 25 are ignored.

### 2.7 `WrappedPromptPayload`

- **Fields**:
  - `readonly systemInstructions: string` — mandatory wrapper containing Dual-Language Rule, Stealth/DM-Only Feedback Rule, Owner `<@OWNER_USER_ID>`, Target Guild `TARGET_GUILD_ID`, approval workflow rules, dynamic memory instructions, compact latest-task pointer (ONLY `taskId` + `status`, never raw transcripts or prior summaries), and optional `sourceChannelId` + clickable channel link.
  - `readonly userPrompt: string` — trimmed owner task prompt.
  - `readonly combinedPrompt: string` — complete prompt passed to headless Copilot CLI (`-p`).
  - `readonly metadata: { readonly needApproval: boolean, readonly hasLatestTaskPointer: boolean, readonly latestTaskId: number | null, readonly sourceChannelId: string | null }`

### 2.8 `HeadlessRunOutcome`

- **Fields**:
  - `readonly status: 'completed' | 'cancelled' | 'failed'` (directly compatible with Phase 1 `TerminalTaskStatus` / `TaskExecutionResult`)
  - `readonly summary: string` — secret-redacted concise outcome summary (never contains `BOT_TOKEN` or `USER_TOKEN`)
  - `readonly entityRefs: readonly TaskEntityRef[]` — snapshot from `EntityRefCollector` (`0..25` deduplicated entries)
  - `readonly ownerNotified: boolean` — `true` iff `dm_owner` successfully delivered at least one DM during this run
  - `readonly exitCode: number | null` — child process exit code (or `null` if terminated by signal/spawn failure)
  - `readonly timedOut: boolean` — `true` if terminated due to `COPILOT_CLI_TIMEOUT_MS`

---

## 3. Typed Error Catalog (`src/types/phase3.ts`)

| Error Class | Code / Fields | When Thrown |
| --- | --- | --- |
| `ServerActionError` | `code`: `'channel_not_found' \| 'message_not_found' \| 'member_not_found' \| 'role_not_found' \| 'not_message_author' \| 'component_not_found' \| 'component_disabled' \| 'invalid_select_values' \| 'slash_command_failed' \| 'channel_manage_failed' \| 'role_manage_failed' \| 'transport_error'`; `operation: string` | Action-level validation, Discord resource lookup, component state, permission, or sanitized remote error in `ServerActions` |
| `ApprovalRequiredError` | `code: 'approval_required' \| 'approval_blocked'`; `toolName: string`; `gateState: 'required' \| 'blocked'` | Mutating `server_*` tool invoked before approval (`required` -> `approval_required`) or after approval cancellation/timeout (`blocked` -> `approval_blocked`), or `ask_owner(mode: 'need-approval')` invoked while latched `'blocked'` |
| `McpSessionError` | `code`: `'no_active_session' \| 'session_closed' \| 'task_cancelled' \| 'unauthorized_session'` | MCP tool invoked with no active task binding, after session teardown, after task cancellation (mutating tools), or with invalid loopback `X-Glia-Session` header |
| `CopilotRunnerError` | `code`: `'spawn_failed' \| 'timeout' \| 'non_zero_exit' \| 'cancelled' \| 'mcp_bridge_failed'`; `exitCode?: number \| null`; `signal?: NodeJS.Signals \| null` | Headless Copilot CLI bridge/spawn/timeout/exit failure (always secret-redacted before surfacing) |

Reused Phase 1 & Phase 2 errors (never swallowed silently; mapped to clean sanitized MCP tool errors with `isError: true`):
- `ValidationError`, `InteractionAlreadyPendingError`, `TaskNotFoundError` (`src/types/phase1.ts`)
- `SingleGuildGuardError`, `PlainTextGuardError`, `PacingAbortedError`, `PacingRateLimitError`, `OwnerLockError`, `OwnerDmDeliveryError`, `UserAccountNotReadyError` (`src/types/phase2.ts`)

---

## 4. Constitutional Permanent Out-of-Scope Audit (All 13 Items)

| # | Forbidden Capability | Phase 3 Audit Verification |
| --- | --- | --- |
| 1 | Incremental "new messages only" watermark/cursor tracking | **ABSENT**: `server_read_messages` supports stateless Discord pagination anchors (`before`/`after`/`around`) only; zero persisted cursor/watermark state. |
| 2 | Scheduled prompts or recurring cron jobs | **ABSENT**: Zero timers/schedulers/cron mechanisms for prompt execution. |
| 3 | Pre-close channel transcript export/backup files | **ABSENT**: Zero transcript dump/export tools in the 23-tool catalog. |
| 4 | Multi-speed pacing profiles or pacing bypass flags | **ABSENT**: All 15 `server_*` operations route exclusively through Phase 2's fixed `1,000–2,000` ms `PacingMiddleware`. |
| 5 | Multi-server or cross-guild execution | **ABSENT**: Every `server_*` operation enforces `SingleGuildGuard` on `TARGET_GUILD_ID` (including resolving channel/parent category guild IDs). |
| 6 | Sending Discord embeds or buttons/components from User Account | **ABSENT**: `server_send_message`, `server_reply_message`, and `server_edit_message` enforce `PlainTextGuard` (plain text only); `dm_owner`/`ask_owner` enforce plain text via `OwnerDmSender`. |
| 7 | Interactive approval buttons (`✅`/`❌`) on approval messages | **ABSENT**: `ask_owner` sends strictly plain-text Arabic DMs via `OwnerDmSender` and resolves on plain-text DM replies. |
| 8 | Public AI feedback, summaries, status, or error notices in server channels | **ABSENT**: System prompt wrapper forbids server meta-commentary; runner never posts to server channels; all feedback routes via Owner DM. |
| 9 | Saved command macros or prompt aliases | **ABSENT**: Zero macro/alias registries or parsers. |
| 10 | Reply-to-act watcher hooks | **ABSENT**: No watcher or reply-to-act listeners in Phase 3. |
| 11 | Automated account health, disconnect, or token-expiry DM alerts | **ABSENT**: Not-ready errors return structured tool errors only; zero automated health DMs. |
| 12 | Image or attachment vision analysis | **ABSENT**: `server_read_messages` and `server_search_messages` are strictly text-only (at most non-content attachment count and filenames; zero downloads or vision calls). |
| 13 | Complex AI-compiled zero-token pre-filter rule engine for `/watch` | **ABSENT**: No watcher pre-filter compiler exists in Phase 3. |
