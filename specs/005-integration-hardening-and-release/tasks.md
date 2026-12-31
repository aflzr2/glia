---
description: "Actionable, dependency-ordered task list for Phase 5 (End-to-End Integration, Hardening & v1.0.0 Release)"
---

# Tasks: End-to-End Integration, Hardening & v1.0.0 Release

**Input**: Design documents from `/specs/005-integration-hardening-and-release/`

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/](./contracts/), [quickstart.md](./quickstart.md)

**Tests**: Integration tests are the core deliverable of Phase 5; they MUST fail before implementation only where new behavior is being added if test-first applies. Since Phase 5 primarily adds tests around existing production code, author them first, run them to prove they pass (or expose/fix defects), then finalize packaging.

**Organization**: Tasks are grouped by user story in priority order (US1 → US2 → US3), ending with exit gates and release finalization.

## Format: `- [ ] [TaskID] [P?] [Story?] [ROUTING] Description with file path`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: User story traceability (`[US1]`–`[US3]`; omitted on Setup, Foundational, and Polish phases)
- **[ROUTING]**: Mandatory agent assignment tag on every task:
  - **`[WORKER]`**: self-contained test/helper implementation, packaging files, README, version bumps.
  - **`[ORCHESTRATOR]`**: integration harness architecture, end-to-end assertions, release gates/merge/tag.
- **ESM Convention**: All relative TypeScript imports use explicit `.js` extensions per `tsconfig.json` (`"module": "NodeNext"`).

---

## Phase 1: Setup (Shared Infrastructure)

- [ ] T001 [ORCHESTRATOR] Verify Phase 1–4 modules, runtime seams (`createGliaRuntime` options in `src/index.ts`), reader tests, and existing scripts (`npm run lint|typecheck|test|build`) are intact on branch `005-integration-hardening-and-release`; create `tests/integration/` support file target path.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Shared integration harness required before any Phase 5 integration flow test.

**⚠️ CRITICAL**: No US1/US2 integration suite can complete until T002 is done.

- [ ] T002 [ORCHESTRATOR] Implement shared offline integration harness in `tests/integration/support.ts` per `specs/005-integration-hardening-and-release/contracts/e2e-integration.md` Section 1: fake `BotTransportClient` (emit slash/button/DM, capture Ephemeral replies & plain-text DM replies), fake `SelfbotTransportClient` (ready/login, Owner DM payload capture, Owner DM event emission), fake `ServerActionsTransport` implementing all 15 methods with strict `TARGET_GUILD_ID` assertion and foreign channel mapping, fake `WatcherEventSource` with emit helpers, command-registration capture transport, scripted `CopilotProcessSpawner` using real `@modelcontextprotocol/sdk` `Client` + `StreamableHTTPClientTransport` against the loopback MCP bridge with JSON envelope parsing and kill/timeout resolution, `createIntegrationHarness()` constructing real `createGliaRuntime` with in-memory SQLite and no-op pacing sleep, capture arrays, and wait helpers.

---

## Phase 3: User Story 1 - End-to-End Autonomous Task Execution, Teaching & Approval Flows (Priority: P1)

**Goal**: Prove the standard `/agent` teaching/memory reuse flow, all three `need-approval` outcomes (approve via Bot DM, edit via User Account DM, cancel via keyword), and hardening guards/redaction/shutdown through the real runtime.

**Independent Test**: `npx vitest run tests/integration/agentFlow.test.ts`

### Tests for User Story 1

- [ ] T003 [P] [US1] [WORKER] Implement `tests/integration/agentFlow.test.ts` standard flow test per `contracts/e2e-integration.md` Section 2.1: startup + 5 global User-Install commands, Ephemeral `/agent`, target-guild `sourceChannelId` capture, prompt wrapper dual-language/stealth/owner/guild/source assertions, `memory_search` miss → `ask_owner` plain-text Arabic User Account DM → owner Bot DM reply resolves interaction with no duplicate task → `memory_save` → foreign-guild MCP call rejection → English `server_send_message` → plain-text Arabic `dm_owner` summary with link; second `/agent` run reuses memory without `ask_owner`, and zero embeds/components/tokens in captured payloads.
- [ ] T004 [P] [US1] [WORKER] Implement `tests/integration/agentFlow.test.ts` approval-gated tests per `contracts/e2e-integration.md` Section 2.2: `need-approval: true` `approval_required` block before approval; Bot DM approval unlocks mutation and completes with Arabic summary; User Account DM edited-instruction reply resolves with `source: 'user_dm'`, assistant acts on edited subset with no duplicate task; `"الغ"`/`"cancel"` cancels waiting task, gate permanently `approval_blocked`, zero mutations, no fallback duplicate DM.
- [ ] T005 [US1] [ORCHESTRATOR] Add hardening tests in `tests/integration/agentFlow.test.ts` per `contracts/e2e-integration.md` Section 2.3: unauthorized `/agent` Ephemeral rejection with zero side effects; foreign-guild `/agent` omits source context and foreign-channel/foreign-guild MCP calls rejected before transport; non-`dm_owner` completion and failure runs deliver exactly one fallback plain-text Arabic Owner DM with `[REDACTED]` when stdout contains `USER_TOKEN` and spawner env has no tokens; idempotent shutdown closes DB, detaches watcher listener, destroys transports once, and sends zero fallback DMs for cancelled tasks.

**Checkpoint**: `tests/integration/agentFlow.test.ts` passes completely.

---

## Phase 4: User Story 2 - End-to-End Watcher Management and Passive Alert Delivery (Priority: P1)

**Goal**: Prove `/watch` add/list/pause/resume/delete through real Bot routing/SQLite and passive `messageCreate`/`channelCreate` consolidated plain-text Arabic alert delivery with single-guild/DM/self-author/paused guards.

**Independent Test**: `npx vitest run tests/integration/watchFlow.test.ts`

### Tests for User Story 2

- [ ] T006 [P] [US2] [WORKER] Implement `/watch` management tests in `tests/integration/watchFlow.test.ts` per `contracts/e2e-integration.md` Section 3.1: rule creation, whitespace validation, ascending-ID list with <=5 interactive rows and <=2000-char overflow summary, Ephemeral button routing (`updateEphemeral` for owner toggles/deletes; stale ID refresh; unauthorized rejection with zero DB mutations), and owner state transitions verified in SQLite.
- [ ] T007 [P] [US2] [WORKER] Implement passive alert tests in `tests/integration/watchFlow.test.ts` per `contracts/e2e-integration.md` Section 3.2: target-guild `message_create` matching multiple active watchers yields one consolidated plain-text Arabic Owner DM with both watcher IDs/rules and clickable message URL and zero embeds/buttons/server posts; foreign guild, `guildId: null` DM, and self-authored events produce zero alerts; paused watcher skipped until resumed; `channel_create` alert contains channel link; optional delivery-failure diagnostic safety without automated health DM.
- [ ] T008 [US2] [ORCHESTRATOR] Review and fix any integration defects surfaced by `agentFlow.test.ts` and `watchFlow.test.ts` across `src/` without adding new features or violating any out-of-scope rule; re-run targeted suites until green per `contracts/e2e-integration.md`.

**Checkpoint**: Both integration suites pass cleanly on real runtime.

---

## Phase 5: User Story 3 - Release Packaging, Documentation & Automated Exit Gates (Priority: P2)

**Goal**: Finalize version 1.0.0 metadata, Dockerfile, `.dockerignore`, docker-compose.yml, README.md, and pass all exit gates before merging/tagging.

- [ ] T009 [P] [US3] [WORKER] Bump release version to `1.0.0` in `package.json`, `package-lock.json` (root/package entries), `src/index.ts` (`GLIA_VERSION`), `src/mcp/mcpServer.ts` (`McpServer` version), and `tests/unit/smoke.test.ts` per `contracts/release-packaging.md` Section 1.
- [ ] T010 [P] [US3] [WORKER] Finalize `Dockerfile` (multi-stage `node:22-bookworm-slim`, native build deps, `npm ci`, `npm run build`, runtime copies `node_modules`/`dist`/`package.json`, installs `ca-certificates` + `@github/copilot`, creates `/app/data` and `/root/.config/github-copilot`, `CMD ["node", "dist/index.js"]`) and create `.dockerignore` excluding secrets/build artifacts/tests/specs per `contracts/release-packaging.md` Sections 2–3.
- [ ] T011 [P] [US3] [WORKER] Finalize `docker-compose.yml` with `env_file: .env`, `SQLITE_DB_PATH=/app/data/glia.db`, `restart: unless-stopped`, `init: true`, `glia_data`/`copilot_auth` volumes, and JSON log rotation per `contracts/release-packaging.md` Section 4.
- [ ] T012 [P] [US3] [WORKER] Write concise `README.md` covering overview, requirements, `npm ci`, `.env` configuration table with all required/optional vars and locked owner/guild IDs, Copilot CLI auth note, local run, Docker Compose run, Discord User-Install setup, slash/DM/watch usage, exit gates, and security/out-of-scope notes per `contracts/release-packaging.md` Section 5.
- [ ] T013 [US3] [ORCHESTRATOR] Run all four mandatory automated exit gates (`npm run lint`, `npm run typecheck`, `npm test`, `npm run build`) and fix any failures; verify zero out-of-scope additions and zero secret leakage paths per `contracts/release-packaging.md` Section 6 and `quickstart.md`.

---

## Phase 6: Polish & Release Finalization

- [ ] T014 [ORCHESTRATOR] Commit Phase 5 implementation on `005-integration-hardening-and-release`, checkout `main`, merge `--no-ff 005-integration-hardening-and-release` into `main`, re-run all four exit gates on `main`, create annotated tag `v1.0.0`, and produce the final deliverable report per `PLAN.md` final report requirements.

---

## Dependencies & Execution Order

- Setup T001 → Foundational T002 blocks all integration tasks.
- US1: T003, T004 in parallel after T002; T005 after T003/T004 (shared file easier sequential in same file anyway).
- US2: T006, T007 after T002 (can build while US1 runs); T008 after T003–T007.
- US3: T009–T012 can run in parallel after T002 (or while integration tests are written); T013 depends on all; T014 depends on T013.

## Routing Summary

| Routing Tag | Scope | Task IDs | Count |
| --- | --- | --- | --- |
| `[WORKER]` | `support.ts` peer harness pieces, integration suites, version bump, Docker/Compose/README | T002–T004, T006–T007, T009–T012 | 9 |
| `[ORCHESTRATOR]` | Setup, hardening/guard flow assertions, defect fixes, exit gates, merge/tag/report | T001, T005, T008, T013–T014 | 5 |
| **Total** | | **T001–T014** | **14** |
