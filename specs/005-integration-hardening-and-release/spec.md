# Feature Specification: End-to-End Integration, Hardening & v1.0.0 Release

**Feature Branch**: `005-integration-hardening-and-release`

**Created**: 2026-12-30

**Status**: Draft

**Input**: Phase 5 of PLAN.md: comprehensive integration tests with mocked Discord clients and Copilot CLI stub proving every guard and end-to-end flow from Phases 1–4; finalize Dockerfile, docker-compose.yml, and README.md; bump release metadata to v1.0.0; pass all automated exit gates; merge into `main` with `--no-ff` and tag `v1.0.0`.

## Clarifications

### Session 2026-12-30

- Q: How should the Phase 5 integration suite simulate the GitHub Copilot CLI and Discord boundaries while still exercising the real composition root? → A: Construct the real unified runtime (`createGliaRuntime` / `startGlia`) with mocked Discord transports (Official Bot transport, User Account transport, ServerActions transport, and watcher event source) and a scripted Copilot CLI process stub. On every simulated spawn, the stub parses the generated MCP configuration from CLI arguments, connects to the real loopback MCP HTTP bridge using `@modelcontextprotocol/sdk` Streamable HTTP transport, and invokes real MCP tools (e.g., `ask_owner`, `server_*`, `memory_*`, `dm_owner`). Tests use an in-memory SQLite database and a no-op pacing sleep so they run deterministically and offline.
- Q: Which version identifiers change for the v1.0.0 release, and are any schema or environment changes introduced? → A: Update the application version to `1.0.0` in `package.json`, the exported `GLIA_VERSION` / `getAppInfo()` in `src/index.ts`, the MCP server metadata version in `src/mcp/mcpServer.ts`, and the smoke test. No SQLite schema migrations, environment variable additions, or command signature changes are introduced in Phase 5.
- Q: What constitutes the finalized deployment packaging? → A: A multi-stage `Dockerfile` that builds `better-sqlite3` native code, compiles TypeScript to `dist/`, installs the GitHub Copilot CLI in the runtime stage, and runs `node dist/index.js`; a `.dockerignore` preventing secrets and build artifacts from entering the build context; a `docker-compose.yml` using `.env`, `init: true`, restart policy, log rotation, and persistent volumes for SQLite data and Copilot CLI authentication; and a concise `README.md` covering install, `.env` configuration, local and Docker Compose run commands, Discord User-Install Bot setup, all commands, and exit gates.
- Q: How should Phase 5 verify dual-language and stealth behavior at integration level without inspecting live Discord? → A: The Copilot CLI stub inspects the wrapped `-p` prompt to assert the mandatory dual-language, stealth, owner-ID, guild-ID, `need-approval`, latest-task pointer, and optional `sourceChannelId` directives are injected on every spawn. Tests then assert that server-targeted tool calls carry English content while owner-facing User Account DMs carry Arabic plain-text content, with zero embeds/buttons and exclusively Ephemeral Bot replies.
- Q: How is release readiness confirmed before tagging v1.0.0? → A: Phase 5 must add and pass `tests/integration/agentFlow.test.ts` and `tests/integration/watchFlow.test.ts` alongside all existing suites, pass all four automated exit gates (`npm run lint`, `npm run typecheck`, `npm test`, `npm run build`), confirm zero occurrences of any of the 13 Permanent Out-of-Scope capabilities, then commit, merge `--no-ff` into `main`, and create annotated tag `v1.0.0`.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - End-to-End Autonomous Task Execution, Teaching & Approval Flows (Priority: P1)

As the owner, I can invoke `/agent` (with or without approval gating) or send a plain-text DM and have the complete Glia runtime execute the task end-to-end through the real sequential queue, real local MCP server, and scripted headless assistant process—verifying that dual-language directives are injected, owner-only and Ephemeral-only guards hold, `ask_owner` teaching persists memory for reuse, approval pauses/resumes/edits/cancels through either DM channel, server operations stay locked to `TARGET_GUILD_ID`, and all User Account outbound messages remain plain-text Arabic without embeds or buttons.

**Why this priority**: This proves the primary deliverable of Glia—a stealth, owner-controlled autonomous assistant—works across all subsystems together, not only in isolated unit tests.

**Independent Test**: Run `npx vitest run tests/integration/agentFlow.test.ts` and verify scripted assistant runs through the real runtime and MCP loopback bridge produce the expected queue transitions, persisted memory reuse, approval gate states, server mutations, owner DM payloads, and Ephemeral Bot replies.

**Acceptance Scenarios**:

1. **Given** Glia starts with mocked Discord clients and a scripted assistant process, **When** the owner invokes `/agent` inside `TARGET_GUILD_ID` with an Arabic prompt, **Then** the Bot replies only Ephemerally, the task receives the invoking channel as source context, the assistant prompt includes the mandatory dual-language/stealth/owner/guild directives, the assistant's `ask_owner` question is delivered as plain-text Arabic via the User Account DM, a Bot DM reply resolves the question without enqueueing a duplicate task, the assistant saves the learned memory, sends an English server message in `TARGET_GUILD_ID`, sends an Arabic plain-text summary via `dm_owner`, and a subsequent task reuses that saved memory without asking again.
2. **Given** an approval-gated `/agent` task (`need-approval: true`), **When** the assistant calls a mutating server tool before approval, **Then** the call is rejected with `approval_required` and no Discord mutation occurs; after `ask_owner` pauses the task, an owner plain-text approval reply in Bot DM unlocks the gate and the mutation succeeds; a modified instruction reply in User Account DM returns the owner's text and the assistant acts on the edited subset; a `"الغ"` / `"cancel"` reply cancels the waiting task with the gate permanently blocked and no fallback duplicate DM.
3. **Given** an unauthorized user or an invocation outside `TARGET_GUILD_ID`, **When** a slash command or server tool call targets them, **Then** unauthorized slash/button interactions are rejected Ephemerally with zero tasks/mutations, foreign-guild source context is omitted, and any MCP server tool call for a foreign guild or foreign channel is rejected before reaching the mocked Discord transport.
4. **Given** any outbound User Account DM in these flows, **When** the mock captures the payload, **Then** the payload contains plain text only (zero `embeds`, zero `components`) and never contains `BOT_TOKEN` or `USER_TOKEN`, and every Bot slash/button reply uses the Ephemeral-only seam.

---

### User Story 2 - End-to-End Watcher Management and Passive Alert Delivery (Priority: P1)

As the owner, I can run `/watch` commands and Ephemeral buttons through the unified runtime to add, list, pause/resume, and delete watcher rules, and observe passive `messageCreate` / `channelCreate` events flow through the real `WatcherListener` to deliver consolidated plain-text Arabic alerts to my User Account DM with clickable Discord links—while foreign guilds, DMs, self-authored messages, and paused rules produce zero alerts.

**Why this priority**: Verifies the complete `/watch` engine, single-guild isolation, stealth alert delivery, and Bot interactive management UI together through the real runtime.

**Independent Test**: Run `npx vitest run tests/integration/watchFlow.test.ts` and verify `/watch` slash/button routing, SQLite watcher state, event-source delivery, consolidated Owner DM alerts, and guard rejections.

**Acceptance Scenarios**:

1. **Given** Glia is running, **When** the owner runs `/watch rule:<text>`, `/watch`, and interacts with `Pause`/`Resume` and `Delete` buttons, **Then** all Bot replies and in-place updates are Ephemeral Arabic, watcher records are created in ascending ID order, toggling updates active state and button labels, deleting removes the record, and unauthorized users are rejected Ephemerally with zero database mutations.
2. **Given** two active watchers and one paused watcher exist, **When** a message in `TARGET_GUILD_ID` matches both active watchers, **Then** exactly one consolidated plain-text Arabic alert is delivered to the owner's User Account DM containing both watcher IDs/rules and a clickable `https://discord.com/channels/1424000843795136645/<channelId>/<messageId>` link with zero embeds/buttons and zero server-channel posts; a matching `channelCreate` event delivers a channel link; the paused watcher is skipped.
3. **Given** matching events from a foreign guild, a DM/private channel, or authored by the User Account itself, **When** the passive listener receives them, **Then** they are ignored without evaluating watchers or delivering any DM.
4. **Given** a watcher is paused through the `/watch` button, **When** a matching target-guild event occurs, **Then** no alert is delivered until the watcher is resumed; no automated account health/disconnect DM is ever emitted.

---

### User Story 3 - Release Packaging, Documentation & Automated Exit Gates (Priority: P2)

As the project owner deploying Glia to a VPS, I can build and run the finalized Docker image and Docker Compose stack and follow the README to install, configure `.env`, authenticate the Copilot CLI, run locally or via Docker, and verify the v1.0.0 release after all automated exit gates pass.

**Why this priority**: Produces a deployable, documented, and tagged v1.0.0 release with hardened secret and runtime handling.

**Independent Test**: Inspect finalized `Dockerfile`, `.dockerignore`, `docker-compose.yml`, and `README.md`; run all integration suites; run `npm run lint`, `npm run typecheck`, `npm test`, and `npm run build`; confirm version metadata is `1.0.0`, all branches merged, and tag `v1.0.0` exists.

**Acceptance Scenarios**:

1. **Given** a clean checkout, **When** the release artifacts are inspected, **Then** the multi-stage Dockerfile compiles TypeScript, includes the built app and GitHub Copilot CLI in the runtime stage, `.dockerignore` excludes `.env`, `node_modules`, `dist`, `.git`, and data, Compose persists SQLite data and Copilot CLI auth, and README lists all required and optional environment variables plus exact local and Docker Compose commands.
2. **Given** the completed Phase 5 branch, **When** the exit gates run, **Then** lint, typecheck, all unit and integration tests, and build pass with zero errors.
3. **Given** all integration scenarios are verified and exit gates pass, **When** release finalization runs, **Then** Phase 5 commits are merged into `main` with `--no-ff` and annotated tag `v1.0.0` is created on `main`.

---

### Edge Cases

- **Scripted assistant process errors or timeouts**: A non-zero exit or unexpected spawn error still completes the task as failed and delivers exactly one fallback plain-text Arabic Owner DM only when `dm_owner` was not already called; cancelled tasks send no fallback DM.
- **Duplicate or concurrent Bot/User Account owner replies**: Only the first plain-text reply while an interaction is pending resolves the wait; no duplicate task is enqueued.
- **Malformed or stale `/watch` button interactions**: Unknown button IDs or deleted watcher IDs refresh the Ephemeral list with an Arabic notice without crashing or mutating another watcher.
- **Secrets in errors/output**: Any `BOT_TOKEN` or `USER_TOKEN` embedded in spawn output, errors, or captured messages is redacted to `[REDACTED]` before storage, DM delivery, or diagnostics.
- **SQLite persistence across restarts**: Startup reconciliation marks stale in-flight tasks from a prior crash as failed before new tasks run; in-memory test databases are closed on shutdown.
- **Oversized `/watch` and `/memory` outputs**: Ephemeral replies stay within Discord's 2,000-character and 5-action-row limits even with many records.
- **Shutdown during active task**: Shutdown cancels active/queued tasks cleanly, detaches watcher listeners, destroys clients, closes MCP bridges, and closes SQLite idempotently with zero fallback DMs for shutdown-cancelled tasks.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Phase 5 MUST provide an end-to-end integration test suite (`tests/integration/agentFlow.test.ts`, `tests/integration/watchFlow.test.ts`) that executes the real unified runtime composition root with mocked Discord transports and a scripted Copilot CLI stub communicating over the real loopback MCP bridge.
- **FR-002**: The integration suite MUST verify the standard `/agent` flow: Ephemeral Bot acknowledgment, source-channel capture strictly inside `TARGET_GUILD_ID`, mandatory dual-language/stealth/owner/guild prompt injection, `ask_owner` plain-text Arabic question delivery via User Account DM, owner plain-text reply resolution via Bot DM or User Account DM without duplicate task creation, learned memory persistence, and reuse in a subsequent run without re-asking.
- **FR-003**: The integration suite MUST verify `need-approval: true` end-to-end: mutating `server_*` tools blocked with `approval_required` until `ask_owner` mode `need-approval` is resolved; approval via Bot DM unlocks mutations; edited instructions via User Account DM are returned to the assistant; `"الغ"` / `"cancel"` cancels the waiting task with the gate permanently blocked and no fallback duplicate DM.
- **FR-004**: The integration suite MUST verify strict single-guild isolation across MCP tools and watcher events (`TARGET_GUILD_ID = 1424000843795136645`), zero embeds/components in every User Account outbound DM or alert, Owner-Only and Ephemeral-only Bot interaction behavior, and secret redaction (`BOT_TOKEN` / `USER_TOKEN` never appear in captured replies, DMs, task summaries, or errors).
- **FR-005**: The integration suite MUST verify the full `/watch` lifecycle via real Bot slash/button routing and SQLite: add rule, Ephemeral ascending-ID list with interactive Pause/Resume and Delete buttons, pause/resume in-place updates, delete, stale/unauthorized rejection, passive `messageCreate`/`channelCreate` evaluation, paused-watcher skipping, foreign/DM/self-author ignoring, and consolidated plain-text Arabic alert delivery to Owner DM with clickable Discord links.
- **FR-006**: Tests MUST verify runtime fallback Owner DM behavior (exactly one fallback when an assistant run completes/fails/times out without `dm_owner`; none when `dm_owner` succeeded or when cancelled) and graceful idempotent shutdown closing clients, listeners, MCP bridges, and SQLite.
- **FR-007**: Release metadata MUST be updated to version `1.0.0` in `package.json`, `src/index.ts` (`GLIA_VERSION` / `getAppInfo()`), `src/mcp/mcpServer.ts`, and the smoke test.
- **FR-008**: `Dockerfile` MUST be finalized as a multi-stage build producing a runtime image with compiled `dist/`, production dependencies, `better-sqlite3` working native modules, and the headless GitHub Copilot CLI available as `copilot`.
- **FR-009**: `.dockerignore` MUST exclude secrets (`.env*`), dependencies, build outputs, VCS metadata, runtime data, tests, and specs from Docker build context; `docker-compose.yml` MUST pass `.env`, set `/app/data/glia.db`, use `init: true`, restart policy, and persistent named volumes for SQLite data and Copilot CLI auth.
- **FR-010**: `README.md` MUST document install, `.env` configuration (all required and optional variables), local run/build commands, Docker Compose run commands, Copilot CLI authentication, Discord User-Install Bot setup, slash commands, DM behavior, watch flow, and verification/exit-gate commands.
- **FR-011**: Phase 5 MUST exclude all 13 Permanent Out-of-Scope capabilities and add none of them during hardening or release work.
- **FR-012**: All four automated exit gates (`npm run lint`, `npm run typecheck`, `npm test`, `npm run build`) MUST pass before committing release finalization, merging `--no-ff` into `main`, and tagging `v1.0.0`.

### Key Entities *(include if feature involves data)*

- **Integration Harness**: Offline test composition that wires the real runtime with mocked Official Bot transport, mocked User Account transport, mocked server-actions transport, and mock watcher event source, plus a scripted Copilot CLI process stub.
- **Copilot CLI Stub**: Process-spawner double that reads the generated MCP configuration from CLI arguments, connects via MCP Streamable HTTP to the real loopback bridge, invokes real MCP tools, and reports exit status/stdout/stderr as if it were the real CLI.
- **Captured Outbound Payload**: Recorded Bot ephemeral reply/update, Bot DM plain-text reply, User Account Owner DM payload, and mocked server message used for assertions on language, links, and absence of embeds/components/secrets.
- **Release Package**: Finalized `Dockerfile`, `.dockerignore`, `docker-compose.yml`, `README.md`, and v1.0.0 version metadata.

## Success Criteria *(mandatory)*

- **SC-001**: `tests/integration/agentFlow.test.ts` and `tests/integration/watchFlow.test.ts` exercise the real runtime and pass with zero failures, covering every acceptance scenario in User Stories 1–2.
- **SC-002**: 100% of User Account outbound DMs and watcher alerts captured in integration tests contain zero embeds and zero components; 100% of Bot slash/button replies use Ephemeral-only seams.
- **SC-003**: 100% of foreign-guild MCP calls and foreign-guild/DM/self-authored watcher events are rejected or ignored before any Discord mutation or alert.
- **SC-004**: 100% of integration scenarios verify `BOT_TOKEN` and `USER_TOKEN` do not appear in any captured reply, DM, alert, task summary, or error.
- **SC-005**: All four exit gates (`lint`, `typecheck`, `test`, `build`) pass with zero errors on `005-integration-hardening-and-release` and after merge on `main`.
- **SC-006**: `Dockerfile`, `.dockerignore`, `docker-compose.yml`, and `README.md` are finalized and consistent with the locked stack and environment variables.
- **SC-007**: `main` contains merge commit for `005-integration-hardening-and-release` (`--no-ff`) and annotated tag `v1.0.0`, with version metadata `1.0.0`.

## Assumptions

- Phases 0–4 are complete and implemented on `main` (tags `v0.1.0`–`v0.5.0`).
- Automated tests run offline with no live Discord or Copilot CLI credentials; live Docker image builds and Discord/Copilot authentication are performed by the operator in their deployment environment.
- The `@github/copilot` npm package provides the `copilot` CLI entrypoint used by `COPILOT_CLI_PATH` when installed globally in the runtime Docker image; operators may override `COPILOT_CLI_PATH` if using a different installation path.
- Docker Compose persists the Copilot CLI auth directory at `/root/.config/github-copilot` as established in the Phase 0 scaffold; operators may adjust the volume mount if their CLI version uses a different config directory.
