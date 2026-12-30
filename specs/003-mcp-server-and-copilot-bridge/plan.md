# Implementation Plan: Atomic Server Operations, Local MCP Server, Mandatory Prompt Wrapper, and Headless Copilot CLI Runner

**Branch**: `003-mcp-server-and-copilot-bridge` | **Date**: 2026-12-31 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/003-mcp-server-and-copilot-bridge/spec.md`

## Summary

Phase 3 delivers Glia's general-purpose Discord execution primitives, in-process local MCP Server, Mandatory System Prompt Wrapper, and Headless GitHub Copilot CLI Runner on top of Phase 1's SQLite repositories/`TaskQueue`/`InteractionBus` and Phase 2's `SelfbotClient`/guards/`PacingMiddleware`/`OwnerDmSender`:

1. **Shared Phase 3 DTOs, Constants, Secret Redaction & Typed Errors** (`src/types/phase3.ts`): Operational bounds (`25`/`100` read/search, `50` delete cap, `25` auto-collected `entityRefs` cap, `3,000` ms `SIGTERM -> SIGKILL` grace window), 15 `server_*` + 8 bridge/memory/context tool DTOs, `ServerActionsTransport` & `CopilotProcessSpawner` seams, dual-token secret redaction (`redactSecrets`, `sanitizeErrorWithSecrets`, `buildSanitizedChildEnv`), and typed errors (`ServerActionError`, `ApprovalRequiredError`, `McpSessionError`, `CopilotRunnerError`).
2. **15 Atomic General-Purpose Server Operations** (`src/account/serverActions.ts`): 5 read-only (`server_list_channels`, `server_read_messages`, `server_search_messages`, `server_get_channel_info`, `server_get_member_info`) and 10 mutating/interactive (`server_send_message`, `server_reply_message`, `server_edit_message`, `server_delete_messages`, `server_add_reaction`, `server_click_button`, `server_select_menu`, `server_send_slash_command`, `server_manage_channel`, `server_manage_roles`) operations strictly routed through `SingleGuildGuard` (including channel & parent-category guild ownership resolution), fixed `1,000–2,000` ms `PacingMiddleware` (with channel-list TTL caching and immediate invalidation on `server_manage_channel` mutations), and `PlainTextGuard` (zero outbound embeds/components/attachments; strictly text-only reads with zero attachment downloads or vision), backed by an injectable `ServerActionsTransport` adapter and a `createSelfbotServerActionsTransport()` adapter sharing the single live `SelfbotClient`.
3. **Mandatory System Prompt Wrapper** (`src/core/systemPrompt.ts`): Injects the Mandatory Dual-Language Rule (casual English inside server, Arabic in Owner DM), Strict Stealth & DM-Only Feedback Rule, Owner `<@OWNER_USER_ID>` and Target Guild `TARGET_GUILD_ID` locks, `need-approval` instructions, dynamic memory usage guidance, a compact latest-task pointer (`taskId` and `status` only—never raw history or prior summaries), and conditional `sourceChannelId` + clickable link strictly when invoked inside `TARGET_GUILD_ID`.
4. **In-Process Local MCP Server & 23 Tool Registrations** (`src/mcp/mcpServer.ts`, `src/mcp/tools/{serverTools,ownerTools,memoryTools,contextTools}.ts`): Hosts `@modelcontextprotocol/sdk` `McpServer` (`registerTool`) strictly inside the Glia core process over a local-only boundary (`127.0.0.1` ephemeral port `StreamableHTTPServerTransport` protected by a per-run constant-time `X-Glia-Session` header token, instantiating a fresh `McpServer` bound to `GliaMcpServer`'s shared `executeTool()` dispatcher per transport/request to respect SDK single-transport constraints, plus `connectTransport()` for `InMemoryTransport` testing). Enforces single active task session binding, structural per-task fail-closed `TaskApprovalGate` (blocking all 10 mutating `server_*` tools until explicit `ask_owner(mode: 'need-approval')` resolves `replied`, permanently latching `blocked` on cancel/timeout), automatic `EntityRefCollector` (capped at 25, schema-compatible with `TaskRepository`), and `ownerNotified` tracking on `dm_owner`.
5. **Headless GitHub Copilot CLI Runner** (`src/agent/copilotRunner.ts`): Spawns headless `copilot` via an injectable `CopilotProcessSpawner` seam (`shell: false`, least-privilege `--disable-builtin-mcps`, `--no-ask-user`, `--no-custom-instructions`, `--additional-mcp-config`, `--allow-tool=glia`), strips `BOT_TOKEN` and `USER_TOKEN` from child env, enforces a pausable `COPILOT_CLI_TIMEOUT_MS` execution countdown that pauses while waiting inside `ask_owner`, terminates cleanly (`SIGTERM` -> `3,000` ms -> `SIGKILL`) on timeout or `AbortSignal`, tears down the MCP session & loopback bridge unconditionally, and returns secret-redacted `HeadlessRunOutcome` (`status`, `summary`, `entityRefs`, `ownerNotified`) to the sequential `TaskQueue` caller.

All technical decisions are documented in [research.md](./research.md), entities and state transitions in [data-model.md](./data-model.md), module interfaces in [contracts/](./contracts/), and end-to-end verification scenarios in [quickstart.md](./quickstart.md).

## Technical Context

**Language/Version**: Node.js 20+ (LTS) with TypeScript 5.8 (`strict: true`, `noUncheckedIndexedAccess: true`, native ESM `NodeNext`)

**Primary Dependencies**: `@modelcontextprotocol/sdk` (`1.32.3`, `^1.12.1` in `package.json`), `zod` (`^3.24.4`), `discord.js-selfbot-v13` (`^3.6.0`), Node.js built-ins (`node:http`, `node:crypto`, `node:child_process`, `node:stream`), Phase 1 & Phase 2 modules (`src/db/`, `src/core/`, `src/account/`)

**Storage**: Zero new SQLite tables or migrations; reuses Phase 1's `memories` (`MemoryRepository`) and `tasks` (`TaskRepository`) tables and Phase 2's in-memory `PacingMiddleware` TTL metadata cache

**Testing**: `vitest` (`^3.1.3`), `eslint` (`^9.26.0`), `tsc --noEmit`

**Target Platform**: Linux VPS (Node.js 20+ single-process core runtime, containerized via Docker / Docker Compose)

**Project Type**: Single Node.js/TypeScript backend service & internal tool/agent runtime (consumed by Phase 4 Bot commands, `/watch` engine, and `src/index.ts` bootstrap)

**Performance Goals**: Zero redundant Discord calls on cached `server_list_channels` within TTL; strictly serialized `1,000–2,000` ms inter-call pacing on all remote Discord operations; sub-50 ms local loopback MCP tool dispatch overhead; bounded `stdout`/`stderr` capture (64 KiB) and bounded `entityRefs` collection (`<= 25`)

**Constraints**: Single-process local-only MCP boundary (`127.0.0.1` ephemeral port + per-run `X-Glia-Session` token); Single-Guild Lock to `TARGET_GUILD_ID`; Plain-Text-Only User Account outbound; strictly text-only reads (zero attachment vision); structural fail-closed `need-approval` gating; pausable `COPILOT_CLI_TIMEOUT_MS` during `ask_owner`; zero `BOT_TOKEN` or `USER_TOKEN` in child env/prompts/outputs/errors; zero of the 13 constitutional Permanent Out-of-Scope features

**Scale/Scope**: Single-owner personal assistant (`OWNER_USER_ID=610106151060635649`), single locked server (`TARGET_GUILD_ID=1424000843795136645`), 1 active sequential task at a time, 15 atomic server operations, 23 unified MCP tools

## Constitution Check

*GATE: Evaluated before Phase 0 research and re-evaluated after Phase 1 design.*

### Pre-Phase 0 & Post-Phase 1 Gate Matrix

| Principle / Gate | Applicability to Phase 3 | Pre-Design Status | Post-Design Status | Design Enforcement |
| --- | --- | --- | --- | --- |
| **I. Strict Owner Lock** | Owner DM tools (`dm_owner`, `ask_owner`) & prompt identity | PASS | PASS | `dm_owner`/`ask_owner` route strictly through `OwnerDmSender` (locked to `OWNER_USER_ID`) and `InteractionBus` (owner-only resolution); system prompt injects exact `<@OWNER_USER_ID>` mention format. |
| **II. Strict Single-Guild Lock** | All 15 `server_*` operations, tool descriptions & prompt | PASS | PASS | Every `server_*` operation validates explicit `guildId` and resolves target channel & parent-category guild ownership through `SingleGuildGuard` (`TARGET_GUILD_ID`) before hitting Discord; foreign/DM channels rejected with `SingleGuildGuardError`; `sourceChannelId` injected only when present. |
| **III. Strict Stealth & DM-Only Feedback** | System prompt, `dm_owner`/`ask_owner`, runner error handling | PASS | PASS | System prompt codifies Stealth/DM-Only Feedback; `dm_owner` & `ask_owner` deliver plain text strictly to Owner DM with zero server-channel fallback; runner returns `HeadlessRunOutcome` (`ownerNotified`) to queue caller and never posts in server channels. |
| **IV. Mandatory Dual-Language Rule** | System prompt wrapper & all 15 `server_*` tool descriptions | PASS | PASS | `buildSystemPromptWrapper()` injects verbatim Dual-Language Rule (casual English in server with Arabic-to-English example; Arabic in Owner DM) on every run; every `server_*` tool description reinforces natural casual English inside server. |
| **V. Plain-Text-Only User Account Safety** | `server_send_message`, `server_reply_message`, `server_edit_message`, `dm_owner`, `ask_owner` | PASS | PASS | Outbound text tools validate every payload through `PlainTextGuard` (1–2,000 chars plain text only; zero embeds/components/stickers/polls); `ask_owner` sends strictly plain-text Arabic DMs (zero approval buttons). |
| **VI. Dual DM Reply Routing & Approval Gating** | `ask_owner` & structural `TaskApprovalGate` in MCP server | PASS | PASS | `ask_owner` awaits owner reply from either `user_dm` or `bot_dm` via `InteractionBus`; defaults fail-closed to `mode: 'ask_owner'`; structural `TaskApprovalGate` blocks all 10 mutating `server_*` tools on `needApproval: true` tasks until explicit `mode: 'need-approval'` resolves `replied`, and latches permanently `'blocked'` on cancel/timeout. |
| **VII. Fixed Natural Pacing & Sequential Execution** | All 15 `server_*` operations & single-session MCP server | PASS | PASS | Every remote Discord call routes through Phase 2's fixed `1,000–2,000` ms `PacingMiddleware` (including per-message deletes in `server_delete_messages`); `server_list_channels` uses TTL cache invalidated immediately by `server_manage_channel`; MCP server binds strictly 1 active task session at a time. |
| **VIII. Token-Efficient Follow-Up Context** | `systemPrompt.ts` & `contextTools.ts` | PASS | PASS | System prompt injects ONLY compact latest-task pointer (`taskId` + `status`), never prior summaries or raw transcripts; `get_recent_task_context` & `search_task_history` fetch compact records strictly on demand; `EntityRefCollector` captures <=25 structured refs automatically. |
| **IX. Full Atomic Tool Freedom (Zero Hardcoded Workflows)** | `serverActions.ts`, `serverTools.ts`, `memoryTools.ts` | PASS | PASS | Exposes 15 general-purpose atomic Discord operations + 4 upsert-capable SQLite memory tools; zero hardcoded ticket or domain workflows. |
| **X. Secret Hygiene** | `copilotRunner.ts`, `mcpServer.ts`, `serverActions.ts`, `systemPrompt.ts` | PASS | PASS | `buildSanitizedChildEnv()` strips `BOT_TOKEN` & `USER_TOKEN` before spawn; prompt wrapper never receives tokens; `redactSecrets()` & `sanitizeErrorWithSecrets()` scrub both tokens from stdout, stderr, tool errors, runner errors, and `HeadlessRunOutcome.summary`. |
| **Approved Technical Stack** | Node 20+, TS strict ESM, `@modelcontextprotocol/sdk`, `zod`, `vitest` | PASS | PASS | Uses strictly locked approved packages already installed in `package.json`; zero unapproved dependencies added. |
| **13 Permanent Out-of-Scope Exclusions** | Audited across all Phase 3 contracts & data model (FR-029) | PASS | PASS | Explicitly audited in [data-model.md](./data-model.md) Section 4; 0 of 13 forbidden capabilities exist (including #1, #3, #4, #5, #6, #7, #8, #11, #12). |
| **4 Mandatory Automated Exit Gates** | `lint`, `typecheck`, `test`, `build` | PASS | PASS | All 4 gates + 4 Phase 3 unit/integration test suites verified in [quickstart.md](./quickstart.md). |

**Gate Decision**: **PASS** (Zero violations pre-design and post-design; ready for `/speckit-tasks`).

## Project Structure

### Documentation (this feature)

```text
specs/003-mcp-server-and-copilot-bridge/
├── plan.md                                     # This implementation plan
├── research.md                                 # Phase 0 technical decisions & trade-offs
├── data-model.md                               # Entities, state machine, error catalog & OOS audit
├── quickstart.md                               # Exit gates & runnable validation scenarios
├── contracts/
│   ├── server-actions.md                       # 15 atomic Discord operations & injectable transport contract
│   ├── mcp-server-and-tools.md                 # In-process MCP server, loopback bridge, approval gate & 23 tools
│   └── system-prompt-and-runner.md             # Mandatory prompt wrapper & headless Copilot CLI runner contract
├── checklists/
│   └── requirements.md                         # Spec quality checklist
└── tasks.md                                    # Generated later by /speckit-tasks (NOT created here)
```

### Source Code (repository root)

Strictly aligned with `PLAN.md` Section 7 project layout for Phase 3:

```text
src/
├── index.ts                          # Re-export Phase 3 public modules alongside Phase 1 & Phase 2 exports
├── types/
│   ├── phase1.ts                     # Existing Phase 1 shared types & errors (reused)
│   ├── phase2.ts                     # Existing Phase 2 shared types & errors (reused; optional getRawClient on SelfbotTransportClient)
│   └── phase3.ts                     # Shared Phase 3 constants, DTOs, transport/spawner seams, secret redaction & typed errors
├── core/
│   ├── interactionBus.ts             # Existing Phase 1 InteractionBus
│   ├── taskQueue.ts                  # Existing Phase 1 TaskQueue
│   ├── messageFormatter.ts           # Existing Phase 2 Discord link builders (reused)
│   └── systemPrompt.ts               # Mandatory Dual-Language, Stealth, Owner/Guild, need-approval, pointer & channel wrapper
├── account/
│   ├── guildGuard.ts                 # Existing Phase 2 SingleGuildGuard (reused)
│   ├── plainTextGuard.ts             # Existing Phase 2 PlainTextGuard (reused)
│   ├── pacingMiddleware.ts           # Existing Phase 2 PacingMiddleware & TTL cache (reused)
│   ├── ownerDmSender.ts              # Existing Phase 2 OwnerDmSender (reused)
│   ├── selfbotClient.ts              # Existing Phase 2 SelfbotClient (optional non-breaking getRawClient() for live adapter)
│   └── serverActions.ts              # 15 atomic Discord operations + createSelfbotServerActionsTransport()
├── mcp/
│   ├── mcpServer.ts                  # GliaMcpServer (@modelcontextprotocol/sdk), loopback HTTP bridge, session binding, TaskApprovalGate & EntityRefCollector
│   └── tools/
│       ├── serverTools.ts            # 15 server_* MCP tool registrations (Dual-Language + Single-Guild descriptions)
│       ├── ownerTools.ts             # dm_owner & ask_owner MCP tool registrations
│       ├── memoryTools.ts            # memory_save, memory_search, memory_list, memory_delete MCP tool registrations
│       └── contextTools.ts           # get_recent_task_context & search_task_history MCP tool registrations
└── agent/
    └── copilotRunner.ts              # Headless GitHub Copilot CLI runner, injectable spawner, PausableTimer, AbortSignal & redaction

tests/
├── unit/
│   ├── systemPrompt.test.ts          # Dual-language, stealth, IDs, need-approval, compact pointer, sourceChannelId & zero-dump checks
│   ├── serverActions.test.ts         # All 15 ops, guild lock, pacing, TTL cache/invalidation, plain-text guard, text-only reads & edge cases
│   └── copilotRunner.test.ts         # Mock spawner, MCP bridge wiring, pausable timeout, SIGTERM->SIGKILL, AbortSignal & secret redaction
└── integration/
    └── mcpServer.test.ts             # Real MCP Client (InMemoryTransport + 127.0.0.1 auth), all 23 tools, approval gate latch & dual DM resume
```

**Structure Decision**: Single TypeScript ESM project matching `PLAN.md` Section 7 verbatim, introducing `src/types/phase3.ts` to house Phase 3 DTOs, seams, constants, secret redaction helpers, and typed errors without circular imports across `src/account/`, `src/core/`, `src/mcp/`, and `src/agent/`. All relative imports MUST use explicit `.js` extensions per `tsconfig.json` (`"module": "NodeNext"`).

## Phase 3 Module Dependency Architecture

```mermaid
flowchart TD
    P1["Phase 1: types/phase1, MemoryRepository, TaskRepository, TaskQueue, InteractionBus"]
    P2["Phase 2: types/phase2, SingleGuildGuard, PlainTextGuard, PacingMiddleware, MessageFormatter, OwnerDmSender, SelfbotClient"]
    P3Types["src/types/phase3.ts"]
    ServerActions["src/account/serverActions.ts"]
    SystemPrompt["src/core/systemPrompt.ts"]
    McpServer["src/mcp/mcpServer.ts"]
    ServerTools["src/mcp/tools/serverTools.ts"]
    OwnerTools["src/mcp/tools/ownerTools.ts"]
    MemoryTools["src/mcp/tools/memoryTools.ts"]
    ContextTools["src/mcp/tools/contextTools.ts"]
    CopilotRunner["src/agent/copilotRunner.ts"]

    P3Types --> P1
    P3Types --> P2
    ServerActions --> P3Types
    ServerActions --> P2
    SystemPrompt --> P3Types
    SystemPrompt --> P2
    ServerTools --> P3Types
    ServerTools --> ServerActions
    OwnerTools --> P3Types
    OwnerTools --> P2
    MemoryTools --> P3Types
    MemoryTools --> P1
    ContextTools --> P3Types
    ContextTools --> P1
    McpServer --> P3Types
    McpServer --> ServerTools
    McpServer --> OwnerTools
    McpServer --> MemoryTools
    McpServer --> ContextTools
    CopilotRunner --> P3Types
    CopilotRunner --> SystemPrompt
    CopilotRunner --> McpServer
    CopilotRunner --> P1
```

### Key Cross-Module Integration Invariants
1. **Single-Process Shared Runtime**: `GliaMcpServer` runs inside the Glia core process and binds directly to the live `ServerActions`, `OwnerDmSender`, `MemoryRepository`, and `TaskRepository`—zero second User Account session is ever created.
2. **Layered Guard Ordering on Every Tool Call**:
   - Loopback HTTP layer: path `/mcp` → timing-safe `X-Glia-Session` check (`401`) → active session check (`403`).
   - MCP tool wrapper: active non-closed session check (`McpSessionError`) → cancellation check for mutating tools (`McpSessionError('task_cancelled')`) → structural `TaskApprovalGate` check for mutating `server_*` tools (`ApprovalRequiredError`) → Zod input validation → handler execution → automatic `EntityRefCollector` recording → secret redaction on any error.
   - `ServerActions` layer: synchronous `SingleGuildGuard` + snowflake validation → `PlainTextGuard` (for text writes) → `assertReady()` → channel/parent guild ownership validation via `SingleGuildGuard` → `PacingMiddleware` execution (or TTL cache lookup/invalidation).
3. **Timer Pause/Resume Across `ask_owner`**: `CopilotRunner` registers `onOwnerWaitStart` / `onOwnerWaitEnd` callbacks when calling `mcpServer.bindSession()`. Whenever `ask_owner` awaits `TaskExecutionContext.waitForOwner()`, `PausableTimer` freezes the active `COPILOT_CLI_TIMEOUT_MS` countdown and resumes the remaining budget in `finally` upon reply/cancel/timeout—preventing 5-minute active execution timeouts from aborting legitimate 20-minute owner waits.
4. **Queue Handoff & No Duplicate DMs**: `CopilotRunner.run()` returns `HeadlessRunOutcome` (`{ status, summary, entityRefs, ownerNotified, exitCode, timedOut }`) with both `BOT_TOKEN` and `USER_TOKEN` scrubbed. The sequential `TaskQueue` caller owns terminal persistence (`TaskRepository.transitionStatus`) and fallback Arabic Owner DM notification whenever `!ownerNotified` or on failure/timeout.

## Complexity Tracking

No Constitution Check violations exist. Zero complexity exceptions required.
