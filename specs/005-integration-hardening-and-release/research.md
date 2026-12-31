# Phase 0 Research & Technical Decisions: End-to-End Integration, Hardening & v1.0.0 Release

**Feature Branch**: `005-integration-hardening-and-release`  
**Date**: 2026-12-30  
**Spec**: [spec.md](./spec.md)

## 1. Offline End-to-End Harness Around the Real Composition Root

### Decision
Build `tests/integration/agentFlow.test.ts` and `tests/integration/watchFlow.test.ts` on top of the real `createGliaRuntime()` from `src/index.ts` with replaceable connectors already exposed in Phase 4:
- `selfbotClientFactory` returning a scripted `SelfbotTransportClient` (login/ready, Owner DM channel capture, incoming Owner DM emission, disconnect).
- `botClientFactory` returning a scripted `BotTransportClient` (emit slash commands, button interactions, Bot DMs; capture Ephemeral replies/updates and plain-text Bot DM replies).
- `serverActionsTransportFactory` returning a mocked `ServerActionsTransport` that records every operation and rejects any foreign guild call.
- `watcherEventSourceFactory` returning a fake `WatcherEventSource` whose `emitMessageCreate` / `emitChannelCreate` drive the real `WatcherListener`.
- `registerCommandsTransport` capturing global command definitions during startup.
- `pacingOptions: { sleep: async () => {} }` so fixed 1–2 second pacing diffs do not slow tests.
- `sqliteDbPath: ':memory:'` for isolated databases per test with explicit `shutdown()` cleanup.

### Rationale
Using the real runtime composition root (instead of reassembling subsystems per test) exercises startup ordering, repository wiring, MCP session binding, queue execution, fallback DM logic, and reverse-order shutdown exactly as production runs. The existing Phase 4 seams make this possible with zero production code changes.

### Alternatives Considered
- **Calling command handlers and services directly**: Rejected — would bypass runtime wiring and fail to catch integration regressions (e.g., missing MCP session binding, broken fallback DM, or missing event source attachment).
- **Spawning the real Copilot CLI binary**: Rejected — requires credentials/network and is nondeterministic offline.

---

## 2. Scripted Copilot CLI Stub Over the Real Loopback MCP Bridge

### Decision
Implement a `processSpawner` double that, for every spawn:
1. Extracts the wrapped prompt from the `-p` argument and the MCP config JSON from `--additional-mcp-config`.
2. Connects a real `@modelcontextprotocol/sdk` `Client` to the bridge URL using `StreamableHTTPClientTransport` with the generated `X-Glia-Session` header.
3. Runs a scripted sequence of real MCP tool calls (`ask_owner`, `dm_owner`, `server_*`, `memory_*`, `get_recent_task_context`, etc.), parsing the JSON tool envelope (`{ ok, data, error }`).
4. Closes the MCP client, emits deterministically scripted stdout/stderr, and resolves the process exit promise with the scripted exit code. `kill()` resolves the exit promise immediately with the requested signal so cancellation/timeout tests never hang.

### Rationale
This is the strongest possible offline Copilot CLI simulation: it speaks the actual MCP protocol over the actual loopback HTTP bridge with the actual session header, while scripts can assert prompt contents (dual-language, stealth, owner/guild IDs, approval gating, source channel context) and drive real tool behaviour (approval gate blocking/unlocking, `ask_owner` pausing/resuming, memory persistence, entity ref collection). Existing tests (`mcpServer.test.ts`, `copilotRunner.test.ts`) verify the individual bridge/tool contracts; the Phase 5 stub verifies the runtime end-to-end chain.

### Alternatives Considered
- **Canned spawner that bypasses MCP tools**: Rejected — would only test task executor behavior, not real tool calls, approval gates, or `ask_owner` DM routing.
- **Mocking `GliaMcpServer` directly**: Rejected — fails to verify HTTP bridge session header validation and tool serialization/redaction.

---

## 3. Test Coverage Matrix for Phase 5 Requirements

### Decision
Organize integration tests by end-to-end story with explicit assertions for every required invariant:
- `agentFlow.test.ts`:
  1. **Standard `/agent` + teaching flow + memory reuse**: User-Install command registration (if enabled), Ephemeral-only `/agent` ack, target-guild `sourceChannelId` capture, prompt wrapper assertions (dual-language, stealth, owner mention, guild lock, no history dump), `memory_search` miss → `ask_owner` Arabic plain-text User Account DM → owner Bot DM reply resolves interaction (no duplicate task) → `memory_save` → `server_list_channels`/`server_send_message` English content → `dm_owner` Arabic summary with clickable link → SQLite memory persisted; second task reuses memory without calling `ask_owner`.
  2. **Approval-gated flows**: `need-approval: true` blocks mutating `server_send_message` with `approval_required`; `ask_owner` mode `need-approval` pauses; owner Bot DM approval unlocks mutation; separate task edited reply via User Account DM is returned verbatim and assistant acts on subset; separate task `"الغ"`/`"cancel"` cancels with `approval_blocked` on subsequent mutations and no fallback DM.
  3. **Hardening guards**: unauthorized slash rejected Ephemerally with zero tasks/mutations; foreign-guild `/agent` omits `sourceChannelId`; MCP foreign-guild and foreign-channel calls rejected before transport; no embeds/components in any captured User Account DM; no `BOT_TOKEN`/`USER_TOKEN` in prompts/env/captured messages/task summaries; fallback DM on un-notified completion/failure with secret redaction; idempotent shutdown closes database.
- `watchFlow.test.ts`:
  1. **`/watch` CRUD UI**: `/watch rule:` creation, `/watch` ascending-ID list with 5-row cap and overflow summary, Ephemeral `Pause`/`Resume` toggle updates, `Delete` removal, stale/unknown button handling, unauthorized rejection with zero DB mutations.
  2. **Passive alert delivery**: active watchers match target-guild `messageCreate` and `channelCreate`; paused watcher skipped; multi-watcher matches consolidated into one plain-text Arabic Owner DM with clickable `https://discord.com/channels/1424000843795136645/...` link and zero embeds/buttons; foreign-guild, DM, and self-authored events ignored without evaluating or alerting; alert delivery failure only emits diagnostics (never automated health DMs).

### Rationale
Covers every explicit PLAN.md Phase 5 checklist bullet plus the constitutional structural guards without duplicating all lower-level unit tests.

### Alternatives Considered
- **A single monolithic integration test file**: Rejected — `PLAN.md` Section 7 structure and Phase 5 spec call for `agentFlow.test.ts` and `watchFlow.test.ts` separated by concern.

---

## 4. Release Version Metadata

### Decision
Update the release version to `1.0.0`:
- `package.json` `"version": "1.0.0"` (and matching root version entries in `package-lock.json`).
- `src/index.ts` `GLIA_VERSION = '1.0.0'`.
- `src/mcp/mcpServer.ts` MCP server metadata version `'1.0.0'`.
- `tests/unit/smoke.test.ts` expected version `'1.0.0'`.

No schema, API contract, or environment variable changes are made in Phase 5.

### Rationale
Aligns module-level version metadata and package metadata with the `v1.0.0` Git tag and final release report.

### Alternatives Considered
- **Leaving package.json at 0.1.0**: Rejected — inconsistent with tagged v1.0.0 release.

---

## 5. Finalized Docker and Compose Packaging

### Decision
- **Dockerfile**:
  - Stage `base`: `node:22-bookworm-slim` (satisfies Node.js 20+ LTS requirement) with `python3`, `make`, `g++` for `better-sqlite3` native build.
  - Stage `deps`: `npm ci` using `package.json` + `package-lock.json`.
  - Stage `build`: copy `tsconfig.json` and `src/`, run `npm run build`.
  - Stage `runtime`: `node:22-bookworm-slim`, `NODE_ENV=production`, install `ca-certificates` and global `@github/copilot` so `copilot` resolves in `PATH`; copy production `node_modules`, compiled `dist/`, and `package.json`; create `/app/data` and `/root/.config/github-copilot`; run `node dist/index.js`.
- **`.dockerignore`**: Exclude `.env*`, `.git`, `node_modules`, `dist`, `data`, `coverage`, `logs`, tests, specs, and tooling caches to prevent secrets and bloat entering build context.
- **docker-compose.yml**: Single `glia` service, `build` context `.`, `env_file: .env`, `environment.SQLITE_DB_PATH=/app/data/glia.db`, `restart: unless-stopped`, `init: true`, named volumes `glia_data:/app/data` and `copilot_auth:/root/.config/github-copilot`, and JSON log rotation.

### Rationale
Completes the Phase 0 scaffold into a reproducible runtime image consistent with `PLAN.md` Section 2 (Linux VPS via Docker / Compose persisting SQLite DB and Copilot CLI auth volume) while supporting the headless `copilot` CLI required by `COPILOT_CLI_PATH`.

### Alternatives Considered
- **Running Node directly without Copilot CLI in image**: Rejected — container runtime would fail to resolve `copilot` without image modification.
- **Baking `.env` into image**: Rejected — violates Secret Hygiene; Compose injects `.env` at runtime only.

---

## 6. README Documentation Structure

### Decision
Write a concise `README.md` covering:
1. What Glia is (dual-identity stealth architecture) and requirement summary.
2. Quick start: `npm ci`, `cp .env.example .env`, environment table (required `BOT_TOKEN`, `BOT_CLIENT_ID`, `USER_TOKEN`, `OWNER_USER_ID`, `TARGET_GUILD_ID`; optional `SQLITE_DB_PATH`, `INTERACTION_TIMEOUT_MS`, `COPILOT_CLI_PATH`, `COPILOT_CLI_TIMEOUT_MS`), Copilot CLI authentication note.
3. Local run: `npm run dev`, `npm run build && npm start`.
4. Docker Compose: `docker compose up -d --build`, logs, volumes, auth persistence note.
5. Discord setup: Official Bot User-Install only (never add to target server), global slash commands auto-register on startup, owner account install.
6. Usage summary: `/agent`, `/watch`, `/status`, `/cancel`, `/memory`, Bot DM / User Account DM routing, passive alerts.
7. Verification/exit gates: `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`.
8. Security/hardening notes and explicit out-of-scope list.

### Rationale
Satisfies PLAN.md final deliverable requirements and gives operators exact commands for local and Docker Compose deployment plus env variable expectations.

### Alternatives Considered
- **Expanding README with full architecture internals**: Rejected — PLAN.md already holds deep design; README remains a concise setup and operations guide.
