---

description: "Actionable, dependency-ordered task list for Phase 3 (Atomic Server Operations, Local MCP Server, Mandatory Prompt Wrapper, and Headless Copilot CLI Runner)"
---

# Tasks: Atomic Server Operations, Local MCP Server, Mandatory Prompt Wrapper, and Headless Copilot CLI Runner

**Input**: Design documents from `/specs/003-mcp-server-and-copilot-bridge/`

**Prerequisites**: [plan.md](./plan.md) (required), [spec.md](./spec.md) (required for user stories), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/](./contracts/), [quickstart.md](./quickstart.md)

**Tests**: Unit and integration tests ARE explicitly requested across all Phase 3 modules (`tests/unit/serverActions.test.ts`, `tests/unit/systemPrompt.test.ts`, `tests/unit/copilotRunner.test.ts`, `tests/integration/mcpServer.test.ts`) to satisfy constitutional Structural Guard Verification and the 4 mandatory automated exit gates.

**Organization**: Tasks are grouped by user story in strict priority order (P1: US1 → US2 → US3; P2: US4 → US5) so every story is independently implementable and testable.

## Format: `- [ ] [TaskID] [P?] [Story?] [ROUTING] Description with file path`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: User story traceability (`[US1]`–`[US5]`; omitted on Setup, Foundational, and Polish phases)
- **[ROUTING]**: Mandatory agent assignment tag on every task:
  - **`[WORKER]`** (github copilot): `src/types/phase3.ts`, `src/core/systemPrompt.ts`, `tests/unit/systemPrompt.test.ts`, `src/mcp/tools/memoryTools.ts`, `src/mcp/tools/contextTools.ts`, and `tests/unit/serverActions.test.ts`.
  - **`[ORCHESTRATOR]`** (neon medium): Setup scaffolding, optional `getRawClient?()` exposure on `src/types/phase2.ts` and `src/account/selfbotClient.ts`, `src/account/serverActions.ts`, `src/mcp/mcpServer.ts`, `src/mcp/tools/serverTools.ts`, `src/mcp/tools/ownerTools.ts`, `src/agent/copilotRunner.ts`, `tests/unit/copilotRunner.test.ts`, `tests/integration/mcpServer.test.ts`, `src/index.ts` exports, constitutional FR-028/FR-029 audit, and exit gates.
- **ESM Convention**: All relative TypeScript imports in `src/` and `tests/` MUST use explicit `.js` extensions per `tsconfig.json` (`"module": "NodeNext"`).

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Ensure Phase 3 directory layout (`src/mcp/tools/`, `src/agent/`, `tests/integration/`) and baseline dependencies/reused Phase 1 & Phase 2 modules match the implementation plan.

- [ ] T001 [ORCHESTRATOR] Create Phase 3 directories (`src/mcp/tools/`, `src/agent/`, `tests/integration/`) and verify `package.json` (`@modelcontextprotocol/sdk`, `zod`, `discord.js-selfbot-v13`, `vitest`), `tsconfig.json` (`NodeNext` strict ESM), and reused Phase 1 & Phase 2 modules (`src/types/phase1.ts`, `src/types/phase2.ts`, `src/db/memoryRepository.ts`, `src/db/taskRepository.ts`, `src/core/interactionBus.ts`, `src/core/taskQueue.ts`, `src/core/messageFormatter.ts`, `src/account/guildGuard.ts`, `src/account/plainTextGuard.ts`, `src/account/pacingMiddleware.ts`, `src/account/ownerDmSender.ts`, `src/account/selfbotClient.ts`) match the project structure in `specs/003-mcp-server-and-copilot-bridge/plan.md`

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Shared Phase 3 constants, DTOs, transport/spawner/registrar seams, dual-token secret redaction helpers, typed error classes, and live-client exposure that MUST complete before user story work begins.

**⚠️ CRITICAL**: No user story work can begin until `T002` is complete (`T003` additionally blocks `T005`).

- [ ] T002 [WORKER] Implement shared Phase 3 constants (`SERVER_READ_DEFAULT_LIMIT`, `SERVER_READ_MAX_LIMIT`, `SERVER_SEARCH_DEFAULT_LIMIT`, `SERVER_SEARCH_MAX_LIMIT`, `SERVER_DELETE_MAX_COUNT`, `MEMORY_TOOL_DEFAULT_LIMIT`, `MEMORY_TOOL_MAX_LIMIT`, `TASK_HISTORY_DEFAULT_LIMIT`, `TASK_HISTORY_MAX_LIMIT`, `MAX_COLLECTED_ENTITY_REFS`, `DEFAULT_PROCESS_KILL_GRACE_MS`, `GLIA_MCP_SERVER_NAME`, `GLIA_MCP_SERVER_VERSION`, `READ_ONLY_SERVER_TOOLS`, `MUTATING_SERVER_TOOLS`), dual-token secret redaction & env sanitization helpers (`redactSecrets()`, `sanitizeErrorWithSecrets()`, `buildSanitizedChildEnv()`), pure DTOs/unions/seams (`ResolvedChannelGuild`, `ServerActionsTransport`, 15 `server_*` input/result DTOs including `ServerManageChannelType`/`ServerManageChannelInput`/`ServerManageChannelTransportInput`/`ServerManageChannelResult`, `TaskApprovalGateState`, `ToolCategory`, `McpToolExecutor`/`McpToolRegistrarContext`, `ActiveMcpSessionHandle`, `LocalHttpBridgeHandle`, `SystemPromptInput`, `SpawnedCopilotProcess`, `CopilotSpawnRequest`, `CopilotProcessSpawner`), and all 4 typed error classes (`ServerActionError`, `ApprovalRequiredError`, `McpSessionError`, `CopilotRunnerError`) in `src/types/phase3.ts`, defining canonical models per `specs/003-mcp-server-and-copilot-bridge/data-model.md`, `specs/003-mcp-server-and-copilot-bridge/contracts/server-actions.md`, `specs/003-mcp-server-and-copilot-bridge/contracts/mcp-server-and-tools.md`, and `specs/003-mcp-server-and-copilot-bridge/contracts/system-prompt-and-runner.md` for `ChannelSummary.id`, `ChannelSummary.guildId`, `ChannelSummary.name`, `ChannelSummary.type`, `ChannelSummary.parentId`, `ChannelSummary.position`, `ChannelSummary.topic`, `ChannelSummary.archived`, `ChannelSummary.locked`, `ChannelSummary.url`, `ChannelInfo.parentName`, `ChannelInfo.nsfw`, `ChannelInfo.memberCount`, `ChannelInfo.messageCount`, `ChannelInfo.createdAt`, `MessageSnapshot.id`, `MessageSnapshot.channelId`, `MessageSnapshot.guildId`, `MessageSnapshot.url`, `MessageSnapshot.timestamp`, `MessageSnapshot.editedTimestamp`, `MessageSnapshot.author`, `MessageSnapshot.content`, `MessageSnapshot.embeds`, `MessageSnapshot.components`, `MessageSnapshot.attachmentCount`, `MessageSnapshot.attachments`, `MessageAuthorSnapshot.id`, `MessageAuthorSnapshot.username`, `MessageAuthorSnapshot.displayName`, `MessageAuthorSnapshot.bot`, `EmbedSummary.title`, `EmbedSummary.description`, `EmbedSummary.url`, `EmbedSummary.footer`, `EmbedSummary.fields`, `ButtonComponentMetadata.type`, `ButtonComponentMetadata.rowIndex`, `ButtonComponentMetadata.componentIndex`, `ButtonComponentMetadata.customId`, `ButtonComponentMetadata.label`, `ButtonComponentMetadata.style`, `ButtonComponentMetadata.disabled`, `ButtonComponentMetadata.url`, `SelectMenuComponentMetadata.type`, `SelectMenuComponentMetadata.menuType`, `SelectMenuComponentMetadata.rowIndex`, `SelectMenuComponentMetadata.componentIndex`, `SelectMenuComponentMetadata.customId`, `SelectMenuComponentMetadata.placeholder`, `SelectMenuComponentMetadata.minValues`, `SelectMenuComponentMetadata.maxValues`, `SelectMenuComponentMetadata.disabled`, `SelectMenuComponentMetadata.options`, `AttachmentMetadata.filename`, `AttachmentMetadata.contentType`, `AttachmentMetadata.sizeBytes`, `MemberInfo.userId`, `MemberInfo.guildId`, `MemberInfo.username`, `MemberInfo.displayName`, `MemberInfo.nickname`, `MemberInfo.bot`, `MemberInfo.joinedAt`, `MemberInfo.roles`, `ToolExecutionContext.task`, `ToolExecutionContext.signal`, `ToolExecutionContext.approvalGate`, `ToolExecutionContext.entityRefs`, `ToolExecutionContext.ownerNotified`, `ToolExecutionContext.waitForOwner`, `ToolExecutionContext.closed`, `WrappedPromptPayload.systemInstructions`, `WrappedPromptPayload.userPrompt`, `WrappedPromptPayload.combinedPrompt`, `WrappedPromptPayload.metadata`, `HeadlessRunOutcome.status`, `HeadlessRunOutcome.summary`, `HeadlessRunOutcome.entityRefs`, `HeadlessRunOutcome.ownerNotified`, `HeadlessRunOutcome.exitCode`, `HeadlessRunOutcome.timedOut`, `ServerActionError.code`, `ServerActionError.operation`, `ApprovalRequiredError.code`, `ApprovalRequiredError.toolName`, `ApprovalRequiredError.gateState`, `McpSessionError.code`, `CopilotRunnerError.code`, `CopilotRunnerError.exitCode`, and `CopilotRunnerError.signal` (depends on T001)
- [ ] T003 [P] [ORCHESTRATOR] Add optional non-breaking `getRawClient?(): unknown` to `SelfbotTransportClient` in `src/types/phase2.ts` and expose `getRawClient(): unknown | null` on `SelfbotClient` (and its default `discord.js-selfbot-v13` transport adapter) in `src/account/selfbotClient.ts` so `createSelfbotServerActionsTransport()` reuses the single live User Account session without opening a second login per `specs/003-mcp-server-and-copilot-bridge/plan.md` and `specs/003-mcp-server-and-copilot-bridge/contracts/server-actions.md` Section 1 (depends on T001)

**Checkpoint**: Foundation ready — US1 (`T004`), US2 worker tool registrars (`T006`, `T007`, `T009`), and US4 (`T015`–`T016`) can now proceed in parallel across `[WORKER]` and `[ORCHESTRATOR]`.

---

## Phase 3: User Story 1 - Atomic General-Purpose Server Operations Under Structural Guards (Priority: P1) 🎯 MVP

**Goal**: Deliver all 15 atomic, general-purpose Discord server operations (`5` read-only + `10` mutating/interactive) strictly locked to `TARGET_GUILD_ID` via `SingleGuildGuard`, naturally paced via `PacingMiddleware` (with channel-list TTL caching and immediate cache invalidation on `server_manage_channel`), plain-text-only on outbound writes via `PlainTextGuard`, strictly text-only on reads (zero image/attachment downloads or vision), and backed by an injectable `ServerActionsTransport` seam plus `createSelfbotServerActionsTransport()`.

**Independent Test**: Run `npx vitest run tests/unit/serverActions.test.ts` and verify all 15 operations on `TARGET_GUILD_ID`, foreign-guild/foreign-channel/DM-channel rejection (`0` remote calls), fixed `1,000–2,000` ms pacing, channel-list TTL cache hits & `manageChannel` invalidation, `PlainTextGuardError` on rich outbound payloads, text-only reads with zero attachment vision, and secret-redacted errors.

### Tests for User Story 1 ⚠️

> **NOTE: Write these tests FIRST, ensure they FAIL before implementation**

- [ ] T004 [P] [US1] [WORKER] Write unit tests for all 15 atomic operations in `tests/unit/serverActions.test.ts` covering: all 5 read-only operations (`listChannels` TTL cache hits with `0` redundant fetches, `readMessages` bounds/single pagination anchor/empty `[]`/clickable links/timestamps/author/text-only embed summaries/button & select-menu metadata/non-content attachment count & filenames only with `0` downloads or vision, `searchMessages` empty `[]` & channel/author filters, `getChannelInfo`, `getMemberInfo`), all 10 mutating/interactive operations (`sendMessage`, `replyMessage`, `editMessage` including `not_message_author`, `deleteMessages` up-front empty/malformed/duplicate/`>50` validation and per-message `PacingMiddleware` serialization, `addReaction`, `clickButton` missing/disabled & immediate atomic confirmation, `selectMenu` missing/disabled/min-max/option membership & immediate atomic confirmation, `sendSlashCommand` leading-`/` normalization/immediate atomic confirmation/`slash_command_failed`, `manageChannel` all 8 actions + target & destination `parentId` Single-Guild Lock + immediate channel-list TTL cache invalidation, `manageRoles` add/remove), `SingleGuildGuardError` on foreign `guildId`/foreign channel/DM channel (`guildId: null`) with `0` remote calls, `PlainTextGuardError` on embeds/components/stickers/polls/attachments (including `.txt`/`.md` attachments explicitly forbidden on server text writes)/empty/`>2,000` chars, `UserAccountNotReadyError`, and `BOT_TOKEN`/`USER_TOKEN` redaction on unexpected transport errors per `specs/003-mcp-server-and-copilot-bridge/contracts/server-actions.md` and `specs/003-mcp-server-and-copilot-bridge/quickstart.md` Scenario A (depends on T002)

### Implementation for User Story 1

- [ ] T005 [US1] [ORCHESTRATOR] Implement `ServerActions` (all 5 read-only and 10 mutating/interactive operations enforcing synchronous `SingleGuildGuard` + snowflake + explicit `attachments` rejection & `PlainTextGuard` pre-validation on text writes, `assertReady()`, channel and destination `parentId` guild ownership resolution via `transport.resolveChannelGuild()`, `PacingMiddleware` scheduling for every remote operation including `getMessageAuthorId` and `getMessageComponents`, channel-list TTL caching with immediate invalidation on `manageChannel`, and `sanitizeErrorWithSecrets()`) and `createSelfbotServerActionsTransport()` (adapting the single live `discord.js-selfbot-v13` client via `getRawClient()` and `toSelfbotSendOptions()` with cache-first `resolveChannelGuild()` routing any cold fetch through `PacingMiddleware.getCachedOrFetch()`, text-only snapshot extraction, and zero attachment downloads) in `src/account/serverActions.ts` per `specs/003-mcp-server-and-copilot-bridge/contracts/server-actions.md` and `specs/003-mcp-server-and-copilot-bridge/data-model.md` (`SERVER_READ_DEFAULT_LIMIT`, `SERVER_READ_MAX_LIMIT`, `SERVER_SEARCH_DEFAULT_LIMIT`, `SERVER_SEARCH_MAX_LIMIT`, `SERVER_DELETE_MAX_COUNT`, `ChannelSummary.id`, `ChannelSummary.guildId`, `ChannelSummary.name`, `ChannelSummary.type`, `ChannelSummary.parentId`, `ChannelSummary.position`, `ChannelSummary.topic`, `ChannelSummary.archived`, `ChannelSummary.locked`, `ChannelSummary.url`, `ChannelInfo.parentName`, `ChannelInfo.nsfw`, `ChannelInfo.memberCount`, `ChannelInfo.messageCount`, `ChannelInfo.createdAt`, `MessageSnapshot.id`, `MessageSnapshot.channelId`, `MessageSnapshot.guildId`, `MessageSnapshot.url`, `MessageSnapshot.timestamp`, `MessageSnapshot.editedTimestamp`, `MessageSnapshot.author`, `MessageSnapshot.content`, `MessageSnapshot.embeds`, `MessageSnapshot.components`, `MessageSnapshot.attachmentCount`, `MessageSnapshot.attachments`, `MessageAuthorSnapshot.id`, `MessageAuthorSnapshot.username`, `MessageAuthorSnapshot.displayName`, `MessageAuthorSnapshot.bot`, `EmbedSummary.title`, `EmbedSummary.description`, `EmbedSummary.url`, `EmbedSummary.footer`, `EmbedSummary.fields`, `ButtonComponentMetadata.type`, `ButtonComponentMetadata.rowIndex`, `ButtonComponentMetadata.componentIndex`, `ButtonComponentMetadata.customId`, `ButtonComponentMetadata.label`, `ButtonComponentMetadata.style`, `ButtonComponentMetadata.disabled`, `ButtonComponentMetadata.url`, `SelectMenuComponentMetadata.type`, `SelectMenuComponentMetadata.menuType`, `SelectMenuComponentMetadata.rowIndex`, `SelectMenuComponentMetadata.componentIndex`, `SelectMenuComponentMetadata.customId`, `SelectMenuComponentMetadata.placeholder`, `SelectMenuComponentMetadata.minValues`, `SelectMenuComponentMetadata.maxValues`, `SelectMenuComponentMetadata.disabled`, `SelectMenuComponentMetadata.options`, `AttachmentMetadata.filename`, `AttachmentMetadata.contentType`, `AttachmentMetadata.sizeBytes`, `MemberInfo.userId`, `MemberInfo.guildId`, `MemberInfo.username`, `MemberInfo.displayName`, `MemberInfo.nickname`, `MemberInfo.bot`, `MemberInfo.joinedAt`, `MemberInfo.roles`, `ServerActionError.code`, `ServerActionError.operation`) (depends on T002, T003, T004)

**Checkpoint**: User Story 1 (MVP) is independently functional and passes `tests/unit/serverActions.test.ts`.

---

## Phase 4: User Story 2 - Local Tool Server Exposing Server, Owner DM, Memory, and On-Demand Context Tools (Priority: P1)

**Goal**: Deliver the in-process local MCP Server (`GliaMcpServer`) over `InMemoryTransport` and an authenticated `127.0.0.1` ephemeral-port Streamable HTTP loopback bridge (`X-Glia-Session`), binding strictly one active task session at a time with automatic bounded `EntityRefCollector` (`<= 25`), `ownerNotified` tracking, and all 23 validated tools across 4 modular tool registrars (`15 server_*`, `dm_owner`/`ask_owner`, `4 memory_*`, `2 context`).

**Independent Test**: Run `npx vitest run tests/integration/mcpServer.test.ts` (US2 suite) with a real `@modelcontextprotocol/sdk` `Client` over `InMemoryTransport` and the `127.0.0.1` loopback HTTP bridge, verifying discovery of all 23 tools, Dual-Language + Single-Guild descriptions on all 15 `server_*` tools, HTTP `401`/`403`/`404` boundary enforcement, session binding/teardown rejection, `dm_owner` + dual-DM `ask_owner` pause/resume, upsert-by-key `memory_*` CRUD, on-demand context retrieval, automatic `entityRefs` collection, and secret redaction.

### Tool Registrars for User Story 2

- [ ] T006 [P] [US2] [WORKER] Implement `registerMemoryTools()` registering `memory_save` (upsert-by-key updating `category`, `content`, and `updatedAt` in place via `MemoryRepository.save()`), `memory_search`, `memory_list`, and `memory_delete` (strictly requiring exactly one of `id` or `key`) using `McpServer.registerTool()` and Zod schemas bounded by `MEMORY_TOOL_DEFAULT_LIMIT` and `MEMORY_TOOL_MAX_LIMIT` in `src/mcp/tools/memoryTools.ts` per `specs/003-mcp-server-and-copilot-bridge/contracts/mcp-server-and-tools.md` Section 3 Group C and `specs/003-mcp-server-and-copilot-bridge/data-model.md` Section 1 (depends on T002)
- [ ] T007 [P] [US2] [WORKER] Implement `registerContextTools()` registering `get_recent_task_context` (fetching explicit `taskId` or `TaskRepository.getLatestTaskPointer({ excludeTaskId: session.task.id })` and returning compact `{ found, task: { taskId, prompt, status, summary, entityRefs, sourceChannelId, createdAt, completedAt } | null }`) and `search_task_history` (bounded by `TASK_HISTORY_DEFAULT_LIMIT` and `TASK_HISTORY_MAX_LIMIT`) in `src/mcp/tools/contextTools.ts` per `specs/003-mcp-server-and-copilot-bridge/contracts/mcp-server-and-tools.md` Section 3 Group D and `specs/003-mcp-server-and-copilot-bridge/data-model.md` Section 1 & Section 2.6 (`ToolExecutionContext.task`) (depends on T002)
- [ ] T008 [P] [US2] [ORCHESTRATOR] Implement `registerServerTools()` registering all 15 `server_*` tools (`5` `server_read` + `10` `server_mutating`) with strict Zod schemas (rejecting unknown/rich fields on `server_send_message`, `server_reply_message`, and `server_edit_message`), mandatory Single-Guild Lock (`TARGET_GUILD_ID`) and Mandatory Dual-Language Rule (natural, casual English inside server even when owner asks in Arabic) wording in every tool description, and automatic `EntityRefCollector` recording hooks per tool in `src/mcp/tools/serverTools.ts` per `specs/003-mcp-server-and-copilot-bridge/contracts/mcp-server-and-tools.md` Section 3 Group A and `specs/003-mcp-server-and-copilot-bridge/data-model.md` Section 1 & Section 2.1 (`READ_ONLY_SERVER_TOOLS`, `MUTATING_SERVER_TOOLS`, `SERVER_READ_MAX_LIMIT`, `SERVER_SEARCH_MAX_LIMIT`, `SERVER_DELETE_MAX_COUNT`) (depends on T005)
- [ ] T009 [P] [US2] [ORCHESTRATOR] Implement `registerOwnerTools()` registering `dm_owner` (plain-text Arabic delivery strictly to `OWNER_USER_ID` via `OwnerDmSender.send()`, setting `ToolExecutionContext.ownerNotified = true` on confirmed delivery, zero embeds/buttons/server fallback) and `ask_owner` (plain-text Arabic DM via `OwnerDmSender.send()`, wrapping `ToolExecutionContext.waitForOwner()` with `onOwnerWaitStart`/`onOwnerWaitEnd` callbacks in `try`/`finally` so replies from either `user_dm` or `bot_dm` resume the task cleanly) in `src/mcp/tools/ownerTools.ts` per `specs/003-mcp-server-and-copilot-bridge/contracts/mcp-server-and-tools.md` Section 3 Group B and `specs/003-mcp-server-and-copilot-bridge/data-model.md` Section 2.6 (`ToolExecutionContext.ownerNotified`, `ToolExecutionContext.waitForOwner`) (depends on T002)

### Tests for User Story 2 ⚠️

> **NOTE: Write these tests FIRST against `GliaMcpServer`, ensure they FAIL before `T011` implementation**

- [ ] T010 [US2] [ORCHESTRATOR] Write US2 local MCP server integration tests in `tests/integration/mcpServer.test.ts` connecting a real `@modelcontextprotocol/sdk` `Client` via `InMemoryTransport.createLinkedPair()` AND testing the `127.0.0.1` Streamable HTTP loopback bridge covering: discovery of all 23 registered tools, verification that all 15 `server_*` descriptions explicitly state the Single-Guild Lock (`TARGET_GUILD_ID`) and Mandatory Dual-Language Rule, HTTP `404` on non-`/mcp` paths, HTTP `401` on missing/invalid `X-Glia-Session` header, HTTP `403` and `McpSessionError('no_active_session' | 'session_closed')` when unbound or after session teardown, single active session enforcement, `dm_owner` plain-text delivery flipping `ownerNotified: true`, `ask_owner` pausing and resuming on owner replies from both `user_dm` and `bot_dm` (plus concurrent-wait rejection), `memory_save` upsert-by-key + `memory_search`/`memory_list`/`memory_delete`, `get_recent_task_context` & `search_task_history`, automatic deduplicated `EntityRefCollector` (capped at `25`, labels `<= 120` chars, `channelId` strictly on `'message'`), and `BOT_TOKEN`/`USER_TOKEN` redaction in tool error responses per `specs/003-mcp-server-and-copilot-bridge/contracts/mcp-server-and-tools.md` and `specs/003-mcp-server-and-copilot-bridge/quickstart.md` Scenario C (depends on T006, T007, T008, T009)

### Core Server Implementation for User Story 2

- [ ] T011 [US2] [ORCHESTRATOR] Implement `EntityRefCollector` (deduplicated by `${type}:${id}`, snowflake-validated `id`, trimmed `<= 120` char `label`, `channelId` strictly on `type === 'message'`, capped at `MAX_COLLECTED_ENTITY_REFS`) and `GliaMcpServer` (`bindSession()` rejecting concurrent active sessions and initializing a baseline pass-through `ToolExecutionContext.approvalGate` placeholder until `T013` activates fail-closed gating, `connectTransport()` creating a fresh `McpServer` bound to the shared `executeTool()` dispatcher, `startLocalHttpBridge()` bound strictly to `127.0.0.1` port `0` serving `/mcp` via per-request/per-session `StreamableHTTPServerTransport` + fresh `McpServer` instances protected by 32-byte hex `X-Glia-Session` verified with `crypto.timingSafeEqual`, centralized `executeTool()` session/redaction/envelope/entity-ref wrapper, registration of all 23 tools, and idempotent `close()` tearing down all tracked transports/servers) in `src/mcp/mcpServer.ts` per `specs/003-mcp-server-and-copilot-bridge/contracts/mcp-server-and-tools.md` Sections 1, 2, 4 and `specs/003-mcp-server-and-copilot-bridge/data-model.md` Section 1, Section 2.6, and Section 3 (`GLIA_MCP_SERVER_NAME`, `GLIA_MCP_SERVER_VERSION`, `MAX_COLLECTED_ENTITY_REFS`, `ToolExecutionContext.task`, `ToolExecutionContext.signal`, `ToolExecutionContext.entityRefs`, `ToolExecutionContext.ownerNotified`, `ToolExecutionContext.waitForOwner`, `ToolExecutionContext.closed`, `McpSessionError.code`) (depends on T010)

**Checkpoint**: User Story 2 is independently functional and passes its 23-tool and loopback-bridge integration suite in `tests/integration/mcpServer.test.ts`.

---

## Phase 5: User Story 3 - Structural Approval Gating for Approval-Required Tasks (Priority: P1)

**Goal**: Structurally enforce fail-closed per-task `need-approval` gating inside `GliaMcpServer` and `ask_owner` so all 10 mutating `server_*` tools are blocked prior to explicit `ask_owner(mode: 'need-approval')` confirmation, permanently latched `'blocked'` upon owner cancellation or timeout, blocked once the task's `AbortSignal` is triggered, and strictly isolated per task execution.

**Independent Test**: Run `npx vitest run tests/integration/mcpServer.test.ts` (US3 suite) and verify all 10 mutating tools fail with `ApprovalRequiredError` pre-approval (`0` Discord calls), read-only/memory/context/owner tools remain allowed, omitted/clarifying `ask_owner` cannot unlock mutations, `mode: 'need-approval'` reply from `user_dm`/`bot_dm` unlocks mutations, cancel/timeout permanently latches `'blocked'`, cancellation signal blocks late mutations, and consecutive tasks have `0` approval leakage.

### Tests for User Story 3 ⚠️

> **NOTE: Write these tests FIRST, ensure they FAIL before `T013`–`T014` implementation**

- [ ] T012 [US3] [ORCHESTRATOR] Add US3 structural `need-approval` gating and cancellation-guard integration tests to `tests/integration/mcpServer.test.ts` covering: read-only `server_*`, `memory_*`, context tools, `dm_owner`, and `ask_owner` permitted prior to approval on `needApproval: true` tasks; all 10 mutating `server_*` tools rejected pre-approval with `ApprovalRequiredError` (`gateState: 'required'`) and `0` Discord transport calls; `ask_owner` with omitted `mode` (default `'ask_owner'`) or explicit `mode: 'ask_owner'` resolving via `bot_dm` NOT unlocking mutating tools; explicit `ask_owner(mode: 'need-approval')` resolving `replied` from `user_dm` or `bot_dm` (including inline modifications) unlocking mutating tools for that task; `ask_owner(mode: 'need-approval')` resolving `cancelled` (`"الغ"`/`"cancel"` or external abort) or `timed_out` permanently latching `'blocked'` so both mutating tools and subsequent `ask_owner(mode: 'need-approval')` calls fail with `ApprovalRequiredError` (`gateState: 'blocked'`); `ask_owner(mode: 'need-approval')` permitted on `needApproval: false` tasks without altering gate state; aborted `ToolExecutionContext.signal` rejecting mutating `server_*` tools with `McpSessionError('task_cancelled')`; and strict per-task isolation confirming `0` approval leakage across consecutive tasks per `specs/003-mcp-server-and-copilot-bridge/contracts/mcp-server-and-tools.md` Sections 2–3 and `specs/003-mcp-server-and-copilot-bridge/quickstart.md` Scenario C (depends on T011)

### Implementation for User Story 3

- [ ] T013 [US3] [ORCHESTRATOR] Implement `TaskApprovalGate` fail-closed state machine (`not_required`, `required`, `approved`, permanently-latched `blocked`) and integrate `session.signal.aborted` (`McpSessionError('task_cancelled')`) and `session.approvalGate.assertMutationAllowed(toolName)` (`ApprovalRequiredError`) guards for `server_mutating` tools inside `GliaMcpServer`'s `executeTool()` wrapper in `src/mcp/mcpServer.ts` per `specs/003-mcp-server-and-copilot-bridge/data-model.md` Sections 2.5, 2.6, 3 (`TaskApprovalGateState`, `ToolExecutionContext.approvalGate`, `ToolExecutionContext.signal`, `ApprovalRequiredError.code`, `ApprovalRequiredError.toolName`, `ApprovalRequiredError.gateState`, `McpSessionError.code`) and `specs/003-mcp-server-and-copilot-bridge/contracts/mcp-server-and-tools.md` Section 2 (depends on T012)
- [ ] T014 [US3] [ORCHESTRATOR] Wire fail-closed `ask_owner` mode defaulting (`mode ?? 'ask_owner'`), pre-send rejection when `mode === 'need-approval'` and gate state is `'blocked'` (`ApprovalRequiredError('ask_owner', 'blocked')`), and post-wait state transitions (`replied` -> `'approved'`, `cancelled`/`timed_out` -> permanently latched `'blocked'` on gated tasks, leaving `'not_required'` tasks unaltered) plus `approvalUnlocked` response field in `src/mcp/tools/ownerTools.ts` per `specs/003-mcp-server-and-copilot-bridge/contracts/mcp-server-and-tools.md` Section 3 Group B and `specs/003-mcp-server-and-copilot-bridge/data-model.md` Section 2.5 (`TaskApprovalGateState`, `ApprovalRequiredError.code`, `ApprovalRequiredError.gateState`) (depends on T013)

**Checkpoint**: All Priority P1 user stories (US1, US2, US3) are independently functional and verified.

---

## Phase 6: User Story 4 - Mandatory System Prompt Wrapper for Dual-Language, Stealth, and Token-Efficient Context (Priority: P2)

**Goal**: Construct and validate the Mandatory System Prompt Wrapper injected on every assistant invocation, codifying the Dual-Language Rule, Stealth & DM-Only Feedback Rule, `<@OWNER_USER_ID>` & `TARGET_GUILD_ID` locks, `need-approval` instructions, dynamic memory usage, compact latest-task pointer (`taskId` + `status` only—zero raw history/prior summary dumps), and conditional `sourceChannelId` + clickable link.

**Independent Test**: Run `npx vitest run tests/unit/systemPrompt.test.ts` and verify input validation, every constitutional directive across the `needApproval` / `latestTaskPointer` / `sourceChannelId` matrix, zero leakage of prior task summaries or raw histories, and zero environment/secret reads.

### Tests for User Story 4 ⚠️

> **NOTE: Write these tests FIRST, ensure they FAIL before implementation**

- [ ] T015 [P] [US4] [WORKER] Write unit tests for `buildSystemPromptWrapper()` in `tests/unit/systemPrompt.test.ts` covering: snowflake `ValidationError` on invalid `ownerUserId`, `targetGuildId`, or `sourceChannelId` and empty `taskPrompt`; matrix of `needApproval` (`true`/`false`), `latestTaskPointer` (populated with `summary` & `entityRefs` vs. `null`/omitted), and `sourceChannelId` (valid vs. `null`/omitted); presence of Mandatory Dual-Language Rule (casual English in server with Arabic-to-English example *"قولهم يوما سعيدا"* -> `"Have a great day!"`; Arabic in Owner DM), Strict Stealth & DM-Only Feedback Rule, `<@610106151060635649>`, `1424000843795136645`, `need-approval` read-only discovery + `ask_owner(mode: "need-approval")` instructions, dynamic memory guidance (`memory_search`/`memory_list`/`memory_save`), compact latest-task pointer containing ONLY `taskId` and `status` + `get_recent_task_context`/`search_task_history` instructions with ZERO inclusion of prior `summary`, `entityRefs`, or raw transcripts, conditional `sourceChannelId` + clickable `https://discord.com/channels/1424000843795136645/<id>` link strictly when provided, and zero token/env exposure per `specs/003-mcp-server-and-copilot-bridge/contracts/system-prompt-and-runner.md` Section 1 and `specs/003-mcp-server-and-copilot-bridge/quickstart.md` Scenario B (depends on T002)

### Implementation for User Story 4

- [ ] T016 [US4] [WORKER] Implement `buildSystemPromptWrapper()` in `src/core/systemPrompt.ts` (reusing `buildChannelLink()` from `./messageFormatter.js` and `DISCORD_SNOWFLAKE_REGEX`/`ValidationError` from `../types/phase1.js`, never reading `process.env` or tokens) per `specs/003-mcp-server-and-copilot-bridge/contracts/system-prompt-and-runner.md` Section 1 and `specs/003-mcp-server-and-copilot-bridge/data-model.md` Section 2.7 (`WrappedPromptPayload.systemInstructions`, `WrappedPromptPayload.userPrompt`, `WrappedPromptPayload.combinedPrompt`, `WrappedPromptPayload.metadata`) (depends on T015)

**Checkpoint**: User Story 4 is independently functional and passes `tests/unit/systemPrompt.test.ts`.

---

## Phase 7: User Story 5 - Headless Assistant Runner with Timeout, Cancellation, Testable Process Seam, and Secret Hygiene (Priority: P2)

**Goal**: Execute queued owner tasks by wiring the local `127.0.0.1` MCP bridge & active task session, injecting the Mandatory System Prompt Wrapper on every run, spawning headless Copilot CLI behind an injectable `CopilotProcessSpawner` seam with least-privilege flags and sanitized child env (zero `BOT_TOKEN`/`USER_TOKEN`), enforcing a pausable `COPILOT_CLI_TIMEOUT_MS` execution timer (`SIGTERM` -> `3,000` ms -> `SIGKILL`), handling `AbortSignal` cancellation, tearing down unconditionally, and returning a secret-redacted `HeadlessRunOutcome`.

**Independent Test**: Run `npx vitest run tests/unit/copilotRunner.test.ts` with an injectable fake `CopilotProcessSpawner` and verify normal completion, least-privilege CLI args & MCP bridge config, prompt injection, timer pause/resume across `ask_owner`, active timeout `SIGTERM -> SIGKILL` escalation, `AbortSignal` cancellation, non-zero exit & spawn errors, unconditional teardown, `TaskQueue` executor handoff, and dual-token secret redaction.

### Tests for User Story 5 ⚠️

> **NOTE: Write these tests FIRST, ensure they FAIL before implementation**

- [ ] T017 [US5] [ORCHESTRATOR] Write unit tests for `PausableTimer`, `defaultProcessSpawner` seam, and `CopilotRunner` in `tests/unit/copilotRunner.test.ts` using an injectable fake `CopilotProcessSpawner` covering: pre-flight already-aborted `AbortSignal` returning `cancelled` without spawning; normal completion starting `127.0.0.1` MCP bridge + `X-Glia-Session`, querying `getLatestTaskPointer({ excludeTaskId: task.id })`, injecting Mandatory System Prompt Wrapper & least-privilege CLI flags (`-p`, `-s`, `--stream off`, `--no-color`, `--no-ask-user`, `--no-custom-instructions`, `--no-auto-update`, `--disable-builtin-mcps`, `--additional-mcp-config`, `--allow-tool=glia`), returning `HeadlessRunOutcome` (`status: 'completed'`, redacted bounded `summary`, `entityRefs`, `ownerNotified`, `exitCode: 0`, `timedOut: false`), and tearing down session + bridge; pausing active timeout during an `ask_owner` wait exceeding `COPILOT_CLI_TIMEOUT_MS` and resuming remaining budget afterward; active timeout firing `SIGTERM`, escalating to `SIGKILL` after `killGraceMs` when process ignores `SIGTERM`, closing bridge/session, and returning `{ status: 'failed', timedOut: true }`; mid-run `AbortSignal` cancellation terminating cleanly (`status: 'cancelled', timedOut: false`); non-zero exit and spawn error handling (`status: 'failed'`); `createTaskExecutor()` compatibility with Phase 1 `TaskQueue` without directly persisting status or sending fallback DMs; and strict secret hygiene verifying `BOT_TOKEN` & `USER_TOKEN` (including aliased env vars containing them) are absent from `request.env`/`request.args` and replaced with `[REDACTED]` in stdout, stderr, summaries, and error messages per `specs/003-mcp-server-and-copilot-bridge/contracts/system-prompt-and-runner.md` Sections 2–3 and `specs/003-mcp-server-and-copilot-bridge/quickstart.md` Scenario D (depends on T014, T016)

### Implementation for User Story 5

- [ ] T018 [US5] [ORCHESTRATOR] Implement `PausableTimer`, `defaultProcessSpawner` (`child_process.spawn` with `shell: false`, `stdio: ['ignore', 'pipe', 'pipe']`), `terminateProcess()` (`SIGTERM` -> `DEFAULT_PROCESS_KILL_GRACE_MS` -> `SIGKILL`), bounded 64 KiB `stdout`/`stderr` capture, and `CopilotRunner` (`run()`, `createTaskExecutor()`) in `src/agent/copilotRunner.ts` per `specs/003-mcp-server-and-copilot-bridge/contracts/system-prompt-and-runner.md` Sections 2–3 and `specs/003-mcp-server-and-copilot-bridge/data-model.md` Sections 1, 2.8, 3 (`DEFAULT_PROCESS_KILL_GRACE_MS`, `GLIA_MCP_SERVER_NAME`, `HeadlessRunOutcome.status`, `HeadlessRunOutcome.summary`, `HeadlessRunOutcome.entityRefs`, `HeadlessRunOutcome.ownerNotified`, `HeadlessRunOutcome.exitCode`, `HeadlessRunOutcome.timedOut`, `CopilotRunnerError.code`, `CopilotRunnerError.exitCode`, `CopilotRunnerError.signal`) (depends on T017)

**Checkpoint**: All 5 user stories (US1–US5) are complete and independently verified.

---

## Phase 8: Polish & Cross-Cutting Concerns

**Purpose**: Phase 3 barrel exports, cross-module end-to-end integration verification, constitutional FR-028/FR-029/SC-007 audit, and all 4 mandatory automated exit gates.

- [ ] T019 [ORCHESTRATOR] Wire Phase 3 barrel exports in `src/index.ts` (re-exporting `src/types/phase3.js`, `src/account/serverActions.js`, `src/core/systemPrompt.js`, `src/mcp/mcpServer.js`, `src/mcp/tools/serverTools.js`, `src/mcp/tools/ownerTools.js`, `src/mcp/tools/memoryTools.js`, `src/mcp/tools/contextTools.js`, and `src/agent/copilotRunner.js` while preserving `GLIA_VERSION` (`'0.3.0'`), `getAppInfo()`, and all Phase 1 & Phase 2 exports) (depends on T018)
- [ ] T020 [P] [ORCHESTRATOR] Add cross-module Phase 3 end-to-end integration test in `tests/integration/mcpServer.test.ts` exercising `TaskQueue` + `InteractionBus` + `CopilotRunner` (fake spawner calling the live `127.0.0.1` loopback MCP bridge with `X-Glia-Session`) → `GliaMcpServer` (`TaskApprovalGate` + `EntityRefCollector`) → `ServerActions` (`SingleGuildGuard` + `PacingMiddleware` + `PlainTextGuard`) → `OwnerDmSender` → `MemoryRepository` & `TaskRepository` across a full `needApproval: true` lifecycle (read-only discovery → blocked mutation → `ask_owner` timer pause → `bot_dm` reply → unlocked mutation → `dm_owner` setting `ownerNotified: true` → `HeadlessRunOutcome` handoff & clean teardown) per `specs/003-mcp-server-and-copilot-bridge/plan.md` Key Cross-Module Integration Invariants (depends on T019)
- [ ] T021 [P] [ORCHESTRATOR] Audit all Phase 3 source files (`src/types/phase3.ts`, `src/account/serverActions.ts`, `src/core/systemPrompt.ts`, `src/mcp/mcpServer.ts`, `src/mcp/tools/serverTools.ts`, `src/mcp/tools/ownerTools.ts`, `src/mcp/tools/memoryTools.ts`, `src/mcp/tools/contextTools.ts`, `src/agent/copilotRunner.ts`, `src/index.ts`) against FR-028, FR-029, SC-007, and `specs/003-mcp-server-and-copilot-bridge/data-model.md` Section 4 confirming zero of the 13 constitutional Permanent Out-of-Scope capabilities exist and zero `BOT_TOKEN`/`USER_TOKEN` leakage paths remain (depends on T019)
- [ ] T022 [ORCHESTRATOR] Execute all four mandatory automated exit gates (`npm run lint`, `npm run typecheck`, `npm test`, `npm run build` in `package.json`) and confirm all four targeted Phase 3 test suites (`tests/unit/systemPrompt.test.ts`, `tests/unit/serverActions.test.ts`, `tests/unit/copilotRunner.test.ts`, `tests/integration/mcpServer.test.ts`) and every validation scenario in `specs/003-mcp-server-and-copilot-bridge/quickstart.md` pass with zero errors (depends on T020, T021)

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — start immediately (`T001`).
- **Foundational (Phase 2)**: Depends on Setup (`T001`) — `T002` BLOCKS all user stories; `T003` runs in parallel with `T002` and blocks `T005`.
- **User Stories (Phases 3–7)**:
  - **US1 (Phase 3, P1 🎯 MVP)** (`T004`–`T005`): `T004` starts immediately after `T002`; `T005` depends on `T002`, `T003`, `T004`.
  - **US2 (Phase 4, P1)** (`T006`–`T011`): `T006`, `T007`, `T009` start immediately after `T002`; `T008` depends on US1 (`T005`); `T010` → `T011` wire and verify the full 23-tool server.
  - **US3 (Phase 5, P1)** (`T012`–`T014`): Extends `GliaMcpServer` (`src/mcp/mcpServer.ts`), `ownerTools.ts`, and `tests/integration/mcpServer.test.ts` cleanly after US2 (`T011`).
  - **US4 (Phase 6, P2)** (`T015`–`T016`): Independent after Foundational (`T002`) — can execute completely in parallel with US1–US3!
  - **US5 (Phase 7, P2)** (`T017`–`T018`): Depends on US3 (`T014`, complete `GliaMcpServer` with approval gating) and US4 (`T016`, `buildSystemPromptWrapper`).
- **Polish & Exit Gates (Phase 8)**: Depends on all User Stories (`T004`–`T018`) being complete (`T019`–`T022`).

### Dependency Graph

```mermaid
flowchart TD
    T001["Phase 1: Setup [ORCHESTRATOR] (T001)"] --> T002["Phase 2: src/types/phase3.ts [WORKER] (T002)"]
    T001 --> T003["Phase 2: getRawClient() [ORCHESTRATOR] (T003)"]

    T002 --> T004["US1: serverActions.test.ts [WORKER] (T004)"]
    T003 --> T005["US1: serverActions.ts [ORCHESTRATOR] (T005)"]
    T004 --> T005

    T002 --> T006["US2: memoryTools.ts [WORKER] (T006)"]
    T002 --> T007["US2: contextTools.ts [WORKER] (T007)"]
    T002 --> T009["US2: ownerTools.ts [ORCHESTRATOR] (T009)"]
    T005 --> T008["US2: serverTools.ts [ORCHESTRATOR] (T008)"]

    T006 --> T010["US2: mcpServer.test.ts [ORCHESTRATOR] (T010)"]
    T007 --> T010
    T008 --> T010
    T009 --> T010
    T010 --> T011["US2: mcpServer.ts [ORCHESTRATOR] (T011)"]

    T011 --> T012["US3: approval tests [ORCHESTRATOR] (T012)"]
    T012 --> T013["US3: TaskApprovalGate in mcpServer.ts [ORCHESTRATOR] (T013)"]
    T013 --> T014["US3: ask_owner gate transitions [ORCHESTRATOR] (T014)"]

    T002 --> T015["US4: systemPrompt.test.ts [WORKER] (T015)"]
    T015 --> T016["US4: systemPrompt.ts [WORKER] (T016)"]

    T014 --> T017["US5: copilotRunner.test.ts [ORCHESTRATOR] (T017)"]
    T016 --> T017
    T017 --> T018["US5: copilotRunner.ts [ORCHESTRATOR] (T018)"]

    T018 --> T019["Phase 8: src/index.ts exports [ORCHESTRATOR] (T019)"]
    T019 --> T020["Phase 8: E2E integration test [ORCHESTRATOR] (T020)"]
    T019 --> T021["Phase 8: FR-028/029 audit [ORCHESTRATOR] (T021)"]
    T020 --> T022["Phase 8: 4 Exit Gates [ORCHESTRATOR] (T022)"]
    T021 --> T022
```

### Parallel Opportunities

- **Wave 1 (Foundational, after `T001`)**:
  - `[WORKER]` builds `T002` (`src/types/phase3.ts`) in parallel with `[ORCHESTRATOR]` building `T003` (`src/types/phase2.ts` & `src/account/selfbotClient.ts`).
- **Wave 2 (Post-Foundational Multi-Stream Wave, after `T002`)**:
  - **`[WORKER]` Parallel Batch** (4 independent files): `T004` (`tests/unit/serverActions.test.ts`), `T006` (`src/mcp/tools/memoryTools.ts`), `T007` (`src/mcp/tools/contextTools.ts`), and `T015` → `T016` (`tests/unit/systemPrompt.test.ts` → `src/core/systemPrompt.ts`).
  - **`[ORCHESTRATOR]` Concurrent Track**: `T009` (`src/mcp/tools/ownerTools.ts`) starts immediately after `T002`; as soon as `T004` lands, `[ORCHESTRATOR]` implements `T005` (`src/account/serverActions.ts`) → `T008` (`src/mcp/tools/serverTools.ts`).
- **Wave 3 (MCP Server + Approval Gate + Runner)**:
  - Once `T006`, `T007`, `T008`, `T009` finish: `[ORCHESTRATOR]` executes `T010` → `T011` (US2) → `T012` → `T013` → `T014` (US3) → `T017` → `T018` (US5, once `T016` is also complete).
- **Wave 4 (Phase 8 Polish)**:
  - After `T019` (`src/index.ts`), `T020` (cross-module E2E test) and `T021` (FR-028/FR-029/SC-007 audit) run in parallel before final exit gates (`T022`).

---

## Parallel Execution Examples

### Wave 2: Dual-Agent Post-Foundational Parallelism

```text
[WORKER] Parallel Batch (after T002):
  - T004 [P] [US1] [WORKER] tests/unit/serverActions.test.ts
  - T006 [P] [US2] [WORKER] src/mcp/tools/memoryTools.ts
  - T007 [P] [US2] [WORKER] src/mcp/tools/contextTools.ts
  - T015 [P] [US4] [WORKER] tests/unit/systemPrompt.test.ts -> T016 [US4] [WORKER] src/core/systemPrompt.ts

[ORCHESTRATOR] Concurrent Track (after T002 & T003):
  - T009 [P] [US2] [ORCHESTRATOR] src/mcp/tools/ownerTools.ts
  -> then (as T004 finishes):
  - T005 [US1] [ORCHESTRATOR] src/account/serverActions.ts
  - T008 [P] [US2] [ORCHESTRATOR] src/mcp/tools/serverTools.ts
```

### Wave 4: Phase 8 Parallel Verification

```text
After T019 (src/index.ts):
  - T020 [P] [ORCHESTRATOR] Cross-module Phase 3 E2E test in tests/integration/mcpServer.test.ts
  - T021 [P] [ORCHESTRATOR] FR-028 / FR-029 / SC-007 Permanent Out-of-Scope & secret hygiene audit
  -> then T022 [ORCHESTRATOR] npm run lint && npm run typecheck && npm test && npm run build
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 1: Setup (`T001`).
2. Complete Phase 2: Foundational (`T002`–`T003`).
3. Complete Phase 3: User Story 1 (`T004`–`T005` — all 15 atomic server operations under Single-Guild, Pacing, and Plain-Text guards).
4. **STOP and VALIDATE**: Run `npx vitest run tests/unit/serverActions.test.ts` to verify all 15 atomic operations, TTL cache/invalidation, text-only reads, and structural guards independently.

### Incremental Delivery (Priority Order)

1. **Foundation** (Phases 1–2): Directory scaffolding, `src/types/phase3.ts`, and `SelfbotClient.getRawClient()`.
2. **P1 Server Execution & Local MCP Core** (Phases 3–5): US1 (`ServerActions`), US2 (`GliaMcpServer` + all 23 tools + `127.0.0.1` loopback bridge), US3 (structural fail-closed `TaskApprovalGate` & cancellation guard).
3. **P2 Prompt Wrapper & Headless Copilot CLI Runner** (Phases 6–7): US4 (`buildSystemPromptWrapper()`), US5 (`CopilotRunner` + `PausableTimer` + injectable spawner + secret redaction).
4. **Release Readiness** (Phase 8): `src/index.ts` exports, cross-module E2E test, FR-028/FR-029/SC-007 constitutional audit, and all 4 mandatory automated exit gates (`lint`, `typecheck`, `test`, `build`).

---

## Routing Summary

| Routing Tag | Agent | Scope | Task IDs | Count |
| --- | --- | --- | --- | --- |
| `[WORKER]` | GitHub Copilot | `src/types/phase3.ts`, `tests/unit/serverActions.test.ts`, `src/mcp/tools/memoryTools.ts`, `src/mcp/tools/contextTools.ts`, `tests/unit/systemPrompt.test.ts`, `src/core/systemPrompt.ts` | T002, T004, T006–T007, T015–T016 | 6 |
| `[ORCHESTRATOR]` | Neon Medium | Setup scaffolding, `src/types/phase2.ts`/`src/account/selfbotClient.ts` (`getRawClient?`), `src/account/serverActions.ts`, `src/mcp/tools/serverTools.ts`, `src/mcp/tools/ownerTools.ts`, `src/mcp/mcpServer.ts`, `tests/integration/mcpServer.test.ts`, `src/agent/copilotRunner.ts`, `tests/unit/copilotRunner.test.ts`, `src/index.ts` exports, FR-028/FR-029 audit & exit gates | T001, T003, T005, T008–T014, T017–T022 | 16 |
| **Total** | — | **All Phase 3 Tasks** | **T001–T022** | **22** |
