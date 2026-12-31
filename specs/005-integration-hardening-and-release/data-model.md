# Phase 5 Data Model: End-to-End Integration, Hardening & v1.0.0 Release

**Feature Branch**: `005-integration-hardening-and-release`  
**Date**: 2026-12-30  
**Spec**: [spec.md](./spec.md)

## 1. Persistence & Configuration (Zero Schema Changes)

Phase 5 introduces **zero SQLite schema migrations and zero new environment variables**:
- Integration tests use `openDatabase(':memory:')` via `sqliteDbPath: ':memory:'` to exercise real `memories`, `tasks`, and `watchers` tables with automatic isolation per test and `runtime.shutdown()` closing the handle.
- Release metadata only: `package.json` version `1.0.0`, `GLIA_VERSION = '1.0.0'`, MCP server version `'1.0.0'`.
- `.env` contract remains exactly as defined in `.env.example`:

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `BOT_TOKEN` | Yes | — | Official User-Install Bot token |
| `BOT_CLIENT_ID` | Yes | — | Discord application snowflake for global command registration |
| `USER_TOKEN` | Yes | — | User Account worker token (never logged/committed) |
| `OWNER_USER_ID` | Yes | — | Locked owner snowflake `610106151060635649` |
| `TARGET_GUILD_ID` | Yes | — | Locked target guild snowflake `1424000843795136645` |
| `SQLITE_DB_PATH` | No | `./data/glia.db` | SQLite path (Compose overrides to `/app/data/glia.db`) |
| `INTERACTION_TIMEOUT_MS` | No | `1200000` | `ask_owner` / need-approval wait timeout |
| `COPILOT_CLI_PATH` | No | `copilot` | Headless GitHub Copilot CLI executable |
| `COPILOT_CLI_TIMEOUT_MS` | No | `300000` | Active assistant run timeout |

## 2. Integration Test Domain Models (`tests/integration/support.ts`)

### 2.1 Integration Harness Options & Capture Buckets

| Capture / Control | Shape | Purpose |
| --- | --- | --- |
| `ephemeralReplies` | `Array<{ kind: 'slash' | 'button_reply' | 'button_update'; payload: BotEphemeralReplyPayload }>` | Asserts 100% Ephemeral Bot responses & button in-place updates |
| `botDmReplies` | `string[]` | Captures plain-text Bot DM acknowledgments (zero embeds/buttons) |
| `ownerDmPayloads` | `Array<SanitizedPlainTextPayload & { recipientUserId: string }>` | Captures User Account DMs (ask/approval questions, summaries, fallback notices, alerts, idle acks) |
| `sentServerMessages` | `Array<{ guildId: string; channelId: string; content: string }>` | Captures server-targeted messages from `server_send_message` (English, plain text) |
| `serverActionCalls` | `Array<{ operation: string; guildId: string; ... }>` | Verifies single-guild isolation at transport boundary |
| `registeredCommands` | `RESTPostAPIChatInputApplicationCommandsJSONBody[]` | Captures global User-Install command definitions at startup |
| `spawnRequests` | `CopilotSpawnRequest[]` | Captures `-p` prompt, MCP config JSON, sanitized env |
| `diagnostics` | `RuntimeDiagnosticEvent[]` | Captures startup rollback/fallback failures with redacted secrets |
| `watcherEvents` | emitter functions | Drives real `WatcherListener` `messageCreate` / `channelCreate` |
| `emitUserDm(event)` | function | Simulates Owner User Account DM intake |
| `emitBotDm(event)`, `emitSlash(...)`, `emitButton(...)` | functions | Simulates Official Bot events through registered listeners |

### 2.2 Scripted Copilot CLI Stub Context

| Field / Method | Type | Purpose |
| --- | --- | --- |
| `prompt` | `string` | The full `-p` wrapped prompt (asserts dual-language/stealth/owner/guild/approval/source pointer) |
| `mcpUrl` | `string` | Loopback MCP bridge URL parsed from `--additional-mcp-config` |
| `mcpHeaders` | `Record<string,string>` | Includes `X-Glia-Session` header token |
| `callTool(name, args)` | `Promise<{ isError; envelope: { ok; data?; error? } }>` | Real MCP tool invocation with JSON envelope parsing |
| `listTools()` | `Promise<Array<{ name: string }>>` | Optional tool discovery check |
| `request` | `CopilotSpawnRequest` | Raw spawn arguments/command/env for assertions |
| script return | `{ exitCode?: number; stdout?: string; stderr?: string }` | Controls process outcome and secret-redaction checks |

### 2.3 Fake Discord Transport State

- **Fake Bot transport**: `login()` triggers `ready`; exposes `emitSlashCommand`, `emitButtonInteraction`, `emitDirectMessage`; each interaction object structurally exposes only Ephemeral methods for replies/updates; DM event exposes only `replyPlainText(content)`.
- **Fake User Account transport**: `openDmChannel(ownerUserId)` captures payloads; `emitMessageCreate` simulates owner/non-owner DM; `login()` triggers `ready`.
- **Fake ServerActions transport**: Implements all 15 `ServerActionsTransport` methods; throws immediately if called with `guildId !== TARGET_GUILD_ID`; resolves target channels to target guild and a designated foreign channel to `FOREIGN_GUILD_ID`; records messages and operations.
- **Fake WatcherEventSource**: exposes `emitMessageCreate(WatcherMessageTriggerEvent)` and `emitChannelCreate(WatcherChannelTriggerEvent)` fanning out to subscribed `WatcherListener` callbacks.

## 3. Release Artifact Models

| Artifact | Required Contents | Validation |
| --- | --- | --- |
| `package.json` / `package-lock.json` | Version `1.0.0`, scripts unchanged | `npm run build`, `npm test` |
| `src/index.ts` | `GLIA_VERSION = '1.0.0'`, exports unchanged | `tests/unit/smoke.test.ts` |
| `src/mcp/mcpServer.ts` | `McpServer` version `'1.0.0'` | existing MCP tests |
| `Dockerfile` | Multi-stage base/deps/build/runtime using `node:22-bookworm-slim`; native build deps for `better-sqlite3`; global `@github/copilot`; copies `node_modules`, `dist`, `package.json`; `NODE_ENV=production`; creates `/app/data`, `/root/.config/github-copilot`; `CMD ["node", "dist/index.js"]` | Static review; `docker build` operator check |
| `.dockerignore` | Excludes `.env*`, `.git`, `node_modules`, `dist`, `data`, `coverage`, `logs`, `tests`, `specs`, `.agents`, `.github`, `.specify`, `.commandcode` | Static review; ensures secrets not baked |
| `docker-compose.yml` | `glia` service build, `env_file: .env`, `SQLITE_DB_PATH=/app/data/glia.db`, `restart: unless-stopped`, `init: true`, `glia_data:/app/data`, `copilot_auth:/root/.config/github-copilot`, JSON log rotation | Static review; `docker compose config` operator check |
| `README.md` | Install, env table, Copilot CLI auth, local run, Compose run, Discord User-Install setup, slash/DM/watch usage, exit gates, security/out-of-scope notes | Static review matches PLAN.md final deliverable |

## 4. Constitutional Permanent Out-of-Scope Audit (FR-011)

| # | Forbidden Capability | Phase 5 Verification |
| --- | --- | --- |
| 1 | Incremental "new messages only" watermark tracking | No state/columns/tools added |
| 2 | Scheduled prompts / cron jobs | No scheduler or cron added |
| 3 | Channel transcript export tools | No export/backup code added |
| 4 | Multi-speed pacing profiles / bypasses | Pacing untouched; tests inject sleep only via existing test seam |
| 5 | Multi-server / cross-guild execution | Integration tests explicitly assert foreign-guild MCP/watcher rejection |
| 6 | User Account embeds or buttons | Integration tests assert captured Owner DMs/alerts have zero `embeds`/`components` |
| 7 | Interactive approval buttons | Approval flow tests use plain-text DM replies only |
| 8 | Public AI feedback outside Ephemeral / Owner DM | Tests assert Ephemeral-only Bot replies and Owner-only DM delivery |
| 9 | Saved command macros / prompt aliases | No commands/macros added |
| 10 | Reply-to-act on `/watch` alerts | Alert format has link only; no alert-binding state added |
| 11 | Automated account health/disconnect DM alerts | Failure diagnostics only; tests assert no health DMs |
| 12 | Attachment/image vision analysis | Watcher tests use text-only events; no attachment download code added |
| 13 | AI-compiled pre-filter rule engine | No LLM calls on watch events; deterministic matcher unchanged |
