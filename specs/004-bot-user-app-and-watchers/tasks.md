---

description: "Actionable, dependency-ordered task list for Phase 4 (Official User-Install Bot Interface, Passive Watchers, and Full Runtime Lifecycle)"
---

# Tasks: Official User-Install Bot Interface, Passive Watchers, and Full Runtime Lifecycle

**Input**: Design documents from `/specs/004-bot-user-app-and-watchers/`

**Prerequisites**: [plan.md](./plan.md) (required), [spec.md](./spec.md) (required for user stories), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/](./contracts/), [quickstart.md](./quickstart.md)

**Tests**: Unit tests ARE explicitly requested across all Phase 4 modules (`tests/unit/botCommands.test.ts`, `tests/unit/botClient.test.ts`, `tests/unit/watcherListener.test.ts`) to satisfy constitutional Structural Guard Verification and the 4 mandatory automated exit gates.

**Organization**: Tasks are grouped by user story in strict priority order (P1: US1 → US2; P2: US3 → US4 → US5 → US6) so every story is independently implementable and testable.

## Format: `- [ ] [TaskID] [P?] [Story?] [ROUTING] Description with file path`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: User story traceability (`[US1]`–`[US6]`; omitted on Setup, Foundational, and Polish phases)
- **[ROUTING]**: Mandatory agent assignment tag on every task:
  - **`[WORKER]`** (github copilot): `src/types/phase4.ts`, `src/bot/registerCommands.ts`, slash command builders & handlers (`src/bot/commands/{agentCommand,watchCommand,statusCommand,cancelCommand,memoryCommand}.ts`), and `tests/unit/botCommands.test.ts`.
  - **`[ORCHESTRATOR]`** (neon medium): Setup scaffolding, `src/bot/botClient.ts`, `src/account/watcherListener.ts`, `src/index.ts` runtime wiring, `tests/unit/botClient.test.ts`, `tests/unit/watcherListener.test.ts`, `tests/unit/smoke.test.ts` version update, constitutional FR-017/FR-018 audit, and exit gates.
- **ESM Convention**: All relative TypeScript imports in `src/` and `tests/` MUST use explicit `.js` extensions per `tsconfig.json` (`"module": "NodeNext"`).

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Ensure Phase 4 directory layout (`src/bot/commands/`) and baseline dependencies/reused Phase 1–3 modules match the implementation plan.

- [ ] T001 [ORCHESTRATOR] Create Phase 4 directories (`src/bot/commands/`) and verify `package.json` (`discord.js` v14, `vitest`, `eslint`, `typescript`), `tsconfig.json` (`NodeNext` strict ESM), and reused Phase 1–3 modules (`src/config/env.ts`, `src/db/sqlite.ts`, `src/db/memoryRepository.ts`, `src/db/taskRepository.ts`, `src/db/watcherRepository.ts`, `src/core/interactionBus.ts`, `src/core/taskQueue.ts`, `src/core/messageFormatter.ts`, `src/account/guildGuard.ts`, `src/account/ownerDmSender.ts`, `src/account/selfbotClient.ts`, `src/account/serverActions.ts`, `src/mcp/mcpServer.ts`, `src/agent/copilotRunner.ts`, `src/types/phase1.ts`, `src/types/phase2.ts`, `src/types/phase3.ts`) match the project structure in `specs/004-bot-user-app-and-watchers/plan.md`

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Shared Phase 4 constants, DTOs, interaction/transport/watcher/runtime seams, diagnostic event types, and typed error classes that MUST complete before any user story work begins.

**⚠️ CRITICAL**: No user story work can begin until `T002` is complete.

- [ ] T002 [WORKER] Implement shared Phase 4 operational constants, domain DTOs, structural Ephemeral-only interaction & transport seams (`RegisterGlobalCommandsOptions`, `RegisterCommandsTransport`, `RegisterGlobalCommandsResult`, `BotSlashCommandInteraction`, `BotButtonInteraction`, `BotTransportClient`, `BotCommandContext`, `BotClientOptions`, `WatcherEventSource`, `WatcherListenerOptions`, `CreateGliaRuntimeOptions`, `StartGliaOptions`, `GliaRuntime`), diagnostic event types, and typed error classes in `src/types/phase4.ts`, defining canonical models per `specs/004-bot-user-app-and-watchers/data-model.md`, `specs/004-bot-user-app-and-watchers/contracts/bot-commands-and-client.md`, `specs/004-bot-user-app-and-watchers/contracts/watcher-listener.md`, and `specs/004-bot-user-app-and-watchers/contracts/runtime-lifecycle.md` for `GLIA_SLASH_COMMAND_NAMES`, `WATCH_BUTTON_CUSTOM_ID_PREFIX`, `MAX_WATCH_INTERACTIVE_ROWS`, `MAX_STATUS_PROMPT_PREVIEW_CHARS`, `MAX_WATCH_RULE_PREVIEW_CHARS`, `MAX_MEMORY_CONTENT_PREVIEW_CHARS`, `MAX_WATCH_ALERT_SNIPPET_CHARS`, `GliaSlashCommandName`, `WatchButtonAction`, `ParsedWatchButtonCustomId.action`, `ParsedWatchButtonCustomId.watcherId`, `BotInteractiveButton.customId`, `BotInteractiveButton.label`, `BotInteractiveButton.style`, `BotActionRow.buttons`, `BotEphemeralReplyPayload.content`, `BotEphemeralReplyPayload.components`, `BotClientReadinessState`, `BotClientReadinessSnapshot.state`, `BotClientReadinessSnapshot.isReady`, `BotClientReadinessSnapshot.botUserId`, `BotClientReadinessSnapshot.ownerUserId`, `BotClientReadinessSnapshot.targetGuildId`, `BotDirectMessageEvent.id`, `BotDirectMessageEvent.channelId`, `BotDirectMessageEvent.channelType`, `BotDirectMessageEvent.authorId`, `BotDirectMessageEvent.authorIsBot`, `BotDirectMessageEvent.content`, `BotDirectMessageEvent.replyPlainText`, `BotDmRoutingDecision`, `OperationalStatusSnapshot.activeTask`, `OperationalStatusSnapshot.queuedCount`, `OperationalStatusSnapshot.isQueueShuttingDown`, `OperationalStatusSnapshot.pendingInteraction`, `OperationalStatusSnapshot.userAccount`, `WatcherMessageTriggerEvent.kind`, `WatcherMessageTriggerEvent.guildId`, `WatcherMessageTriggerEvent.channelId`, `WatcherMessageTriggerEvent.channelName`, `WatcherMessageTriggerEvent.parentName`, `WatcherMessageTriggerEvent.messageId`, `WatcherMessageTriggerEvent.authorId`, `WatcherMessageTriggerEvent.authorUsername`, `WatcherMessageTriggerEvent.authorDisplayName`, `WatcherMessageTriggerEvent.content`, `WatcherChannelTriggerEvent.kind`, `WatcherChannelTriggerEvent.guildId`, `WatcherChannelTriggerEvent.channelId`, `WatcherChannelTriggerEvent.channelName`, `WatcherChannelTriggerEvent.channelType`, `WatcherChannelTriggerEvent.parentName`, `WatcherTriggerEvent`, `WatcherEvaluationOutcome`, `GliaRuntimeState`, `BotLifecycleError`, `BotCommandRegistrationError`, `GliaRuntimeLifecycleError`, `BotDiagnosticEvent`, `WatcherDiagnosticEvent`, and `RuntimeDiagnosticEvent` (depends on T001)

**Checkpoint**: Foundation ready — US1 (`T003`–`T005`) and US5 (`T016`–`T017`) can now begin in parallel across `[WORKER]` and `[ORCHESTRATOR]`.

---

## Phase 3: User Story 1 - Personal User-Install Bot Access Control and Context-Aware `/agent` Dispatch (Priority: P1) 🎯 MVP

**Goal**: Publish all 5 global slash commands strictly as personal User-Install commands (`ApplicationIntegrationType.UserInstall`, `Guild`/`BotDM`/`PrivateChannel` contexts) and implement `/agent` with Owner-Only rejection, structural Ephemeral-only Arabic responses, conditional `sourceChannelId` capture strictly inside `TARGET_GUILD_ID`, and sequential `TaskQueue` enqueueing.

**Independent Test**: Run `npx vitest run tests/unit/botCommands.test.ts` (US1 suite) and verify exact serialized JSON for all 5 global User-Install commands, `BOT_TOKEN` redaction on REST registration errors, Owner-Only Ephemeral rejection with zero queue mutations, `sourceChannelId` capture inside `TARGET_GUILD_ID` vs. `null` in foreign guilds/Bot DMs/PrivateChannels, `need-approval` defaulting to `false`, empty prompt validation, and shutdown handling.

### Tests for User Story 1 ⚠️

> **NOTE: Write these tests FIRST, ensure they FAIL before implementation**

- [ ] T003 [P] [US1] [WORKER] Write US1 unit tests in `tests/unit/botCommands.test.ts` covering: `buildSlashCommandDefinitions()` outputting all 5 commands (`agent`, `watch`, `status`, `cancel`, `memory` with `list`/`forget` subcommands and `forget.id` integer `min_value: 1`) locked strictly to `integration_types: [1]` (`ApplicationIntegrationType.UserInstall`) and `contexts: [0, 1, 2]`, `registerGlobalCommands()` submitting via injectable `RegisterCommandsTransport`, validating `botToken`/`botClientId`, and redacting `BOT_TOKEN` inside `BotCommandRegistrationError`; and `handleAgentCommand()` enforcing Owner-Only Ephemeral Arabic rejection with zero queue side effects, `sourceChannelId` capture strictly when `guildId === TARGET_GUILD_ID` with valid snowflake `channelId`, `sourceChannelId: null` in foreign guilds/Bot DMs/PrivateChannels, `need-approval` defaulting to `false` or honoring `true`, whitespace-only prompt validation error, and clean Ephemeral Arabic notice during shutdown (`QueueShutdownError` / `isShuttingDown()`) per `specs/004-bot-user-app-and-watchers/contracts/bot-commands-and-client.md` Sections 1 & 2.1 and `specs/004-bot-user-app-and-watchers/quickstart.md` Scenarios A & B (depends on T002)

### Implementation for User Story 1

- [ ] T004 [P] [US1] [WORKER] Implement `buildSlashCommandDefinitions()` and `registerGlobalCommands()` using `discord.js` v14 `SlashCommandBuilder`, `REST`, and `Routes.applicationCommands(botClientId)` with injectable `RegisterCommandsTransport`, input validation (`DISCORD_SNOWFLAKE_REGEX`), and `sanitizeErrorWithSecrets()` redaction wrapping REST errors in `BotCommandRegistrationError` in `src/bot/registerCommands.ts` per `specs/004-bot-user-app-and-watchers/contracts/bot-commands-and-client.md` Section 1 and `specs/004-bot-user-app-and-watchers/data-model.md` (`GLIA_SLASH_COMMAND_NAMES`, `GliaSlashCommandName`, `BotCommandRegistrationError`) (depends on T003)
- [ ] T005 [P] [US1] [WORKER] Implement `handleAgentCommand()` in `src/bot/commands/agentCommand.ts` enforcing Owner-Only Guard, shutdown check, prompt trimming/validation, `need-approval` boolean option (default `false`), Single-Guild `sourceChannelId` capture (`ctx.guildGuard.isTargetGuild(interaction.guildId)` + `DISCORD_SNOWFLAKE_REGEX`, else `null`), `ctx.taskQueue.enqueue()` with `QueueShutdownError` handling, and Ephemeral Arabic reply with `#<taskId>` per `specs/004-bot-user-app-and-watchers/contracts/bot-commands-and-client.md` Section 2.1 and `specs/004-bot-user-app-and-watchers/data-model.md` (`BotEphemeralReplyPayload.content`, `BotEphemeralReplyPayload.components`) (depends on T003)

**Checkpoint**: User Story 1 (MVP) is independently functional and passes its command-registration and `/agent` test suite in `tests/unit/botCommands.test.ts`.

---

## Phase 4: User Story 2 - Official Bot Direct Message Input and Dual DM Reply Routing (Priority: P1)

**Goal**: Deliver `BotClient` and `createDefaultBotTransportClient()` with minimal non-privileged Bot DM intents (`GatewayIntentBits.DirectMessages`, `Partials.Channel`), centralized Owner-Only and structural Ephemeral-only guards on interactions, secret-safe lifecycle & `toJSON()`/`inspect`, and full Bot DM routing into `InteractionBus` (`source: 'bot_dm'`) and idle cancel/enqueue with concise plain-text Arabic receipts only.

**Independent Test**: Run `npx vitest run tests/unit/botClient.test.ts` (US2 suite) with a mocked `BotTransportClient` and verify gateway startup/readiness/idempotent shutdown, `BotLifecycleError` during shutdown, secret redaction in `toJSON()`/diagnostics, Owner-Only & Ephemeral-only `/agent` and unknown-command/button handling, `InteractionBus` priority routing (`source: 'bot_dm'`) without duplicate task enqueueing, idle `"الغ"`/`"cancel"` active-task cancellation, idle task enqueueing (`needApproval: false`, `sourceChannelId: null`) with plain-text Arabic receipts, and silent ignoring of non-owner, self/bot, non-DM, and whitespace-only DMs.

### Tests for User Story 2 ⚠️

> **NOTE: Write these tests FIRST, ensure they FAIL before implementation**

- [ ] T006 [US2] [ORCHESTRATOR] Write US2 unit tests for `BotClient` in `tests/unit/botClient.test.ts` covering: gateway `start()` / `ready` / `disconnect` / idempotent `shutdown()` transitions and `BotLifecycleError` when starting during shutdown, `toJSON()` and `nodejs.util.inspect.custom` redacting `botToken`, Owner-Only Guard rejecting unauthorized slash/button interactions Ephemerally with zero side effects, Ephemeral Arabic fallback on unknown slash command names / unknown button customIds / redacted handler errors, `/agent` end-to-end dispatch through `BotClient`, and `handleIncomingDirectMessage()` across all `BotDmRoutingDecision` paths (silent ignore on non-DM, self/bot author, unauthorized sender, and whitespace-only content; Arabic shutting-down notice during shutdown; priority routing to `InteractionBus` with `source: 'bot_dm'` resolving pending `ask_owner`/`need-approval` or cancelling without enqueueing a duplicate task; idle `"الغ"`/`"cancel"` case-insensitive cancellation of ONLY the active/waiting task leaving queued tasks intact; idle non-empty text enqueueing `{ needApproval: false, sourceChannelId: null }` with concise plain-text Arabic ack and zero embeds/buttons) per `specs/004-bot-user-app-and-watchers/contracts/bot-commands-and-client.md` Section 3 and `specs/004-bot-user-app-and-watchers/quickstart.md` Scenario D (depends on T002, T005)

### Implementation for User Story 2

- [ ] T007 [US2] [ORCHESTRATOR] Implement `createDefaultBotTransportClient()` (configuring `discord.js` v14 `Client` strictly with `GatewayIntentBits.DirectMessages` and `Partials.Channel`—omitting `Guilds` and `MessageContent`—and adapting `replyEphemeral()` with `flags: MessageFlags.Ephemeral`, `updateEphemeral()`, and `replyPlainText()` with zero embeds/buttons) and `BotClient` (`getReadinessStatus()`, idempotent `start()`/`shutdown()`, Owner-Only & Ephemeral-only `handleSlashCommand()` routing `agent` plus unknown-command fallback, `handleButtonInteraction()` with Owner-Only guard & unknown-button fallback, `handleIncomingDirectMessage()` including `QueueShutdownError` handling on idle enqueue, secret-redacted `BotDiagnosticEvent` reporting, and token-free `toJSON()`/`inspect`) in `src/bot/botClient.ts` per `specs/004-bot-user-app-and-watchers/contracts/bot-commands-and-client.md` Section 3 and `specs/004-bot-user-app-and-watchers/data-model.md` (`BotClientReadinessState`, `BotClientReadinessSnapshot.state`, `BotClientReadinessSnapshot.isReady`, `BotClientReadinessSnapshot.botUserId`, `BotClientReadinessSnapshot.ownerUserId`, `BotClientReadinessSnapshot.targetGuildId`, `BotDirectMessageEvent.id`, `BotDirectMessageEvent.channelId`, `BotDirectMessageEvent.channelType`, `BotDirectMessageEvent.authorId`, `BotDirectMessageEvent.authorIsBot`, `BotDirectMessageEvent.content`, `BotDirectMessageEvent.replyPlainText`, `BotDmRoutingDecision`, `BotLifecycleError`, `BotDiagnosticEvent`) (depends on T005, T006)

**Checkpoint**: All Priority P1 user stories (US1 and US2) are independently functional and verified.

---

## Phase 5: User Story 3 - Operational Control and Memory Inspection via `/status`, `/cancel`, and `/memory` (Priority: P2)

**Goal**: Implement `/status`, `/cancel`, and `/memory` (`list` and `forget`) as Owner-Only, Ephemeral-only Arabic command handlers and wire them into `BotClient`.

**Independent Test**: Run `npx vitest run tests/unit/botCommands.test.ts tests/unit/botClient.test.ts` and verify `/status` live operational snapshots across idle/active/pending-interaction/User-Account-readiness states, `/cancel` cancelling ONLY the active/waiting task while preserving queued tasks, bounded `/memory list` (`<= 2000` chars) & empty state, `/memory forget` positive-integer validation and deletion/not-found handling, Owner-Only Ephemeral rejections, and full `BotClient` slash routing.

### Tests for User Story 3 ⚠️

> **NOTE: Write these tests FIRST, ensure they FAIL before implementation**

- [ ] T008 [US3] [WORKER] Add US3 unit tests for `/status`, `/cancel`, and `/memory` (`list` and `forget`) to `tests/unit/botCommands.test.ts` covering: Owner-Only Ephemeral Arabic rejection across all three handlers with zero mutations; `buildOperationalStatusSnapshot()` and `formatStatusReply()` / `handleStatusCommand()` displaying idle vs. active task ID/status/bounded prompt preview, queued task count, pending `ask_owner`/`need-approval` wait, and all 4 User Account readiness states within `<= 2000` chars; `handleCancelCommand()` cancelling ONLY the active/waiting task while leaving queued tasks intact vs. idle no-active-task message; and `formatMemoryListReply()` / `handleMemoryCommand()` handling empty memory list, populated list strictly bounded `<= 2000` chars with total count when truncated, `/memory forget` valid positive-integer deletion vs. non-existent ID vs. non-positive/non-integer validation rejection, unknown subcommand rejection, and shutdown check per `specs/004-bot-user-app-and-watchers/contracts/bot-commands-and-client.md` Sections 2.3–2.5 and `specs/004-bot-user-app-and-watchers/quickstart.md` Scenario C (depends on T003)

### Implementation for User Story 3

- [ ] T009 [P] [US3] [WORKER] Implement `buildOperationalStatusSnapshot()`, `formatStatusReply()`, and `handleStatusCommand()` in `src/bot/commands/statusCommand.ts` per `specs/004-bot-user-app-and-watchers/contracts/bot-commands-and-client.md` Section 2.3 and `specs/004-bot-user-app-and-watchers/data-model.md` (`MAX_STATUS_PROMPT_PREVIEW_CHARS`, `OperationalStatusSnapshot.activeTask`, `OperationalStatusSnapshot.queuedCount`, `OperationalStatusSnapshot.isQueueShuttingDown`, `OperationalStatusSnapshot.pendingInteraction`, `OperationalStatusSnapshot.userAccount`, `BotEphemeralReplyPayload.content`) (depends on T008)
- [ ] T010 [P] [US3] [WORKER] Implement `handleCancelCommand()` cancelling strictly the active/waiting task via `ctx.taskQueue.cancelActive()` (leaving subsequent queued tasks intact) with Ephemeral Arabic confirmation in `src/bot/commands/cancelCommand.ts` per `specs/004-bot-user-app-and-watchers/contracts/bot-commands-and-client.md` Section 2.4 and `specs/004-bot-user-app-and-watchers/data-model.md` (`BotEphemeralReplyPayload.content`) (depends on T008)
- [ ] T011 [P] [US3] [WORKER] Implement `formatMemoryListReply()` and `handleMemoryCommand()` (`list` bounded within Discord's 2,000-character limit and `forget` validating positive safe integer IDs and deleting via `ctx.memoryRepository.deleteById()`) in `src/bot/commands/memoryCommand.ts` per `specs/004-bot-user-app-and-watchers/contracts/bot-commands-and-client.md` Section 2.5 and `specs/004-bot-user-app-and-watchers/data-model.md` (`MAX_MEMORY_CONTENT_PREVIEW_CHARS`, `BotEphemeralReplyPayload.content`) (depends on T008)
- [ ] T012 [US3] [ORCHESTRATOR] Wire `/status`, `/cancel`, and `/memory` command handlers into `BotClient.handleSlashCommand()` in `src/bot/botClient.ts` and add routing tests in `tests/unit/botClient.test.ts` verifying Owner-Only and Ephemeral dispatch for all three commands (depends on T007, T009, T010, T011)

**Checkpoint**: User Story 3 is independently functional and verified through both direct handler tests and `BotClient` routing tests.

---

## Phase 6: User Story 4 - Watcher Management via `/watch` and Interactive Ephemeral List Controls (Priority: P2)

**Goal**: Implement `/watch` creation, ascending-ID Ephemeral Arabic watcher list rendering (1 interactive row per watcher up to 5 rows with paired `Pause`/`Resume` and `Delete` buttons, plus bounded plain-text summary & total count `<= 2000` chars when >5 watchers exist), Owner-Only button interaction handling with in-place Ephemeral updates and stale-ID recovery, and wire `/watch` + button routing into `BotClient`.

**Independent Test**: Run `npx vitest run tests/unit/botCommands.test.ts tests/unit/botClient.test.ts` and verify `/watch rule:<text>` persistence, whitespace-only validation rejection, `/watch` empty & ascending-ID list rendering, 5-row cap and `<= 2000`-char overflow summary when >5 watchers exist, owner `Pause`/`Resume` & `Delete` in-place Ephemeral updates, stale-ID graceful refresh, unauthorized button rejection with zero DB mutations, and `BotClient` button/slash routing.

### Tests for User Story 4 ⚠️

> **NOTE: Write these tests FIRST, ensure they FAIL before implementation**

- [ ] T013 [US4] [WORKER] Add US4 unit tests for `/watch` and interactive button controls to `tests/unit/botCommands.test.ts` covering: `buildWatchButtonCustomId()` & `parseWatchButtonCustomId()` valid/invalid/zero/negative/malformed IDs; `handleWatchCommand()` creating an active watcher on non-empty `rule`, rejecting whitespace-only `rule`, handling shutdown cleanly, and rendering empty vs. ascending-ID Ephemeral Arabic watcher list on omitted `rule`; `renderWatchListView()` placing 1 watcher per row (`Pause`/`Resume` + `Delete` buttons) capped at `MAX_WATCH_INTERACTIVE_ROWS` (`5`) and appending a bounded plain-text summary & total count strictly `<= 2000` chars when >5 watchers exist; and `handleWatchButtonInteraction()` enforcing Owner-Only Ephemeral rejection with zero DB changes, toggling active/paused state and deleting watchers with in-place `updateEphemeral()`, recovering gracefully on stale/deleted watcher IDs, rejecting invalid customIds, and handling shutdown cleanly per `specs/004-bot-user-app-and-watchers/contracts/bot-commands-and-client.md` Section 2.2 and `specs/004-bot-user-app-and-watchers/quickstart.md` Scenario C (depends on T008)

### Implementation for User Story 4

- [ ] T014 [US4] [WORKER] Implement `buildWatchButtonCustomId()`, `parseWatchButtonCustomId()`, `renderWatchListView()`, `handleWatchCommand()`, and `handleWatchButtonInteraction()` in `src/bot/commands/watchCommand.ts` per `specs/004-bot-user-app-and-watchers/contracts/bot-commands-and-client.md` Section 2.2 and `specs/004-bot-user-app-and-watchers/data-model.md` (`WATCH_BUTTON_CUSTOM_ID_PREFIX`, `MAX_WATCH_INTERACTIVE_ROWS`, `MAX_WATCH_RULE_PREVIEW_CHARS`, `WatchButtonAction`, `ParsedWatchButtonCustomId.action`, `ParsedWatchButtonCustomId.watcherId`, `BotInteractiveButton.customId`, `BotInteractiveButton.label`, `BotInteractiveButton.style`, `BotActionRow.buttons`, `BotEphemeralReplyPayload.content`, `BotEphemeralReplyPayload.components`) (depends on T013)
- [ ] T015 [US4] [ORCHESTRATOR] Wire `/watch` slash command and `glia:watch:*` button interaction routing (converting `BotActionRow` to `discord.js` v14 `ActionRowBuilder`/`ButtonBuilder` inside `createDefaultBotTransportClient()`) in `src/bot/botClient.ts` and add `/watch` slash & button routing tests in `tests/unit/botClient.test.ts` (depends on T012, T014)

**Checkpoint**: User Story 4 is independently functional and all 5 slash commands plus `/watch` interactive buttons are wired end-to-end in `BotClient`.

---

## Phase 7: User Story 5 - Passive `/watch` Event Monitoring and Plain-Text Arabic Alert Delivery (Priority: P2)

**Goal**: Deliver the passive `WatcherListener` and deterministic Arabic/English text matcher monitoring `messageCreate` and `channelCreate` strictly inside `TARGET_GUILD_ID`, ignoring foreign guilds/DMs/self-authored messages/paused rules, consolidating multi-watcher matches on a single event into ONE plain-text Arabic alert with clickable Discord links delivered via `OwnerDmSender`, and emitting secret-redacted diagnostics on delivery errors without crashing or sending automated health DMs.

**Independent Test**: Run `npx vitest run tests/unit/watcherListener.test.ts` and verify `normalizeWatchText()`, `extractSignificantTokens()`, `evaluateWatcherRule()`, `matchWatchers()`, `formatWatcherAlert()`, `SingleGuildGuard` rejection of foreign guilds & DMs before querying watchers, self-author skip, paused-watcher skip, attachment-only non-vision behavior, multi-watcher alert consolidation into 1 plain-text Owner DM (zero embeds/buttons), clickable message/channel URLs, idempotent `attach()`/`detach()`, and secret-redacted `WatcherDiagnosticEvent` on `OwnerDmSender` errors.

### Tests for User Story 5 ⚠️

> **NOTE: Write these tests FIRST, ensure they FAIL before implementation**

- [ ] T016 [P] [US5] [ORCHESTRATOR] Write US5 unit tests in `tests/unit/watcherListener.test.ts` covering: `normalizeWatchText()` (NFKC, lowercase, Arabic tashkeel/tatweel removal, alef/ya/ta-marbuta normalization, punctuation stripping), `extractSignificantTokens()` (Arabic & English stopword filtering + fallback when all tokens are stopwords), `evaluateWatcherRule()` (full normalized phrase substring OR all significant tokens across text-only metadata for `message_create` and `channel_create`, plus zero attachment/image vision on empty-text messages), `matchWatchers()` (skipping paused watchers and preserving ascending ID order), `formatWatcherAlert()` (single vs. multi-watcher consolidated plain-text Arabic header, watcher ID/rule bullets, bounded snippet `<= MAX_WATCH_ALERT_SNIPPET_CHARS`, clickable `https://discord.com/channels/1424000843795136645/...` URL, zero embeds/buttons), `WatcherListener` `SingleGuildGuard` rejection of foreign guilds & DMs (`ignored_foreign_guild`) without querying `WatcherRepository`, self-author skip (`ignored_self_author`), detached/shutdown no-op (`ignored_shutting_down`), single consolidated `OwnerDmSender.send()` delivery on multi-watcher matches (`alert_sent`), `OwnerDmSender` failure producing redacted `WatcherDiagnosticEvent` (`alert_delivery_failed`) and `alert_failed` outcome without crashing or sending automated health/disconnect DMs, and `createSelfbotWatcherEventSource()` subscription/unsubscribe lifecycle per `specs/004-bot-user-app-and-watchers/contracts/watcher-listener.md` and `specs/004-bot-user-app-and-watchers/quickstart.md` Scenario E (depends on T002)

### Implementation for User Story 5

- [ ] T017 [US5] [ORCHESTRATOR] Implement `normalizeWatchText()`, `extractSignificantTokens()`, `evaluateWatcherRule()`, `matchWatchers()`, `formatWatcherAlert()` (using `buildMessageLink()` / `buildChannelLink()` from `../core/messageFormatter.js`), `createSelfbotWatcherEventSource(selfbotClient)` (resolving `selfbotClient.getRawClient()` lazily at `onGuildMessageCreate`/`onGuildChannelCreate` subscription time and returning exact `client.off(...)` unsubscribers), and `WatcherListener` (`attach()`, `detach()`, `isAttached()`, `handleEvent()`) in `src/account/watcherListener.ts` per `specs/004-bot-user-app-and-watchers/contracts/watcher-listener.md` and `specs/004-bot-user-app-and-watchers/data-model.md` (`MAX_WATCH_ALERT_SNIPPET_CHARS`, `WatcherMessageTriggerEvent.kind`, `WatcherMessageTriggerEvent.guildId`, `WatcherMessageTriggerEvent.channelId`, `WatcherMessageTriggerEvent.channelName`, `WatcherMessageTriggerEvent.parentName`, `WatcherMessageTriggerEvent.messageId`, `WatcherMessageTriggerEvent.authorId`, `WatcherMessageTriggerEvent.authorUsername`, `WatcherMessageTriggerEvent.authorDisplayName`, `WatcherMessageTriggerEvent.content`, `WatcherChannelTriggerEvent.kind`, `WatcherChannelTriggerEvent.guildId`, `WatcherChannelTriggerEvent.channelId`, `WatcherChannelTriggerEvent.channelName`, `WatcherChannelTriggerEvent.channelType`, `WatcherChannelTriggerEvent.parentName`, `WatcherTriggerEvent`, `WatcherEvaluationOutcome`, `WatcherDiagnosticEvent`) (depends on T016)

**Checkpoint**: User Story 5 is independently functional and passes `tests/unit/watcherListener.test.ts`.

---

## Phase 8: User Story 6 - Unified Application Runtime Startup and Graceful Shutdown (Priority: P2)

**Goal**: Wire all Phase 1–4 subsystems into a single lifecycle-managed runtime in `src/index.ts` (`createGliaRuntime()`, `startGlia()`, `isDirectExecution()`, `GLIA_VERSION = '0.5.0'`, Phase 4 barrel re-exports) executing deterministic 6-step startup with fail-fast secret-redacted rollback, dual idle DM parity across `user_dm` and `bot_dm`, fallback plain-text Arabic Owner DM on unnotified completed/failed/timed-out tasks, and idempotent reverse-order `SIGINT`/`SIGTERM` & programmatic shutdown.

**Independent Test**: Run `npx vitest run tests/unit/botClient.test.ts tests/unit/smoke.test.ts` and verify deterministic 6-step startup ordering (including stale-task reconciliation), `skipCommandRegistration` toggle, fail-fast reverse-order rollback with secret-redacted errors on Selfbot/registration/Bot failure, dual idle User Account DM parity (`"الغ"`/`"cancel"` and enqueue with plain-text Arabic ack), fallback Owner DM strictly on unnotified `completed`/`failed`/`timedOut` runs (zero duplicates when `ownerNotified === true`, zero fallback on cancelled runs), idempotent reverse-order shutdown across repeated `shutdown()` calls and `SIGINT`/`SIGTERM`, and safe non-auto-starting module imports (`isDirectExecution()`).

### Tests for User Story 6 ⚠️

> **NOTE: Write these tests FIRST, ensure they FAIL before implementation**

- [ ] T018 [US6] [ORCHESTRATOR] Add US6 unified runtime lifecycle tests to `tests/unit/botClient.test.ts` (and update `tests/unit/smoke.test.ts` for `GLIA_VERSION = '0.5.0'`) covering: deterministic 6-step startup sequence (config -> SQLite & stale-task reconciliation -> core/MCP/runner/queue -> Selfbot ready + `WatcherListener.attach()` -> `registerGlobalCommands()` unless `skipCommandRegistration: true` -> Bot ready), `GliaRuntimeLifecycleError` on restarting a `stopped`/`shutting_down` runtime, startup failure rollback tearing down already-started subsystems in reverse order with `BOT_TOKEN`/`USER_TOKEN` redacted and `RuntimeDiagnosticEvent('startup_rollback')`, dual idle User Account DM parity (`onCancelTask` & `onEnqueueTask` sending plain-text Arabic confirmations via `SelfbotClient.sendOwnerDm()` and rejecting cleanly during shutdown), runtime task executor delivering ONE fallback plain-text Arabic Owner DM strictly when `!outcome.ownerNotified && outcome.status !== 'cancelled' && !signal.aborted` (covering `completed`, `failed`, and `timedOut`, and verifying zero duplicate DM when `ownerNotified === true` and zero fallback DM on owner-cancelled or shutdown-cancelled tasks), end-to-end `/agent` + `/watch` flow through the wired runtime, idempotent reverse-order teardown on concurrent/repeated `shutdown()` calls and `SIGINT`/`SIGTERM` via injectable `signalTarget`, and `isDirectExecution()` returning `false` under Vitest import per `specs/004-bot-user-app-and-watchers/contracts/runtime-lifecycle.md` and `specs/004-bot-user-app-and-watchers/quickstart.md` Scenario F (depends on T004, T015, T017)

### Implementation for User Story 6

- [ ] T019 [US6] [ORCHESTRATOR] Implement `GLIA_VERSION = '0.5.0'`, Phase 4 barrel re-exports (`types/phase4.js`, `bot/registerCommands.js`, `bot/commands/{agentCommand,watchCommand,statusCommand,cancelCommand,memoryCommand}.js`, `bot/botClient.js`, `account/watcherListener.js`), `createGliaRuntime()`, `startGlia()`, `isDirectExecution()`, and guarded CLI auto-start (`if (isDirectExecution())`) in `src/index.ts`—wiring all Phase 1–4 subsystems with deterministic 6-step startup (closing SQLite if Step 3 construction throws), fail-fast reverse-order rollback (including detaching signal handlers on startup failure), dual idle User Account DM parity (including `QueueShutdownError` handling), fallback plain-text Arabic Owner DM logic (covering both returned outcomes and unexpected thrown `copilotRunner.run()` errors), idempotent reverse-order `SIGINT`/`SIGTERM` & `shutdown()` teardown, and full `BOT_TOKEN`/`USER_TOKEN` redaction—per `specs/004-bot-user-app-and-watchers/contracts/runtime-lifecycle.md` and `specs/004-bot-user-app-and-watchers/data-model.md` (`GliaRuntimeState`, `GliaRuntimeLifecycleError`, `RuntimeDiagnosticEvent`) (depends on T018)

**Checkpoint**: All 6 user stories (US1–US6) are complete and independently verified end-to-end.

---

## Phase 9: Polish & Cross-Cutting Concerns

**Purpose**: Constitutional Permanent Out-of-Scope & secret hygiene audit across all Phase 4 code and verification of all 4 mandatory automated exit gates.

- [ ] T020 [ORCHESTRATOR] Audit all Phase 4 source files (`src/types/phase4.ts`, `src/bot/registerCommands.ts`, `src/bot/commands/agentCommand.ts`, `src/bot/commands/watchCommand.ts`, `src/bot/commands/statusCommand.ts`, `src/bot/commands/cancelCommand.ts`, `src/bot/commands/memoryCommand.ts`, `src/bot/botClient.ts`, `src/account/watcherListener.ts`, `src/index.ts`) against FR-017, FR-018, SC-001–SC-007, and `specs/004-bot-user-app-and-watchers/data-model.md` Section 4 confirming zero of the 13 constitutional Permanent Out-of-Scope capabilities exist (specifically #6, #7, #8, #10, #11, #12, #13), 100% Ephemeral-only Bot slash/button replies, 100% Owner-Only enforcement, zero `GuildInstall` registrations, and zero `BOT_TOKEN`/`USER_TOKEN` leakage paths (depends on T019)
- [ ] T021 [ORCHESTRATOR] Execute all four mandatory automated exit gates (`npm run lint`, `npm run typecheck`, `npm test`, `npm run build` in `package.json`) and confirm all three targeted Phase 4 unit test suites (`tests/unit/botCommands.test.ts`, `tests/unit/botClient.test.ts`, `tests/unit/watcherListener.test.ts`) and every validation scenario in `specs/004-bot-user-app-and-watchers/quickstart.md` pass with zero errors (depends on T020)

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — start immediately (`T001`).
- **Foundational (Phase 2)**: Depends on Setup (`T001`) — `T002` (`src/types/phase4.ts`) BLOCKS all user stories.
- **User Stories (Phases 3–8)**:
  - **US1 (Phase 3, P1 🎯 MVP)** (`T003`–`T005`): Starts immediately after `T002`. `T004` (`registerCommands.ts`) and `T005` (`agentCommand.ts`) run in parallel after `T003`.
  - **US2 (Phase 4, P1)** (`T006`–`T007`): Depends on `T002` and `T005` (`agentCommand.ts` wired into `BotClient`).
  - **US3 (Phase 5, P2)** (`T008`–`T012`): `[WORKER]` tests (`T008`) start right after `T003`; `T009` (`statusCommand.ts`), `T010` (`cancelCommand.ts`), and `T011` (`memoryCommand.ts`) run in parallel after `T008`; `[ORCHESTRATOR]` wires them into `BotClient` (`T012`) once `T007` and `T009`–`T011` finish.
  - **US4 (Phase 6, P2)** (`T013`–`T015`): `[WORKER]` tests (`T013`) and `watchCommand.ts` (`T014`) follow `T008`; `[ORCHESTRATOR]` wires `/watch` + `glia:watch:*` buttons into `BotClient` (`T015`) once `T012` and `T014` finish.
  - **US5 (Phase 7, P2)** (`T016`–`T017`): Completely independent after Foundational (`T002`) — `[ORCHESTRATOR]` can execute US5 in parallel with `[WORKER]`'s US1/US3/US4 work!
  - **US6 (Phase 8, P2)** (`T018`–`T019`): Depends on `T004` (`registerCommands.ts`), `T015` (complete `BotClient`), and `T017` (`WatcherListener`).
- **Polish & Exit Gates (Phase 9)**: Depends on all User Stories (`T003`–`T019`) being complete (`T020` → `T021`).

### Dependency Graph

```mermaid
flowchart TD
    T001["Phase 1: Setup [ORCHESTRATOR] (T001)"] --> T002["Phase 2: src/types/phase4.ts [WORKER] (T002)"]

    T002 --> T003["US1: botCommands.test.ts US1 [WORKER] (T003)"]
    T003 --> T004["US1: registerCommands.ts [WORKER] (T004)"]
    T003 --> T005["US1: agentCommand.ts [WORKER] (T005)"]

    T005 --> T006["US2: botClient.test.ts US2 [ORCHESTRATOR] (T006)"]
    T006 --> T007["US2: botClient.ts core + DM [ORCHESTRATOR] (T007)"]

    T003 --> T008["US3: botCommands.test.ts US3 [WORKER] (T008)"]
    T008 --> T009["US3: statusCommand.ts [WORKER] (T009)"]
    T008 --> T010["US3: cancelCommand.ts [WORKER] (T010)"]
    T008 --> T011["US3: memoryCommand.ts [WORKER] (T011)"]

    T007 --> T012["US3: wire status/cancel/memory [ORCHESTRATOR] (T012)"]
    T009 --> T012
    T010 --> T012
    T011 --> T012

    T008 --> T013["US4: botCommands.test.ts US4 [WORKER] (T013)"]
    T013 --> T014["US4: watchCommand.ts [WORKER] (T014)"]
    T012 --> T015["US4: wire watch + buttons [ORCHESTRATOR] (T015)"]
    T014 --> T015

    T002 --> T016["US5: watcherListener.test.ts [ORCHESTRATOR] (T016)"]
    T016 --> T017["US5: watcherListener.ts [ORCHESTRATOR] (T017)"]

    T004 --> T018["US6: runtime tests + smoke [ORCHESTRATOR] (T018)"]
    T015 --> T018
    T017 --> T018
    T018 --> T019["US6: src/index.ts runtime [ORCHESTRATOR] (T019)"]

    T019 --> T020["Phase 9: FR-017/018 Audit [ORCHESTRATOR] (T020)"]
    T020 --> T021["Phase 9: 4 Exit Gates [ORCHESTRATOR] (T021)"]
```

### Parallel Opportunities

- **Wave 1 (Post-Foundational Dual-Agent Stream, right after `T002`)**:
  - **`[WORKER]` Track**: `T003` → parallel `T004` (`registerCommands.ts`) & `T005` (`agentCommand.ts`), then `T008` → parallel `T009` (`statusCommand.ts`), `T010` (`cancelCommand.ts`), & `T011` (`memoryCommand.ts`), then `T013` → `T014` (`watchCommand.ts`).
  - **`[ORCHESTRATOR]` Concurrent Track**: Starts US5 immediately in parallel with `[WORKER]`: `T016` (`tests/unit/watcherListener.test.ts`) → `T017` (`src/account/watcherListener.ts`).
- **Wave 2 (`BotClient` & Command Integration)**:
  - As soon as `T005` finishes, `[ORCHESTRATOR]` builds `T006` → `T007` (`src/bot/botClient.ts`), then wires US3 (`T012`) and US4 (`T015`) as `[WORKER]`'s command handlers complete.
- **Wave 3 (Unified Runtime & Exit Gates)**:
  - Once `T004`, `T015`, and `T017` complete, `[ORCHESTRATOR]` executes `T018` → `T019` (`src/index.ts`) → `T020` (audit) → `T021` (4 exit gates).

---

## Parallel Execution Examples

### Wave 1: Simultaneous `[WORKER]` US1/US3 and `[ORCHESTRATOR]` US5

```text
[WORKER] Track (after T002):
  - T003 [P] [US1] [WORKER] tests/unit/botCommands.test.ts (US1)
    -> in parallel:
    - T004 [P] [US1] [WORKER] src/bot/registerCommands.ts
    - T005 [P] [US1] [WORKER] src/bot/commands/agentCommand.ts
  - T008 [US3] [WORKER] tests/unit/botCommands.test.ts (US3)
    -> in parallel:
    - T009 [P] [US3] [WORKER] src/bot/commands/statusCommand.ts
    - T010 [P] [US3] [WORKER] src/bot/commands/cancelCommand.ts
    - T011 [P] [US3] [WORKER] src/bot/commands/memoryCommand.ts

[ORCHESTRATOR] Concurrent Track (after T002):
  - T016 [P] [US5] [ORCHESTRATOR] tests/unit/watcherListener.test.ts
  - T017 [US5] [ORCHESTRATOR] src/account/watcherListener.ts
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 1: Setup (`T001`).
2. Complete Phase 2: Foundational (`T002` — `src/types/phase4.ts`).
3. Complete Phase 3: User Story 1 (`T003`–`T005` — User-Install global registration + context-aware `/agent`).
4. **STOP and VALIDATE**: Run `npx vitest run tests/unit/botCommands.test.ts` to verify global User-Install command schemas, Owner-Only Guard, Ephemeral-only responses, and Single-Guild `sourceChannelId` capture independently.

### Incremental Delivery (Priority Order)

1. **Foundation** (Phases 1–2): Directory scaffolding and `src/types/phase4.ts`.
2. **P1 Bot Command Entry & Dual DM Routing** (Phases 3–4): US1 (`registerCommands.ts`, `agentCommand.ts`) and US2 (`BotClient` + Bot DM dual routing).
3. **P2 Full Command Surface & Passive Monitoring** (Phases 5–7): US3 (`/status`, `/cancel`, `/memory`), US4 (`/watch` + interactive Ephemeral buttons), and US5 (`WatcherListener` + deterministic matcher + consolidated plain-text Arabic alerts).
4. **P2 Unified Runtime & Release Readiness** (Phases 8–9): US6 (`src/index.ts` unified bootstrap, fallback Owner DM, dual idle DM parity, idempotent shutdown), constitutional FR-017/FR-018 audit, and all 4 mandatory automated exit gates (`lint`, `typecheck`, `test`, `build`).

---

## Routing Summary

| Routing Tag | Agent | Scope | Task IDs | Count |
| --- | --- | --- | --- | --- |
| `[WORKER]` | GitHub Copilot | `src/types/phase4.ts`, `src/bot/registerCommands.ts`, `src/bot/commands/{agentCommand,watchCommand,statusCommand,cancelCommand,memoryCommand}.ts`, `tests/unit/botCommands.test.ts` | T002–T005, T008–T011, T013–T014 | 10 |
| `[ORCHESTRATOR]` | Neon Medium | Setup scaffolding, `src/bot/botClient.ts`, `src/account/watcherListener.ts`, `src/index.ts`, `tests/unit/botClient.test.ts`, `tests/unit/watcherListener.test.ts`, `tests/unit/smoke.test.ts`, FR-017/FR-018 audit & exit gates | T001, T006–T007, T012, T015–T021 | 11 |
| **Total** | — | **All Phase 4 Tasks** | **T001–T021** | **21** |
