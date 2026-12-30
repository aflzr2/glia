# Quickstart & Validation Guide: Phase 3 — Atomic Server Actions, Local MCP Server, Prompt Wrapper & Headless Copilot Runner

**Feature Branch**: `003-mcp-server-and-copilot-bridge`  
**Date**: 2026-12-31  
**Plan**: [plan.md](./plan.md) | **Contracts**: [contracts/](./contracts/) | **Data Model**: [data-model.md](./data-model.md)

---

## 1. Prerequisites & Environment

- **Runtime**: Node.js `>= 20.0.0` (LTS)
- **Dependencies**: Installed via `npm install` (uses existing locked packages: `@modelcontextprotocol/sdk`, `zod`, `better-sqlite3`, `discord.js-selfbot-v13`, `vitest`, `eslint`, `typescript`). No new external npm packages are required for Phase 3.
- **No Live Credentials Required for Automated Validation**: All Phase 3 unit and integration tests run offline using injectable test seams (`ServerActionsTransport`, `InMemoryTransport` / `127.0.0.1` loopback HTTP bridge, `CopilotProcessSpawner`, in-memory SQLite `:memory:`, and fake clocks).

---

## 2. Mandatory Automated Exit Gates

All four constitutional exit gates MUST pass with zero errors before Phase 3 merges into `main`:

```bash
npm run lint
npm run typecheck
npm test
npm run build
```

Targeted Phase 3 test suites:

```bash
npx vitest run \
  tests/unit/systemPrompt.test.ts \
  tests/unit/serverActions.test.ts \
  tests/unit/copilotRunner.test.ts \
  tests/integration/mcpServer.test.ts
```

---

## 3. End-to-End Validation Scenarios

### Scenario A — All 15 Atomic Server Operations, Single-Guild Lock, Pacing & Plain-Text Safety (`tests/unit/serverActions.test.ts`)
- **Validates**: FR-001 through FR-011, SC-001, SC-002, SC-003.
- **Verification**:
  1. Invoke all 5 read-only operations (`listChannels`, `readMessages`, `searchMessages`, `getChannelInfo`, `getMemberInfo`) and all 10 mutating operations (`sendMessage`, `replyMessage`, `editMessage`, `deleteMessages`, `addReaction`, `clickButton`, `selectMenu`, `sendSlashCommand`, `manageChannel`, `manageRoles`) against a simulated `TARGET_GUILD_ID` (`1424000843795136645`) transport.
  2. Call `listChannels()` twice within TTL -> verify 2nd call hits `PacingMiddleware` cache (0 extra transport calls); execute each `manageChannel` mutation (`create`, `rename`, `archive`, `unarchive`, `lock`, `unlock`, `move_category`, `delete`) -> verify channel cache is invalidated immediately so the next `listChannels()` fetches fresh state.
  3. Invoke `readMessages()` and `searchMessages()` on channels containing plain text, third-party embeds, buttons, select menus, and image/file attachments -> verify clickable Discord links, ISO timestamps, author info, text-only embed summaries, component metadata, non-content attachment count/filenames only (0 attachment downloads/vision), and empty array `[]` on empty channels/misses.
  4. Attempt outbound `embeds`, `components`, `stickers`, `poll`, `attachments`, empty text, or `>2,000` chars on `sendMessage`/`replyMessage`/`editMessage` -> verify `PlainTextGuardError` thrown with 0 transport calls.
  5. Pass a foreign `guildId`, a channel belonging to another guild, a DM channel (`guildId: null`), or a foreign destination `parentId` on `manageChannel` -> verify `SingleGuildGuardError` thrown before any remote Discord call.
  6. Verify `deleteMessages` rejects empty/duplicate/malformed/`>50` IDs up front and paces every individual delete call through `PacingMiddleware`; verify `editMessage` rejects non-author messages; verify `clickButton`/`selectMenu` reject missing/disabled components and out-of-range options and return immediately without waiting for third-party bot follow-ups.

### Scenario B — Mandatory System Prompt Wrapper (`tests/unit/systemPrompt.test.ts`)
- **Validates**: FR-022, FR-023, FR-024, SC-006.
- **Verification**:
  1. Generate wrapped prompts across matrix of `needApproval` (`true`/`false`), `latestTaskPointer` (present/absent), and `sourceChannelId` (present/absent).
  2. Assert presence of Dual-Language Rule (natural casual English in server with Arabic-to-English example; Arabic in Owner DM), Stealth/DM-Only Feedback Rule, `<@610106151060635649>`, `1424000843795136645`, and dynamic memory guidance.
  3. Assert that when `latestTaskPointer` has a `summary` and `entityRefs`, ONLY `taskId` and `status` plus `get_recent_task_context`/`search_task_history` guidance appear—ZERO prior summary text or raw transcripts are dumped into the prompt.
  4. Assert `sourceChannelId` and `https://discord.com/channels/1424000843795136645/<channelId>` appear when provided and are completely absent when omitted.

### Scenario C — Local MCP Server, 23 Tools, Structural `need-approval` Gate & Dual DM Resume (`tests/integration/mcpServer.test.ts`)
- **Validates**: FR-012 through FR-021, FR-025, SC-004, SC-005.
- **Verification**:
  1. Connect a real MCP `Client` via `InMemoryTransport` (and verify the `127.0.0.1` Streamable HTTP loopback bridge rejects missing/invalid `X-Glia-Session` headers with HTTP `401` and unbound sessions with HTTP `403`).
  2. Call `listTools()` -> assert exactly 23 tools registered and every `server_*` tool description reinforces both `TARGET_GUILD_ID` Single-Guild Lock and the Mandatory Dual-Language Rule.
  3. Test tool calls with no active session and after `session.close()` -> assert immediate sanitized rejection (`isError: true`, `no_active_session` / `session_closed`).
  4. Bind an approval-gated task (`needApproval: true`):
     - Verify read-only `server_*`, `memory_*`, context tools, `dm_owner`, and `ask_owner` succeed.
     - Verify **all 10** mutating `server_*` tools are blocked with `ApprovalRequiredError` before hitting Discord.
     - Call `ask_owner` without `mode` (defaults fail-closed to `'ask_owner'`) and resolve via `bot_dm` -> verify mutating tools remain **blocked**.
     - Call `ask_owner` with `mode: 'need-approval'` and resolve via either `user_dm` or `bot_dm` -> verify mutating tools **unlock** and succeed, while `EntityRefCollector` records deduplicated refs (capped at 25).
     - Bind a fresh approval-gated task -> verify zero approval leakage from the previous task; resolve `mode: 'need-approval'` with `"الغ"` / `"cancel"` or timeout -> verify gate latches permanently `'blocked'` and cannot be reopened by subsequent `ask_owner` calls.
  5. Exercise `memory_save` (including upsert-by-key update), `memory_search`, `memory_list`, `memory_delete`, `get_recent_task_context`, `search_task_history`, and `dm_owner` (verifying `ownerNotified` flips to `true`).

### Scenario D — Headless Copilot CLI Runner, Pausable Timeout, Cancellation & Secret Hygiene (`tests/unit/copilotRunner.test.ts`)
- **Validates**: FR-025 through FR-028, SC-007.
- **Verification**:
  1. Inject a fake `CopilotProcessSpawner` into `CopilotRunner` and execute a task -> verify local `127.0.0.1` MCP bridge starts, CLI receives least-privilege flags (`-p`, `-s`, `--stream off`, `--no-color`, `--no-ask-user`, `--no-custom-instructions`, `--no-auto-update`, `--disable-builtin-mcps`, `--additional-mcp-config`, `--allow-tool=glia`), system prompt wrapper is injected, `HeadlessRunOutcome` includes `entityRefs` and `ownerNotified`, and bridge + session tear down cleanly on exit.
  2. Verify `BOT_TOKEN` and `USER_TOKEN` are completely absent from spawned `request.env` and `request.args`, and that any simulated token appearing in stdout, stderr, or thrown error messages is replaced with `[REDACTED]`.
  3. Simulate an `ask_owner` wait lasting longer than `COPILOT_CLI_TIMEOUT_MS` -> verify the active execution timer pauses during owner wait and resumes afterward without prematurely killing the process.
  4. Simulate an active execution hang exceeding `COPILOT_CLI_TIMEOUT_MS` and an `AbortSignal` cancellation -> verify `SIGTERM` is sent immediately, `SIGKILL` escalates after `killGraceMs` if the process ignores `SIGTERM`, MCP session + loopback bridge close cleanly, and runner settles with `timedOut: true` (`failed`) or `cancelled`.
