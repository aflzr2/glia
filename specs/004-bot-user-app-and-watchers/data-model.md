# Phase 1 Data Model: Official User-Install Bot Interface, Passive Watchers, and Full Runtime Lifecycle

**Feature Branch**: `004-bot-user-app-and-watchers`  
**Date**: 2026-12-31  
**Spec**: [spec.md](./spec.md)

## 1. Persistence Reuse (Zero Schema Changes)

Phase 4 introduces **zero new SQLite tables or schema migrations**. It reuses Phase 1's validated SQLite schema (`schemaVersion = 1`) through existing repositories:
- `MemoryRepository` (`memories` table): `/memory list` (`list()`) and `/memory forget` (`deleteById(id)`).
- `TaskRepository` (`tasks` table): runtime startup stale-task reconciliation (`reconcileStaleTasks()`), `/agent` & DM enqueueing via `TaskQueue`, and `/cancel` via `TaskQueue.cancelActive()`.
- `WatcherRepository` (`watchers` table): `/watch rule:<text>` (`create()`), `/watch` list (`listAll()` ordered by `id ASC`), interactive `Pause`/`Resume` (`toggleActive(id)`), `Delete` (`deleteById(id)`), and passive `WatcherListener` evaluation (`listActive()`).

---

## 2. Core Entities & Domain Models (`src/types/phase4.ts`)

### 2.1 Operational Constants

| Constant | Value | Purpose |
| --- | --- | --- |
| `GLIA_SLASH_COMMAND_NAMES` | `['agent', 'watch', 'status', 'cancel', 'memory']` | Canonical list of all 5 global User-Install slash commands |
| `WATCH_BUTTON_CUSTOM_ID_PREFIX` | `'glia:watch'` | Prefix for Ephemeral `/watch` management button custom IDs |
| `MAX_WATCH_INTERACTIVE_ROWS` | `5` | Discord hard cap of 5 ActionRows per message (1 watcher per row) |
| `MAX_STATUS_PROMPT_PREVIEW_CHARS` | `120` | Concise active task prompt preview cap in `/status` |
| `MAX_WATCH_RULE_PREVIEW_CHARS` | `160` | Bounded per-watcher rule display length inside `/watch` list |
| `MAX_MEMORY_CONTENT_PREVIEW_CHARS` | `120` | Bounded per-memory content preview inside `/memory list` |
| `MAX_WATCH_ALERT_SNIPPET_CHARS` | `400` | Bounded message content snippet inside plain-text `/watch` Owner DM alerts |

### 2.2 Slash Command & Interactive UI Models

#### `GliaSlashCommandName`
- Union: `'agent' | 'watch' | 'status' | 'cancel' | 'memory'`

#### `WatchButtonAction`
- Union: `'toggle' | 'delete'`

#### `ParsedWatchButtonCustomId`
| Field | Type | Validation |
| --- | --- | --- |
| `action` | `WatchButtonAction` | `'toggle'` or `'delete'` |
| `watcherId` | `number` | Positive safe integer (`>= 1`) matching `/^glia:watch:(toggle\|delete):([1-9]\d*)$/` |

#### `BotInteractiveButton`
| Field | Type | Validation |
| --- | --- | --- |
| `customId` | `string` | Non-empty, `<= 100` chars, strictly prefixed with `glia:watch:` |
| `label` | `string` | Non-empty Arabic label, `<= 80` chars (`إيقاف #<id>`, `تفعيل #<id>`, or `حذف #<id>`) |
| `style` | `'primary' \| 'secondary' \| 'success' \| 'danger'` | `'secondary'` (Pause), `'success'` (Resume), `'danger'` (Delete) |

#### `BotActionRow`
| Field | Type | Validation |
| --- | --- | --- |
| `buttons` | `readonly BotInteractiveButton[]` | `1..5` buttons (exactly 2 per watcher row: toggle + delete) |

#### `BotEphemeralReplyPayload`
| Field | Type | Validation |
| --- | --- | --- |
| `content` | `string` | Non-empty Arabic plain text, `<= 2000` chars (`DISCORD_MAX_MESSAGE_LENGTH`) |
| `components` | `readonly BotActionRow[]` (optional) | `0..5` rows (`<= MAX_WATCH_INTERACTIVE_ROWS`); allowed ONLY for `/watch` management list |

> **Structural Stealth Invariant**: `BotEphemeralReplyPayload` intentionally has NO `ephemeral` toggle and NO `embeds` field; every slash reply and button response is structurally forced to `MessageFlags.Ephemeral` (`64`).

### 2.3 Bot Client Lifecycle & DM Routing Models

#### `BotClientReadinessState`
- Union: `'disconnected' | 'connecting' | 'ready' | 'shutting_down'`

#### `BotClientReadinessSnapshot`
| Field | Type | Notes |
| --- | --- | --- |
| `state` | `BotClientReadinessState` | Current Bot gateway lifecycle state |
| `isReady` | `boolean` | `state === 'ready'` |
| `botUserId` | `string \| null` | Populated on `ready`, cleared on disconnect/shutdown |
| `ownerUserId` | `string` | Locked `OWNER_USER_ID` |
| `targetGuildId` | `string` | Locked `TARGET_GUILD_ID` |

#### `BotDirectMessageEvent`
| Field | Type | Validation |
| --- | --- | --- |
| `id` | `string` | Message ID |
| `channelId` | `string` | Channel ID |
| `channelType` | `string \| number` | Must be `'DM'` or `ChannelType.DM` (`1`) to qualify |
| `authorId` | `string` | Must equal `OWNER_USER_ID` |
| `authorIsBot` | `boolean` | `true` messages are silently ignored |
| `content` | `string` | Trimmed non-empty text required |
| `replyPlainText` | `(content: string) => Promise<void>` | Sends plain-text Arabic acknowledgment in Bot DM (zero embeds, zero buttons) |

#### `BotDmRoutingDecision`
Discriminated union capturing every deterministic outcome of Bot DM ingestion:
- `{ decision: 'ignored_non_dm' }`
- `{ decision: 'ignored_self' }`
- `{ decision: 'ignored_unauthorized' }`
- `{ decision: 'ignored_empty' }`
- `{ decision: 'rejected_shutting_down' }`
- `{ decision: 'routed_to_interaction'; taskId: number; interactionOutcome: 'replied' | 'cancelled' }`
- `{ decision: 'triggered_cancel'; cancelledTaskId: number | null }`
- `{ decision: 'enqueued_task'; taskId: number }`

#### `OperationalStatusSnapshot`
Read-only aggregate rendered by `/status`:
| Field | Type | Source |
| --- | --- | --- |
| `activeTask` | `TaskRecord \| null` | `TaskQueue.getSnapshot().activeTask` |
| `queuedCount` | `number` | `TaskQueue.getSnapshot().queuedCount` |
| `isQueueShuttingDown` | `boolean` | `TaskQueue.getSnapshot().isShuttingDown` |
| `pendingInteraction` | `PendingInteractionSnapshot \| null` | `InteractionBus.getPending()` |
| `userAccount` | `UserAccountReadinessSnapshot` | `SelfbotClient.getReadinessStatus()` |

### 2.4 Passive Watcher Trigger & Alert Models

#### `WatcherMessageTriggerEvent`
| Field | Type | Notes |
| --- | --- | --- |
| `kind` | `'message_create'` | Event discriminator |
| `guildId` | `string \| null` | Guarded strictly against `TARGET_GUILD_ID` |
| `channelId` | `string` | Target channel snowflake |
| `channelName` | `string \| null` | Text-only channel name |
| `parentName` | `string \| null` | Text-only category/parent name when available |
| `messageId` | `string` | Target message snowflake (for clickable link) |
| `authorId` | `string` | Compared against `selfUserId` to skip self-authored messages |
| `authorUsername` | `string \| null` | Text-only author username |
| `authorDisplayName` | `string \| null` | Text-only author display name |
| `content` | `string` | Text-only message body (never downloads attachments/images) |

#### `WatcherChannelTriggerEvent`
| Field | Type | Notes |
| --- | --- | --- |
| `kind` | `'channel_create'` | Event discriminator |
| `guildId` | `string \| null` | Guarded strictly against `TARGET_GUILD_ID` |
| `channelId` | `string` | Newly created channel snowflake |
| `channelName` | `string` | Text-only channel name |
| `channelType` | `string \| null` | Text-only channel type label |
| `parentName` | `string \| null` | Text-only category/parent name when available |

#### `WatcherTriggerEvent`
- Union: `WatcherMessageTriggerEvent | WatcherChannelTriggerEvent`

#### `WatcherEvaluationOutcome`
Discriminated union returned by `WatcherListener.handleEvent(event)`:
- `{ status: 'ignored_foreign_guild' }`
- `{ status: 'ignored_self_author' }`
- `{ status: 'ignored_shutting_down' }`
- `{ status: 'no_match'; evaluatedCount: number }`
- `{ status: 'alert_sent'; matchedWatcherIds: readonly number[]; url: string }`
- `{ status: 'alert_failed'; matchedWatcherIds: readonly number[]; url: string; errorMessage: string }`

### 2.5 Application Runtime Lifecycle Models

#### `GliaRuntimeState`
- Union: `'idle' | 'starting' | 'running' | 'shutting_down' | 'stopped'`

#### State Transitions

```text
BotClient:
  disconnected --start()--> connecting --ready--> ready
  ready        --disconnect--> disconnected
  any          --shutdown()--> shutting_down --> disconnected

GliaRuntime:
  idle         --start()--> starting --step 6 ready--> running
  starting     --step error--> shutting_down (rollback) --> stopped
  running      --shutdown()/SIGINT/SIGTERM--> shutting_down --> stopped
  stopped      --shutdown()--> stopped (idempotent no-op)
```

---

## 3. Typed Errors & Diagnostics (`src/types/phase4.ts`)

| Error / Event Type | Trigger | Secret Hygiene |
| --- | --- | --- |
| `BotLifecycleError` | Calling `start()` while `shutting_down` | No token fields |
| `BotCommandRegistrationError` | Global User-Install REST registration fails | Message & cause scrubbed with `sanitizeErrorWithSecrets(err, [botToken])` |
| `GliaRuntimeLifecycleError` | Calling `start()` on a `shutting_down` or `stopped` runtime | No token fields |
| `BotDiagnosticEvent` | `startup_failed`, `unexpected_disconnect`, `client_error`, `interaction_error`, `dm_error` | Message scrubbed of `BOT_TOKEN` & `USER_TOKEN` |
| `WatcherDiagnosticEvent` | `alert_delivery_failed`, `evaluation_error` | Message scrubbed of `BOT_TOKEN` & `USER_TOKEN`; NEVER triggers automated Owner DM |
| `RuntimeDiagnosticEvent` | `startup_rollback`, `fallback_dm_failed`, `user_dm_ack_failed`, `shutdown_step_error` | Message scrubbed of `BOT_TOKEN` & `USER_TOKEN` |

---

## 4. Constitutional Permanent Out-of-Scope Audit (FR-018)

| # | Forbidden Capability | Phase 4 Verification |
| --- | --- | --- |
| 1 | Incremental "new messages only" watermark tracking | Not implemented; no watermark state or columns |
| 2 | Scheduled prompts / cron jobs | Not implemented; zero timers/cron commands |
| 3 | Channel transcript export tools | Not implemented |
| 4 | Multi-speed pacing profiles / bypasses | Not implemented; watcher alerts & DMs pass through Phase 2 fixed 1,000–2,000 ms `PacingMiddleware` |
| 5 | Multi-server / cross-guild execution | Blocked by `SingleGuildGuard` on `/agent` `sourceChannelId` capture and `WatcherListener` |
| 6 | User Account embeds or interactive buttons | All watcher alerts & fallback/ack Owner DMs flow through `OwnerDmSender` -> `PlainTextGuard` (zero embeds, zero components) |
| 7 | Interactive approval buttons (`✅` / `❌`) | Approval replies remain strictly plain-text DMs via `InteractionBus`; Bot buttons exist ONLY on Ephemeral `/watch` list (`Pause`/`Resume`, `Delete`) |
| 8 | Public AI feedback or Bot replies outside Ephemeral / Owner DM | 100% of Bot slash/button replies structurally force `MessageFlags.Ephemeral`; Bot DMs send only concise Arabic receipts |
| 9 | Saved command macros / prompt aliases | Not implemented; exactly 5 slash commands only |
| 10 | Reply-to-act directly on `/watch` alert messages | Not implemented; owner replies to alerts are ordinary DM messages with zero alert-binding metadata |
| 11 | Automated account health / disconnect / token-expiry DM alerts | Not implemented; `/status` is pull-only on owner request; disconnect/delivery errors emit diagnostics only |
| 12 | Attachment or image vision analysis | `WatcherListener` evaluates strictly text-only fields (`content`, channel/parent name, author identity); attachments ignored |
| 13 | Complex AI-compiled zero-token pre-filter rule engine for `/watch` | Pure deterministic `normalizeWatchText` + substring / significant-token matching; zero LLM calls on watch events |
