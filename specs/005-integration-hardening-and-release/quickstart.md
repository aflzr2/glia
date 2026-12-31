# Quickstart Validation Guide: End-to-End Integration, Hardening & v1.0.0 Release

**Feature Branch**: `005-integration-hardening-and-release`  
**Date**: 2026-12-30  
**Plan**: [plan.md](./plan.md) | **Spec**: [spec.md](./spec.md)

## 1. Prerequisites

- Node.js 20+ and npm installed
- Dependencies installed (`npm ci` or `npm install`)
- Branch `005-integration-hardening-and-release` checked out
- Automated integration tests need no live Discord/Copilot credentials, `.env`, or network (loopback HTTP MCP bridge only)
- Optional live/Docker checks require populated `.env` and authenticated GitHub Copilot CLI

## 2. Targeted Integration Test Runs

```bash
npx vitest run tests/integration/agentFlow.test.ts
npx vitest run tests/integration/watchFlow.test.ts
```

Or all integration suites:

```bash
npx vitest run tests/integration/
```

## 3. Automated Exit Gates (Mandatory)

```bash
npm run lint
npm run typecheck
npm test
npm run build
```

All four must pass with zero errors on the feature branch and again on `main` after `--no-ff` merge.

## 4. End-to-End Validation Scenarios

### Scenario A — Standard `/agent` + Teaching/Memory Reuse (`agentFlow.test.ts`)
- Runtime starts cleanly with mocked Discord transports, registers 5 global User-Install commands, and attaches watcher listener.
- Owner `/agent` inside `TARGET_GUILD_ID` gets Ephemeral acknowledgment with task ID and `sourceChannelId` capture.
- Scripted Copilot stub receives wrapped prompt containing Dual-Language, Stealth, Owner mention `<@610106151060635649>`, `TARGET_GUILD_ID`, and source channel context.
- Assistant calls `memory_search` (miss) → `ask_owner` (blocks) → User Account DM question is plain-text Arabic (no embeds/components) → owner plain-text Bot DM reply resolves interaction without duplicate task → `memory_save` persists → English server message sent in target guild → Arabic plain-text `dm_owner` summary with clickable link.
- Second `/agent` run finds saved memory via `memory_search`, skips `ask_owner`, and completes with no extra interaction.
- Foreign-guild MCP tool call rejected before transport; zero foreign-guild transport calls.

### Scenario B — `need-approval` Approve / Edit / Cancel (`agentFlow.test.ts`)
- `need-approval: true` blocks `server_send_message` with `approval_required` before approval.
- `ask_owner` mode `need-approval` pauses for owner reply; Bot DM `"اعتمد"` unlocks gate and mutation succeeds; Arabic plain-text summary delivered.
- Edit path: User Account DM reply with modified instruction text resolves interaction with `source: 'user_dm'`; assistant acts only on edited subset; no duplicate task.
- Cancel path: `"الغ"` / `"cancel"` cancels waiting task; subsequent mutation returns `approval_blocked`; zero server messages; no fallback duplicate DM.

### Scenario C — Hardening Guards, Fallback DM & Shutdown (`agentFlow.test.ts`)
- Unauthorized `/agent` rejected Ephemerally with zero tasks/mutations/spawns.
- Foreign-guild `/agent` omits `sourceChannelId`; foreign-guild/foreign-channel server tool calls rejected.
- Script exiting 0 without `dm_owner` delivers exactly one fallback Arabic plain-text Owner DM; script with `${USER_TOKEN}` in stdout produces `[REDACTED]` in summary/fallback; spawner env has no `BOT_TOKEN`/`USER_TOKEN`.
- Idempotent `runtime.shutdown()` closes database, detaches watcher listener, destroys transports once.

### Scenario D — `/watch` Management UI (`watchFlow.test.ts`)
- `/watch rule:[text]` creates active watcher Ephemerally in Arabic; whitespace-only rejected.
- `/watch` lists watchers in ascending ID order with one interactive row per watcher capped at 5 rows, paired Pause/Resume + Delete buttons, and bounded overflow summary `<= 2000` chars.
- Owner button clicks toggle active state and delete watcher with in-place Ephemeral updates; stale ID refreshes list with Arabic notice; unauthorized clicks rejected Ephemerally with zero DB changes.

### Scenario E — Passive Alerts & Guards (`watchFlow.test.ts`)
- Matching target-guild `message_create` triggers exactly one consolidated plain-text Arabic Owner DM (zero embeds/buttons, zero server-channel posts) with both watcher IDs/rules and `https://discord.com/channels/1424000843795136645/[channelId]/[messageId]`.
- Foreign-guild, DM/private (`guildId: null`), and self-authored (`authorId === SELF_ID`) events produce zero alerts.
- Paused watcher skipped until resumed via `/watch` button.
- Matching `channel_create` delivers channel link alert.

### Scenario F — Release Packaging & Git Flow
```bash
node -e "console.log(require('./package.json').version)"          # 1.0.0
grep -n "GLIA_VERSION" src/index.ts                                 # '1.0.0'
grep -n "version:" src/mcp/mcpServer.ts                             # '1.0.0'
git diff --check
git status
git tag -l                                                          # includes v1.0.0 after release
docker compose config                                               # operator optional check
```
- Verify `Dockerfile` multi-stage build (`npm ci`, `npm run build`, runtime copies `dist/`/`node_modules`, installs `@github/copilot`, creates `/app/data` and `/root/.config/github-copilot`, `CMD ["node", "dist/index.js"]`).
- Verify `.dockerignore` excludes `.env*`, `.git`, `node_modules`, `dist`, `data`, `tests`, `specs`.
- Verify `docker-compose.yml` has `env_file: .env`, `init: true`, restart policy, log rotation, and `glia_data`/`copilot_auth` volumes.
- Verify `README.md` has install, env table, local/Docker commands, Discord setup, commands, and exit gates.
