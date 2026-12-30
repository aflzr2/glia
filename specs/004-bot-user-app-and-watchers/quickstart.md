# Quickstart Validation Guide: Official User-Install Bot Interface, Passive Watchers, and Full Runtime Lifecycle

**Feature Branch**: `004-bot-user-app-and-watchers`  
**Date**: 2026-12-31  
**Plan**: [plan.md](./plan.md) | **Spec**: [spec.md](./spec.md)

## 1. Prerequisites

- Node.js 20+ (LTS) and npm installed
- Dependencies installed (`npm install`)
- Active branch checked out to `004-bot-user-app-and-watchers`
- For live smoke runs (optional; automated tests run completely offline with mocked transports): `.env` populated from `.env.example` with `BOT_TOKEN`, `BOT_CLIENT_ID`, `USER_TOKEN`, `OWNER_USER_ID=610106151060635649`, and `TARGET_GUILD_ID=1424000843795136645`

## 2. Automated Quality & Exit Gates

Every merge into `main` must pass all four constitutional automated exit gates with zero errors:

```bash
npm run lint
npm run typecheck
npm test
npm run build
```

Targeted Phase 4 unit test runs during development:

```bash
npx vitest run tests/unit/botCommands.test.ts tests/unit/botClient.test.ts tests/unit/watcherListener.test.ts
```

## 3. End-to-End Validation Scenarios

### Scenario A — User-Install Global Slash Command Registration & Schema Verification
- **Suite**: `tests/unit/botCommands.test.ts`
- **Contract**: [contracts/bot-commands-and-client.md](./contracts/bot-commands-and-client.md#1-global-user-install-command-registration-srcbotregistercommandsts)
- **Verify**:
  - `buildSlashCommandDefinitions()` outputs exactly 5 commands: `agent`, `watch`, `status`, `cancel`, `memory`.
  - Every command serializes `integration_types: [1]` (`ApplicationIntegrationType.UserInstall` ONLY) and `contexts: [0, 1, 2]` (`Guild`, `BotDM`, `PrivateChannel`).
  - `registerGlobalCommands()` submits to global application commands via the injectable transport and redacts `BOT_TOKEN` on REST failure.

### Scenario B — Owner-Only Lock, Ephemeral-Only Replies & Context-Aware `/agent`
- **Suite**: `tests/unit/botCommands.test.ts`
- **Contract**: [contracts/bot-commands-and-client.md](./contracts/bot-commands-and-client.md#2-slash-command--button-handler-contracts-srcbotcommandsts)
- **Verify**:
  - Unauthorized users (`userId !== OWNER_USER_ID`) receive strictly Ephemeral Arabic rejections across all 5 commands and `/watch` buttons with zero queue/DB mutations and zero leaked state.
  - `/agent` invoked inside `TARGET_GUILD_ID` captures `sourceChannelId = channelId`; `/agent` invoked in a foreign guild, Bot DM, or PrivateChannel sets `sourceChannelId = null`.
  - Whitespace-only `/agent prompt` is rejected Ephemerally in Arabic without enqueuing.

### Scenario C — `/watch`, `/status`, `/cancel`, and `/memory` Ephemeral Flows
- **Suite**: `tests/unit/botCommands.test.ts`
- **Contract**: [contracts/bot-commands-and-client.md](./contracts/bot-commands-and-client.md#22-watchcommandts)
- **Verify**:
  - `/watch rule:<text>` creates an active watcher and replies Ephemerally in Arabic with `#<id>`.
  - `/watch` without `rule` lists watchers ordered by ascending numeric ID with 1 row per watcher (`Pause`/`Resume` + `Delete`) capped at 5 interactive rows; when >5 watchers exist, remaining watchers and total count appear in a bounded plain-text summary `<= 2000` chars.
  - Clicking `Pause`/`Resume` or `Delete` as owner mutates SQLite and updates the Ephemeral message in place; stale watcher IDs refresh cleanly with an Arabic notice.
  - `/status` displays active task, queued count, pending `InteractionBus` state, and User Account readiness Ephemerally in Arabic.
  - `/cancel` cancels ONLY the active/waiting task while preserving subsequent queued tasks.
  - `/memory list` bounds output strictly within `<= 2000` chars; `/memory forget id:<int>` validates positive integer IDs and deletes matching records.

### Scenario D — Bot DM Dual Routing & Outbound Restriction
- **Suite**: `tests/unit/botClient.test.ts`
- **Contract**: [contracts/bot-commands-and-client.md](./contracts/bot-commands-and-client.md#3-official-bot-client--dm-listener-srcbotbotclientts)
- **Verify**:
  - Pending `ask_owner` / `need-approval` wait on `InteractionBus` resolves first via Bot DM (`source: 'bot_dm'`) without enqueuing a duplicate task, returning a concise plain-text Arabic ack in Bot DM.
  - Idle Bot DM `"الغ"` / `"cancel"` (case-insensitive) cancels ONLY the active/waiting task; any other non-empty text enqueues `{ needApproval: false, sourceChannelId: null }` with a plain-text Arabic ack.
  - Non-owner DMs, Bot self-authored messages, non-DM channel events, and whitespace-only DMs are silently ignored with zero replies.

### Scenario E — Passive `/watch` Listener, Single-Guild Guard & Consolidated Plain-Text Alerts
- **Suite**: `tests/unit/watcherListener.test.ts`
- **Contract**: [contracts/watcher-listener.md](./contracts/watcher-listener.md)
- **Verify**:
  - Events from foreign guilds, DMs, or authored by `selfUserId` are immediately ignored before querying watchers.
  - Paused watchers (`isActive: false`) never match or trigger alerts.
  - Active watchers match deterministically on case-insensitive normalized phrase substring OR all significant non-stopword tokens across combined text-only metadata (`message_create` and `channel_create`), with zero attachment vision and zero AI calls.
  - Multi-watcher matches on a single event consolidate into ONE plain-text Arabic Owner DM via `OwnerDmSender` containing all matched watcher IDs/rules and the clickable Discord URL (zero embeds, zero buttons).
  - Delivery failures emit secret-redacted diagnostics without crashing or sending automated health/disconnect DMs.

### Scenario F — Unified Runtime Startup, Rollback, Fallback Owner DM & Graceful Shutdown
- **Suite**: `tests/unit/botClient.test.ts`
- **Contract**: [contracts/runtime-lifecycle.md](./contracts/runtime-lifecycle.md)
- **Verify**:
  - `createGliaRuntime()` / `startGlia()` executes steps 1 -> 6 in exact deterministic order (including reconciling stale DB tasks from prior runs).
  - Startup or command-registration failure rolls back already-started subsystems in reverse order and throws a secret-redacted error (zero `BOT_TOKEN` / `USER_TOKEN` leakage).
  - Idle User Account DM commands mirror Bot DM idle routing (`"الغ"`/`"cancel"` cancels active/waiting task; other text enqueues with Arabic ack via `OwnerDmSender`).
  - Task executor sends ONE fallback plain-text Arabic Owner DM when a task finishes `completed`, `failed`, or timed out without `dm_owner` having succeeded, and NEVER duplicates when `ownerNotified === true` or sends fallback DMs for cancelled tasks.
  - Repeated `shutdown()` calls and `SIGINT`/`SIGTERM` signals execute idempotent reverse-order teardown leaving zero orphan listeners and closed SQLite handles.
  - Importing `src/index.ts` does NOT auto-start the runtime (`isDirectExecution()` returns `false` under Vitest).
