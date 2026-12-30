# Contract: Local MCP Server & 23 Tool Registrations

**Modules**: `src/mcp/mcpServer.ts`, `src/mcp/tools/serverTools.ts`, `src/mcp/tools/ownerTools.ts`, `src/mcp/tools/memoryTools.ts`, `src/mcp/tools/contextTools.ts`  
**Feature Branch**: `003-mcp-server-and-copilot-bridge`  
**Related Requirements**: FR-012 through FR-021, FR-025, FR-028, FR-029

---

## 1. `GliaMcpServer` Lifecycle & Session Binding (`src/mcp/mcpServer.ts`)

```ts
export interface GliaMcpServerDependencies {
  readonly targetGuildId: string;
  readonly ownerUserId: string;
  readonly serverActions: ServerActions;
  readonly ownerDmSender: OwnerDmSender;
  readonly memoryRepository: MemoryRepository;
  readonly taskRepository: TaskRepository;
  readonly secretsToRedact?: readonly string[];
}

export interface BindTaskSessionInput {
  readonly executionContext: TaskExecutionContext;
  readonly onOwnerWaitStart?: () => void;
  readonly onOwnerWaitEnd?: () => void;
}

export interface ActiveMcpSessionHandle {
  readonly sessionId: string;
  readonly taskId: number;
  getOutcomeSnapshot(): {
    readonly entityRefs: readonly TaskEntityRef[];
    readonly ownerNotified: boolean;
    readonly approvalState: TaskApprovalGateState;
  };
  close(): void;
}

export interface LocalHttpBridgeHandle {
  readonly url: string;              // strictly http://127.0.0.1:<ephemeralPort>/mcp
  readonly sessionHeaderName: 'X-Glia-Session';
  readonly sessionToken: string;     // 32-byte random hex token
  readonly port: number;
  close(): Promise<void>;
}
```

### Core Methods on `GliaMcpServer`
- `bindSession(input: BindTaskSessionInput): ActiveMcpSessionHandle`
  - Creates a fresh `ToolExecutionContext` with a fresh `TaskApprovalGate(task.needApproval)`, fresh `EntityRefCollector(25)`, and `ownerNotified = false`.
  - Rejects if another session is currently active (single active task invariant).
  - Calling `handle.close()` (idempotent) marks the context closed and clears the active binding immediately.
- `connectTransport(transport: Transport): Promise<void>`
  - Instantiates a fresh `@modelcontextprotocol/sdk` `McpServer` (registering all 23 tools bound to `GliaMcpServer`'s shared `executeTool()` dispatcher and active task session), connects it to the provided `Transport`, and tracks it for clean shutdown in `close()` (primary path for `InMemoryTransport.createLinkedPair()` in integration tests, avoiding `@modelcontextprotocol/sdk`'s single-transport-per-`McpServer` restriction).
- `startLocalHttpBridge(): Promise<LocalHttpBridgeHandle>`
  - Starts a `node:http` server strictly bound to `127.0.0.1` on port `0` (`server.listen(0, '127.0.0.1')`).
  - Serves `/mcp` using `StreamableHTTPServerTransport` (stateless per-request fresh `StreamableHTTPServerTransport({ sessionIdGenerator: undefined })` + fresh `McpServer` bound to the shared `GliaMcpServer` dispatcher, or tracked per-session instances, so sequential tasks and multiple HTTP requests never hit `@modelcontextprotocol/sdk`'s `'Already connected to a transport'` restriction).
  - On every HTTP request:
    1. Rejects non-`/mcp` paths with HTTP `404`.
    2. Verifies `X-Glia-Session` header matches the bridge's `sessionToken` via `crypto.timingSafeEqual` (HTTP `401` on mismatch/missing).
    3. Verifies an active non-closed task session is currently bound (HTTP `403` / JSON-RPC error when unbound or closed).
  - `bridge.close()` closes all tracked `StreamableHTTPServerTransport` / `McpServer` instances and closes the `http.Server` cleanly.
- `close(): Promise<void>` — closes active session, HTTP bridge (if open), and all tracked `McpServer` / transport instances.

---

## 2. Structural Guards Executed Inside `GliaMcpServer` Tool Wrapper

Every tool handler executes inside a centralized `executeTool(toolName, category, handler)` wrapper:

1. **Session Guard**: If no session is bound (`no_active_session`) or `session.closed === true` (`session_closed`), immediately return sanitized MCP tool error (`isError: true`) without invoking any dependency.
2. **Cancellation Guard (Mutating `server_*` tools)**: If `category === 'server_mutating'` and `session.signal.aborted === true`, immediately return sanitized `McpSessionError('task_cancelled')` (`isError: true`).
3. **Structural `need-approval` Gate (Mutating `server_*` tools)**:
   - If `category === 'server_mutating'`: call `session.approvalGate.assertMutationAllowed(toolName)`.
   - If gate state is `'required'` -> returns `ApprovalRequiredError` (`isError: true`, clear message instructing the assistant to call `ask_owner` with `mode: "need-approval"` first).
   - If gate state is `'blocked'` -> returns `ApprovalRequiredError` (`isError: true`, stating approval was cancelled or timed out and mutations are permanently blocked for this task).
4. **Error Sanitization**:
   - Any thrown error is redacted via `sanitizeErrorWithSecrets(error, secretsToRedact)` and returned as a structured JSON MCP tool error payload `{ ok: false, error: { name, code?, message } }` with `isError: true` (never crashing the MCP server and never leaking `BOT_TOKEN` or `USER_TOKEN`).
5. **Automatic `entityRefs` Collection**:
   - On successful `server_*` tool completion, the wrapper records structured `TaskEntityRef` entries (`channel`, `message` with `channelId`, `user`, `role`) into `session.entityRefs` (deduplicated, capped at 25).

---

## 3. Unified 23-Tool Catalog & Schemas

### Group A: 15 Atomic Server Tools (`src/mcp/tools/serverTools.ts`)

> **Mandatory Description Prefix/Suffix (FR-013)**: EVERY `server_*` tool description MUST explicitly include:
> - Single-Guild Lock: locked exclusively to `TARGET_GUILD_ID` (`${targetGuildId}`).
> - Mandatory Dual-Language Rule: any text posted inside the server MUST be natural, casual English even when the owner's prompt is in Arabic.

| # | Tool Name | Gate Category | Input Schema (`zod`) | Entity Refs Auto-Collected |
| --- | --- | --- | --- | --- |
| 1 | `server_list_channels` | `server_read` | `{ includeArchivedThreads?: boolean, guildId?: snowflake }` | Up to cap: top returned channels (`channel`) |
| 2 | `server_read_messages` | `server_read` | `{ channelId: snowflake, limit?: int 1..100, before?: snowflake, after?: snowflake, around?: snowflake, guildId?: snowflake }` | Target `channel`, returned `message`s (with `channelId`) |
| 3 | `server_search_messages` | `server_read` | `{ query: string 1..200, channelId?: snowflake, authorId?: snowflake, limit?: int 1..100, guildId?: snowflake }` | Matched `channel`s & `message`s (with `channelId`) |
| 4 | `server_get_channel_info` | `server_read` | `{ channelId: snowflake, guildId?: snowflake }` | Target `channel` (with name label) |
| 5 | `server_get_member_info` | `server_read` | `{ userId: snowflake, guildId?: snowflake }` | Target `user` (with displayName label) |
| 6 | `server_send_message` | `server_mutating` | `{ channelId: snowflake, content: string 1..2000, guildId?: snowflake }` (strict; rejects unknown/rich fields) | Target `channel`, sent `message` (with `channelId`) |
| 7 | `server_reply_message` | `server_mutating` | `{ channelId: snowflake, messageId: snowflake, content: string 1..2000, guildId?: snowflake }` (strict) | Target `channel`, sent `message` (with `channelId`) |
| 8 | `server_edit_message` | `server_mutating` | `{ channelId: snowflake, messageId: snowflake, content: string 1..2000, guildId?: snowflake }` (strict) | Target `channel`, edited `message` (with `channelId`) |
| 9 | `server_delete_messages` | `server_mutating` | `{ channelId: snowflake, messageIds: snowflake[] (1..50), guildId?: snowflake }` | Target `channel` |
| 10 | `server_add_reaction` | `server_mutating` | `{ channelId: snowflake, messageId: snowflake, emoji: string 1..100, guildId?: snowflake }` | Target `channel`, target `message` (with `channelId`) |
| 11 | `server_click_button` | `server_mutating` | `{ channelId: snowflake, messageId: snowflake, customId?: string, label?: string, rowIndex?: int >=0, buttonIndex?: int >=0, guildId?: snowflake }` | Target `channel`, target `message` (with `channelId`) |
| 12 | `server_select_menu` | `server_mutating` | `{ channelId: snowflake, messageId: snowflake, customId?: string, rowIndex?: int >=0, values: string[] (min 1), guildId?: snowflake }` | Target `channel`, target `message` (with `channelId`) |
| 13 | `server_send_slash_command` | `server_mutating` | `{ channelId: snowflake, botUserId: snowflake, commandName: string 1..100, args?: (string\|number\|boolean)[], guildId?: snowflake }` | Target `channel`, target bot `user` |
| 14 | `server_manage_channel` | `server_mutating` | `{ action: enum('create'\|'rename'\|'archive'\|'unarchive'\|'lock'\|'unlock'\|'move_category'\|'delete'), channelId?: snowflake, name?: string, channelType?: enum('text'\|'category'\|'voice'\|'announcement'\|'forum'\|'public_thread'\|'private_thread'), parentId?: snowflake \| null, topic?: string, reason?: string, guildId?: snowflake }` | Affected `channel` (with name label) |
| 15 | `server_manage_roles` | `server_mutating` | `{ action: enum('add'\|'remove'), userId: snowflake, roleId: snowflake, reason?: string, guildId?: snowflake }` | Target `user`, target `role` |

### Group B: 2 Owner DM Bridge Tools (`src/mcp/tools/ownerTools.ts`)

| # | Tool Name | Gate Category | Input Schema (`zod`) | Behavior |
| --- | --- | --- | --- | --- |
| 16 | `dm_owner` | `owner_dm` (always allowed) | `{ message: string (non-empty), attachmentFormat?: 'md'\|'txt', forceAttachment?: boolean, attachmentFilename?: string, coverMessage?: string }` | Delivers plain-text Arabic DM strictly to `OWNER_USER_ID` via `OwnerDmSender.send()`. Sets `session.ownerNotified = true` on success. Zero embeds/buttons/server fallback. |
| 17 | `ask_owner` | `owner_dm` (always allowed) | `{ question: string (non-empty), mode?: 'ask_owner'\|'need-approval' (default `'ask_owner'`), timeoutMs?: int > 0 }` | 1) If `mode === 'need-approval'` and gate is permanently `'blocked'`, rejects with `ApprovalRequiredError('ask_owner', 'blocked')`. 2) Sends plain-text Arabic DM via `OwnerDmSender.send()`. 3) Invokes `onOwnerWaitStart()`, awaits `executionContext.waitForOwner({ mode, prompt: question, timeoutMs })`, invokes `onOwnerWaitEnd()` in `finally`. 4) If `mode === 'need-approval'` on an approval-gated task: `replied` unlocks gate (`'approved'`); `cancelled`/`timed_out` latches gate permanently `'blocked'`. 5) Returns structured `InteractionOutcome` + `approvalUnlocked: boolean`. |

### Group C: 4 Persistent Memory Tools (`src/mcp/tools/memoryTools.ts`)

| # | Tool Name | Gate Category | Input Schema (`zod`) | Behavior |
| --- | --- | --- | --- | --- |
| 18 | `memory_save` | `memory` (always allowed) | `{ key: string (non-empty), category: 'entity_id'\|'playbook'\|'preference'\|'fact', content: string (non-empty) }` | Upsert-by-key via `MemoryRepository.save()` (updates `category`, `content`, `updatedAt` in place when key exists). |
| 19 | `memory_search` | `memory` (always allowed) | `{ query: string (non-empty), category?: MemoryCategory, limit?: int 1..100 (default 20) }` | Queries `MemoryRepository.search()`. |
| 20 | `memory_list` | `memory` (always allowed) | `{ category?: MemoryCategory, limit?: int 1..100 (default 20) }` | Lists records via `MemoryRepository.list()`. |
| 21 | `memory_delete` | `memory` (always allowed) | `{ id?: int > 0, key?: string (non-empty) }` (refine: exactly one of `id` or `key`) | Deletes via `MemoryRepository.deleteById()` or `deleteByKey()`. |

### Group D: 2 On-Demand Context Tools (`src/mcp/tools/contextTools.ts`)

| # | Tool Name | Gate Category | Input Schema (`zod`) | Behavior |
| --- | --- | --- | --- | --- |
| 22 | `get_recent_task_context` | `context` (always allowed) | `{ taskId?: int > 0 }` | If `taskId` provided, returns `TaskRepository.getById(taskId)`; if omitted, looks up `TaskRepository.getLatestTaskPointer({ excludeTaskId: session.task.id })` and fetches that record. Returns compact `{ found, task: { taskId, prompt, status, summary, entityRefs, sourceChannelId, createdAt, completedAt } \| null }`. |
| 23 | `search_task_history` | `context` (always allowed) | `{ query: string (non-empty), limit?: int 1..50 (default 10) }` | Calls `TaskRepository.searchHistory(query, { limit })` and returns compact task records (`{ query, count, tasks }`). |

---

## 4. Standard Tool Response Envelope

- **Success**:
  ```json
  {
    "content": [{ "type": "text", "text": "{\"ok\":true,\"data\":{...}}" }],
    "isError": false
  }
  ```
- **Error** (validation, guard, approval gate, not-ready, or sanitized runtime error):
  ```json
  {
    "content": [{ "type": "text", "text": "{\"ok\":false,\"error\":{\"name\":\"ApprovalRequiredError\",\"code\":\"approval_required\",\"message\":\"...\"}}" }],
    "isError": true
  }
  ```
  All strings inside `text` pass through `redactSecrets()` before returning to the MCP client.
