# Phase 0 Research: Atomic Server Operations, Local MCP Server, System Prompt Wrapper, and Headless Copilot CLI Runner

**Feature Branch**: `003-mcp-server-and-copilot-bridge`  
**Date**: 2026-12-31  
**Spec**: [spec.md](./spec.md)

## 1. Local MCP Server Transport & In-Process Session Binding

- **Decision**: Host `@modelcontextprotocol/sdk` (`1.32.3` installed; `McpServer.registerTool()`) **strictly inside the single Glia core Node.js process**, supporting two local-only transport bindings:
  1. **Production / CLI Subprocess Transport (`127.0.0.1` Ephemeral Loopback Streamable HTTP)**: Spin up a Node `node:http` server bound exclusively to `127.0.0.1` on an OS-assigned ephemeral port (`port: 0`) serving `/mcp` via `@modelcontextprotocol/sdk/server/streamableHttp.js` (`StreamableHTTPServerTransport`). Each task run generates a cryptographically random 32-byte hex session token (`crypto.randomBytes(32).toString('hex')`) passed to the headless Copilot CLI via `--additional-mcp-config` HTTP headers (`X-Glia-Session`) and validated on every HTTP request using `crypto.timingSafeEqual`.
  2. **In-Process / Automated Testing Transport (`InMemoryTransport`)**: Expose `connectTransport(transport)` on `GliaMcpServer` so integration tests (`tests/integration/mcpServer.test.ts`) can connect a real MCP `Client` over `@modelcontextprotocol/sdk/inMemory.js` (`InMemoryTransport.createLinkedPair()`) deterministically without opening sockets—while dedicated loopback transport tests also verify `127.0.0.1` header authentication, inactive-session rejection, and teardown.
- **Rationale**:
  - `discord.js-selfbot-v13` holds a single live WebSocket User Account session, and `PacingMiddleware`, `InteractionBus`, and `better-sqlite3` live in the Glia core runtime process. Spawning a separate `stdio` MCP child process would either force opening a forbidden second User Account login or require a custom IPC relay layer.
  - Copilot CLI natively supports `--additional-mcp-config` with `{ "mcpServers": { "glia": { "type": "http", "url": "http://127.0.0.1:<port>/mcp", "headers": { "X-Glia-Session": "<token>" }, "tools": ["*"] } } }` (verified directly against installed `copilot help mcp`).
  - Binding strictly to `127.0.0.1` with a per-run ephemeral port and constant-time session header guarantees zero external network exposure and immediate rejection of any request arriving without an active bound task or after session teardown.
  - Using `McpServer.registerTool()` avoids the `@deprecated` `McpServer.tool()` overloads in `@modelcontextprotocol/sdk` v1.32.3 and integrates directly with the project's existing `zod` (`^3.24.4`) dependency.
- **Alternatives Considered**:
  - *Separate `stdio` MCP server child process*: Rejected because it cannot share the live in-process `SelfbotClient`, `PacingMiddleware` queue/cache, or `InteractionBus` without inventing a second custom IPC protocol.
  - *Unix domain socket*: Rejected because Copilot CLI's `--additional-mcp-config` remote MCP schema accepts `http`/`sse` URLs, not raw Unix socket paths.
  - *Unauthenticated `localhost` HTTP endpoint kept open across idle runs*: Rejected because idle requests could attempt tool invocations without a bound task session or from unrelated local processes.

## 2. Headless GitHub Copilot CLI Invocation & Least-Privilege Flags

- **Decision**: Invoke the configured `COPILOT_CLI_PATH` (default `copilot`) via Node `child_process.spawn` (with `shell: false`) behind an injectable `CopilotProcessSpawner` seam, passing non-interactive, least-privilege flags verified against the installed Copilot CLI:
  - `-p <combinedPrompt>` — non-interactive prompt execution (exits on completion)
  - `-s` (`--silent`) — emit only the assistant response on stdout (no banner/stats noise)
  - `--stream off` — disable streaming chunks for clean buffered capture
  - `--no-color` — strip ANSI escape codes
  - `--no-ask-user` — disable Copilot's built-in interactive question UI so the model always uses Glia's `ask_owner` MCP tool
  - `--no-custom-instructions` — prevent workspace `AGENTS.md` / repo instructions from overriding Glia's mandatory stealth and dual-language prompt rules
  - `--no-auto-update` — prevent background CLI self-updates inside Docker/VPS runtime
  - `--disable-builtin-mcps` — disable built-in GitHub MCP servers so the assistant only interacts with Glia's 23 tools
  - `--additional-mcp-config <json>` — wire the ephemeral `glia` loopback MCP server URL + `X-Glia-Session` header
  - `--allow-tool=glia` — grant non-interactive permission **strictly** to the `glia` MCP server tools (leaving shell/file/URL tools denied by default because `--allow-all-tools` is intentionally NOT passed)
- **Rationale**:
  - Disabling built-in MCPs, disabling `ask_user`, disabling workspace custom instructions, and scoping `--allow-tool=glia` creates strong defense-in-depth: the headless assistant cannot execute arbitrary shell commands, read `.env`, or bypass Glia's MCP guard layers.
  - Using `shell: false` prevents shell metacharacter injection from arbitrary owner prompts containing quotes, backticks, or Arabic/Unicode text.
  - An injectable `CopilotProcessSpawner` seam allows unit and integration tests to deterministically exercise normal completion, MCP tool calls, active-timer pausing during `ask_owner`, timeout termination + `SIGKILL` escalation, `AbortSignal` cancellation, non-zero exit handling, and secret redaction without requiring live Copilot credentials or external network access.
- **Alternatives Considered**:
  - *Passing `--allow-all-tools` or `--yolo`*: Rejected because it would unnecessarily grant shell and filesystem access to an LLM operating on untrusted Discord server messages.
  - *Passing `BOT_TOKEN` / `USER_TOKEN` via environment and relying on `--secret-env-vars`*: Rejected because Constitutional Principle X requires that secrets never enter the child process environment at all; we explicitly strip `BOT_TOKEN` and `USER_TOKEN` before spawn AND redact them from all outputs/errors as defense-in-depth.

## 3. Pausable Execution Timeout (`COPILOT_CLI_TIMEOUT_MS`) vs. Owner Wait (`INTERACTION_TIMEOUT_MS`)

- **Decision**: Implement an active-execution countdown timer (`PausableTimer`) inside `CopilotRunner` initialized to `COPILOT_CLI_TIMEOUT_MS` (default `300,000` ms / 5 min). Wire lifecycle hooks (`onOwnerWaitStart` / `onOwnerWaitEnd`) on the active MCP session so that whenever `ask_owner` enters `TaskExecutionContext.waitForOwner()`, the runner pauses the CLI execution timer (recording elapsed active ms and clearing the `setTimeout`), and immediately resumes the remaining budget in `finally` once `waitForOwner()` settles. On timeout or `AbortSignal` cancellation, send `SIGTERM` to the child process, wait a grace window (`DEFAULT_PROCESS_KILL_GRACE_MS = 3_000` ms), and escalate to `SIGKILL` if the process has not exited.
- **Rationale**:
  - `INTERACTION_TIMEOUT_MS` defaults to 20 minutes (`1,200,000` ms) while `COPILOT_CLI_TIMEOUT_MS` defaults to 5 minutes (`300,000` ms). Without pausing the CLI timer during `ask_owner`, legitimate owner replies taking more than 5 minutes would be killed prematurely.
  - Bounding total owner wait via `InteractionBus`'s own timer while bounding active model/tool execution via `PausableTimer` guarantees every run terminates in bounded time with zero orphan processes.
- **Alternatives Considered**:
  - *Resetting the CLI timeout to full `COPILOT_CLI_TIMEOUT_MS` after every `ask_owner`*: Rejected because repeated clarifying questions could extend total active runtime indefinitely; pausing/resuming the remaining budget is strictly bounded.
  - *Using `max(COPILOT_CLI_TIMEOUT_MS, INTERACTION_TIMEOUT_MS)` as a flat timer*: Rejected because a hung non-waiting CLI process would then sit stuck for 20 minutes instead of 5 minutes.

## 4. Structural `need-approval` Gate & Fail-Closed State Machine

- **Decision**: Encapsulate per-task approval gating inside `TaskApprovalGate` owned by the active `ToolExecutionContext` (instantiated fresh for every task run, never persisted across tasks):
  - When `task.needApproval === false`: initial state is `'not_required'` (all 10 mutating `server_*` tools permitted unless the task's `AbortSignal` is aborted).
  - When `task.needApproval === true`: initial state is `'required'`. All 10 mutating `server_*` tools immediately throw `ApprovalRequiredError` before contacting `ServerActions` or Discord. Read-only `server_*`, `memory_*`, context tools, `dm_owner`, and `ask_owner` remain permitted.
  - `ask_owner` defaults **fail-closed** to `mode: 'ask_owner'` when `mode` is omitted.
  - Transition `'required' -> 'approved'` occurs **only** when `ask_owner` is called with explicit `mode: 'need-approval'` and `waitForOwner()` returns `status: 'replied'`.
  - Transition `'required' -> 'blocked'` occurs when `ask_owner` with `mode: 'need-approval'` returns `status: 'cancelled'` or `status: 'timed_out'` on an approval-gated task. Once in `'blocked'`, the gate is permanently latched for that task: no subsequent `ask_owner` call can transition it to `'approved'`, and any mutating `server_*` call throws `ApprovalRequiredError('blocked')`.
  - Additionally, every mutating `server_*` tool checks `signal.aborted` before executing and rejects with `McpSessionError('task_cancelled')` if the task has been cancelled.
- **Rationale**:
  - Enforcing approval structurally inside the MCP server guarantees zero accidental writes even if the LLM ignores system prompt instructions, uses clarifying-question `ask_owner` first, or attempts to retry after owner cancellation/timeout.
- **Alternatives Considered**:
  - *Prompt-only `need-approval` enforcement*: Rejected by Constitutional Principle VI and FR-018 because LLM compliance alone is not a structural safety boundary.
  - *Unlocking mutations on any `ask_owner` reply*: Rejected because a clarifying question (e.g., asking which category holds tickets) must not authorize server mutations before the action plan is reviewed.

## 5. Injectable Discord Guild Transport Adapter for `ServerActions`

- **Decision**: Build `ServerActions` (`src/account/serverActions.ts`) on top of Phase 2's `SingleGuildGuard`, `PacingMiddleware`, `PlainTextGuard`, and `SelfbotClient` readiness/sanitization primitives, backed by an injectable `ServerActionsTransport` interface (`src/types/phase3.ts`). Provide `createSelfbotServerActionsTransport(rawClient)` to adapt the live `discord.js-selfbot-v13` `Client` instance (exposed via a non-breaking optional `getRawClient?()` method on `SelfbotTransportClient` / `SelfbotClient`) into `ServerActionsTransport`:
  - Uses `discord.js-selfbot-v13`'s verified native methods: `channel.messages.fetch()`, `guild.channels.fetch()` / active threads, `guild.members.fetch()`, `channel.send()` / `message.reply()` / `message.edit()` (strictly via `toSelfbotSendOptions(plainTextGuard.validate(...))`), `message.delete()`, `message.react()`, `message.clickButton()`, `message.selectMenu()`, `channel.sendSlash()`, `guild.channels.create()`, `channel.setName()` / `setParent()` / `setArchived()` / `setLocked()` / `delete()`, and `member.roles.add()` / `remove()`.
  - Every channel-scoped operation resolves the target channel's guild ID first via `transport.resolveChannelGuild(channelId)` (returning `{ id, guildId, type }`) and validates it synchronously via `SingleGuildGuard.assertChannelInTargetGuild()` **before** issuing any remote read/write call—ensuring foreign guild channels and DM channels are always rejected even when callers omit `guildId`.
  - Channel-list reads use `PacingMiddleware.getCachedOrFetch()` with explicit keys (`${targetGuildId}:channels:list` and `${targetGuildId}:channels:list:archived`); every successful `server_manage_channel` mutation invalidates both keys immediately.
  - `server_read_messages` and `server_search_messages` extract strictly text-only `MessageSnapshot` fields (clickable link, ISO timestamp, author metadata, plain-text content, text-only embed summaries, button/select-menu component metadata, and non-content attachment count/filenames only—zero attachment downloads or vision).
  - `server_click_button`, `server_select_menu`, and `server_send_slash_command` remain strictly atomic—returning structured submission confirmation immediately without blocking for third-party bot follow-up messages.
- **Rationale**:
  - Separating `ServerActions` guard/pacing/validation orchestration from raw `discord.js-selfbot-v13` object graphs makes all 15 operations 100% unit-testable with an in-memory mock transport while keeping production wiring thin and zero-duplication with the single live User Account session.
- **Alternatives Considered**:
  - *Direct `discord.js-selfbot-v13` calls inside MCP tool handlers*: Rejected because it couples MCP protocol handling to Discord client internals and makes unit testing all 15 operations fragile and slow.
  - *Opening a second `discord.js-selfbot-v13` client inside the MCP server*: Rejected by Clarification #1 and Constitutional Principle VII (single User Account session + shared pacing queue).

## 6. Automatic `entityRefs` Collection & Queue Handoff (`HeadlessRunOutcome`)

- **Decision**: Attach an `EntityRefCollector` (deduplicated by `${type}:${id}`, insertion-ordered, capped at `MAX_COLLECTED_ENTITY_REFS = 25`, labels truncated to `<= 120` chars, `channelId` attached strictly on `'message'` entries to match Phase 1's `TaskRepository` Zod schema) and an `ownerNotified: boolean` flag directly to the active `ToolExecutionContext`. Every successful `server_*` MCP tool records its touched channel/message/user/role references automatically; `dm_owner` sets `ownerNotified = true` on confirmed delivery. `CopilotRunner.run()` returns `HeadlessRunOutcome` (`{ status, summary, entityRefs, ownerNotified }`) with `summary` redacted against both `BOT_TOKEN` and `USER_TOKEN`.
- **Rationale**:
  - Eliminates fragile regex scraping of LLM free-text output for Discord IDs, strictly conforms to `TaskRepository`'s `entityRefSchema` (`type` in `channel | message | user | role`, `label` 1..120 chars, `channelId` only on `message`), and gives the sequential `TaskQueue` caller exact knowledge of whether `dm_owner` already notified the owner—preventing both duplicate Arabic DMs and silent failures.
- **Alternatives Considered**:
  - *Parsing Discord links out of Copilot stdout*: Rejected because the assistant may summarize in prose or emit links only inside `dm_owner` calls rather than stdout.
  - *Letting `CopilotRunner` write directly to `TaskRepository` and send fallback DMs*: Rejected because Phase 1's `TaskQueue` already owns terminal task transitions (`transitionStatus`) and cancellation/timeout reconciliation; returning `HeadlessRunOutcome` preserves clean single-responsibility ownership.

## 7. Secret Hygiene & Dual-Token Redaction

- **Decision**: Introduce `redactSecrets(text, secrets)` and `sanitizeErrorWithSecrets(error, secrets)` in `src/types/phase3.ts` (generalizing Phase 2's single-token `sanitizeUserToken` to scrub both `BOT_TOKEN` and `USER_TOKEN`, plus any non-empty configured secrets) and `buildSanitizedChildEnv(baseEnv, secrets)` to strip `BOT_TOKEN`, `USER_TOKEN`, and any environment variable whose value matches either secret before spawning the headless Copilot CLI process. Apply secret redaction to:
  1. Child process environment (omitted before spawn).
  2. Wrapped prompt output (verified never to receive tokens).
  3. Captured stdout and stderr streams and `HeadlessRunOutcome.summary`.
  4. All MCP tool error responses and `CopilotRunnerError` messages.
- **Rationale**:
  - Satisfies Constitutional Principle X and FR-028 across every Phase 3 boundary even if a third-party error or child process output echoes a token value.
- **Alternatives Considered**:
  - *Only deleting `BOT_TOKEN` and `USER_TOKEN` keys from `process.env`*: Rejected because aliased env vars or unexpected error strings could still leak a token without value-based redaction.
