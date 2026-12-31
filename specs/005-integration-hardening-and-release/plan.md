# Implementation Plan: End-to-End Integration, Hardening & v1.0.0 Release

**Branch**: `005-integration-hardening-and-release` | **Date**: 2026-12-30 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/005-integration-hardening-and-release/spec.md`

## Summary

Phase 5 finalizes Glia v1.0.0 on top of Phases 1–4:

1. **End-to-End Integration Harness**: A shared offline harness (`tests/integration/support.ts`) constructs the real `GliaRuntime` from `src/index.ts` with mocked Discord transports (Official Bot, User Account Owner DM/event, ServerActions, watcher event source, command registration) and a scripted Copilot CLI process stub that connects to the real loopback MCP HTTP bridge via `@modelcontextprotocol/sdk` Streamable HTTP client and invokes real MCP tools.
2. **Autonomous Task Integration Suite** (`tests/integration/agentFlow.test.ts`): Verifies strict single-guild isolation, Ephemeral-only Bot replies, Owner-only enforcement, dual-language/stealth/owner/guild prompt injection, zero User Account embeds/buttons, `ask_owner` teaching → SQLite memory persistence → reuse in a subsequent task, `need-approval: true` pause/approve via Bot DM, edit via User Account DM, and cancel via `"الغ"`/`"cancel"`, fallback Owner DM behavior, secret redaction, and idempotent shutdown.
3. **Watcher Integration Suite** (`tests/integration/watchFlow.test.ts`): Verifies `/watch` add/list with Ephemeral interactive Pause/Resume/Delete controls through real Bot routing and SQLite, plus passive `messageCreate`/`channelCreate` matching, paused-watcher skipping, consolidated plain-text Arabic alert delivery to Owner DM with clickable Discord links, and foreign-guild/DM/self-author ignore rules.
4. **Release Finalization**: Version metadata bumped to `1.0.0` (`package.json`, `GLIA_VERSION`, MCP server metadata, smoke test); finalized multi-stage `Dockerfile` (includes compiled app + global GitHub Copilot CLI), `.dockerignore`, `docker-compose.yml` with init/restart/log rotation/SQLite and Copilot auth volumes, and concise `README.md`.
5. **Release Gates & Git Flow**: All four automated exit gates (`lint`, `typecheck`, `test`, `build`) pass, then Phase 5 commits merge with `--no-ff` into `main` and annotated tag `v1.0.0` is created.

Technical decisions are in [research.md](./research.md), data/test models in [data-model.md](./data-model.md), contracts in [contracts/](./contracts/), and validation steps in [quickstart.md](./quickstart.md).

## Technical Context

**Language/Version**: Node.js 20+ (LTS) with TypeScript 5.8 (`strict: true`, `noUncheckedIndexedAccess: true`, native ESM `NodeNext`)

**Primary Dependencies**: Existing locked stack only — `@modelcontextprotocol/sdk` (`^1.12.1`), `discord.js` v14, `discord.js-selfbot-v13`, `better-sqlite3`, `zod`, `dotenv`; dev tooling `vitest`, `eslint`, `tsc`. No new runtime dependencies added.

**Storage**: Existing Phase 1 SQLite schema (`memories`, `tasks`, `watchers`) with `:memory:` databases in integration tests and `/app/data/glia.db` in Docker Compose.

**Testing**: `vitest run`; integration suites use real runtime, real loopback MCP HTTP bridge, `@modelcontextprotocol/sdk` `Client` + `StreamableHTTPClientTransport`, mocked Discord transports, and in-memory SQLite.

**Target Platform**: Node.js 20+ on Linux VPS / Docker (`node:22-bookworm-slim` runtime image).

**Project Type**: Single Node.js/TypeScript backend application; release packaging includes Docker and docs.

**Performance Goals**: Integration tests complete quickly offline with no-op pacing sleep and deterministic scripted process exits; no production performance changes.

**Constraints**: All Constitutional Principles I–X and all 13 Permanent Out-of-Scope exclusions remain enforced; no new features added; secrets never appear in prompts, child env, DMs, replies, diagnostics, or summaries; exit gates must pass on branch and after merge.

**Scale/Scope**: 2 integration test suites + shared test support, 1 finalized Docker image/compose stack, README, version bump to 1.0.0.

## Constitution Check

*GATE: Evaluated before Phase 0 research and re-evaluated after Phase 1 design.*

| Principle / Gate | Applicability to Phase 5 | Pre-Design Status | Post-Design Status | Design Enforcement |
| --- | --- | --- | --- | --- |
| **I. Strict Owner Lock** | All integration tests & release setup docs | PASS | PASS | Unauthorized slash/button/DM rejection explicitly asserted in `agentFlow.test.ts` and `watchFlow.test.ts`; README locks `OWNER_USER_ID=610106151060635649`. |
| **II. Strict Single-Guild Lock** | MCP server tool guard & watcher event guard | PASS | PASS | Integration tests attempt foreign-guild `server_*` calls and foreign-guild/DM watcher events, asserting rejection/ignore and zero mocked Discord calls or DMs. |
| **III. Strict Stealth & DM-Only Feedback** | Ephemeral Bot replies, User Account Owner DM delivery | PASS | PASS | Tests assert Bot replies/updates use only Ephemeral seams and User Account outbound DMs are plain text to owner; zero server-channel AI-visible messages. |
| **IV. Mandatory Dual-Language Rule** | Copilot CLI prompt wrapper & tool descriptions | PASS | PASS | Scripted stub inspects wrapped prompt for Dual-Language, Stealth, owner mention, guild ID, approval, and source-channel directives; asserts English server messages and Arabic owner DM summaries/alerts/acks. |
| **V. Plain-Text-Only User Account Safety** | Captured Owner DMs & watch alerts | PASS | PASS | Every captured User Account payload asserted to have `content` only (no `embeds`/`components`), flowing through `OwnerDmSender -> PlainTextGuard`. |
| **VI. Dual DM Reply Routing & Approval Gating** | `need-approval` & `ask_owner` integration tests | PASS | PASS | Approve via Bot DM, edit via User Account DM, cancel via `"الغ"`/`"cancel"`; tests assert gate transitions (`required` → `approved`/`blocked`) and no duplicate task enqueue. |
| **VII. Fixed Natural Pacing & Sequential Execution** | Runtime tests use real `PacingMiddleware` with no-op sleep | PASS | PASS | No pacing bypass introduced; tests only inject test sleep function via existing `pacingOptions` seam while keeping 1,000–2,000 ms delay bounds untouched. |
| **VIII. Token-Efficient Follow-Up Context** | Prompt injection assertions in `agentFlow.test.ts` | PASS | PASS | Stub asserts latest-task pointer appears compactly and no raw history dumps; context tools remain on-demand via MCP. |
| **IX. Full Atomic Tool Freedom** | E2E flow uses atomic `server_*` tools, no hardcoded workflows | PASS | PASS | Tests drive `server_list_channels`, `server_send_message`, `memory_*`, `ask_owner`, `dm_owner` dynamically; no workflow hardcoding added. |
| **X. Secret Hygiene** | Tokens, child env, stdout, errors, DMs | PASS | PASS | Tests set secret tokens, assert spawner env excludes them, stub prints one token in stdout to verify summary redaction, and assert no captured DM/reply/error contains tokens. |
| **Approved Technical Stack** | Release packaging uses only locked tools | PASS | PASS | Uses existing dependencies + `@github/copilot` CLI in Docker runtime; `node:22` satisfies Node 20+. |
| **13 Permanent Out-of-Scope Exclusions** | Audit across tests and docs | PASS | PASS | Phase 5 adds zero product features; README and spec explicitly restate exclusions. |
| **4 Mandatory Automated Exit Gates** | `lint`, `typecheck`, `test`, `build` | PASS | PASS | All gates executed on branch before commit/merge and re-verified on `main`. |

**Gate Decision**: **PASS** (zero violations pre-design and post-design; ready for `/speckit-tasks`).

## Project Structure

### Documentation (this feature)

```text
specs/005-integration-hardening-and-release/
├── plan.md                                 # This implementation plan
├── research.md                             # Phase 0 technical decisions & trade-offs
├── data-model.md                           # Integration test models, env/release data & OOS audit
├── quickstart.md                           # Validation commands & scenarios
├── contracts/
│   ├── e2e-integration.md                  # Offline harness, Copilot stub & end-to-end flow contracts
│   └── release-packaging.md                # Versioning, Dockerfile, .dockerignore, Compose & README contracts
├── checklists/
│   └── requirements.md                     # Spec quality checklist
└── tasks.md                                # Phase 5 task breakdown with routing tags
```

### Source Code (repository root)

```text
.
├── Dockerfile                              # Finalized multi-stage runtime image (Node 22 + Copilot CLI)
├── .dockerignore                           # Excludes secrets, deps, build outputs, tests/specs/data
├── docker-compose.yml                      # Finalized Compose service with volumes, init, logging
├── README.md                               # Concise installation, configuration, run & verification guide
├── package.json                            # Version bumped to 1.0.0
├── package-lock.json                       # Root version bumped to 1.0.0
├── src/
│   ├── index.ts                            # GLIA_VERSION = '1.0.0'
│   └── mcp/mcpServer.ts                    # MCP server version '1.0.0'
├── tests/
│   ├── integration/
│   │   ├── support.ts                      # Shared fake Discord transports, scripted Copilot stub, runtime harness
│   │   ├── agentFlow.test.ts               # Standard /agent + teaching/memory reuse + need-approval + guards + fallback DM
│   │   └── watchFlow.test.ts               # /watch CRUD UI + passive alerts + single-guild/plain-text guards
│   └── unit/
│       └── smoke.test.ts                   # Version expectation updated to 1.0.0
└── specs/
    └── 005-integration-hardening-and-release/  # Phase 5 Spec Kit artifacts
```

**Structure Decision**: Single TypeScript ESM project extending the existing `tests/integration/` and root packaging files per `PLAN.md` Section 7. The shared `tests/integration/support.ts` is a non-test helper file (excluded from Vitest discovery by `*.test.ts` include pattern) used only by the two integration suites.

## Complexity Tracking

No Constitution Check violations exist. Non-trivial decisions:
- **Scripted Copilot CLI stub over real loopback MCP bridge**: maximizes fidelity and proves actual MCP protocol/approval/session wiring; justified because mocking the MCP server would not exercise HTTP session auth, tool serialization, or approval gate behavior.
- **Shared integration harness**: avoids duplicating ~300 lines of fake Discord transports across two suites while keeping production seams untouched.
- **Installing `@github/copilot` in Docker runtime**: required so `COPILOT_CLI_PATH=copilot` resolves inside the container without operator image edits.
