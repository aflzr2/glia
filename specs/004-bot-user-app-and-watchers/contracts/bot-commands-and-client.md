# Contract: Official User-Install Bot Commands, Registration & Client

**Feature Branch**: `004-bot-user-app-and-watchers`  
**Modules**:
- `src/bot/registerCommands.ts`
- `src/bot/commands/agentCommand.ts`
- `src/bot/commands/watchCommand.ts`
- `src/bot/commands/statusCommand.ts`
- `src/bot/commands/cancelCommand.ts`
- `src/bot/commands/memoryCommand.ts`
- `src/bot/botClient.ts`

---

## 1. Global User-Install Command Registration (`src/bot/registerCommands.ts`)

### Public Exports
- `buildSlashCommandDefinitions(): readonly RESTPostAPIChatInputApplicationCommandsJSONBody[]`
- `registerGlobalCommands(options: RegisterGlobalCommandsOptions): Promise<RegisterGlobalCommandsResult>`

### `RegisterGlobalCommandsOptions`
```ts
export interface RegisterGlobalCommandsOptions {
  readonly botToken: string;
  readonly botClientId: string;
  readonly secretsToRedact?: readonly string[];
  readonly transport?: RegisterCommandsTransport;
}

export interface RegisterCommandsTransport {
  putGlobalCommands(
    botClientId: string,
    commands: readonly RESTPostAPIChatInputApplicationCommandsJSONBody[],
  ): Promise<readonly { readonly name: string }[]>;
}

export interface RegisterGlobalCommandsResult {
  readonly registeredCount: number;
  readonly commandNames: readonly string[];
}
```

### Command Schema Matrix (All 5 Commands)

Every command MUST serialize with:
- `integration_types: [ApplicationIntegrationType.UserInstall]` (`[1]`)
- `contexts: [InteractionContextType.Guild, InteractionContextType.BotDM, InteractionContextType.PrivateChannel]` (`[0, 1, 2]`)

| Command | Subcommands | Options |
| --- | --- | --- |
| `agent` | None | `prompt` (String, required), `need-approval` (Boolean, optional) |
| `watch` | None | `rule` (String, optional) |
| `status` | None | None |
| `cancel` | None | None |
| `memory` | `list`, `forget` | `forget`: `id` (Integer, required, `min_value: 1`) |

### Error Handling & Error Type
- Validates `botToken` (non-empty) and `botClientId` (`DISCORD_SNOWFLAKE_REGEX`).
- Any REST failure wraps the scrubbed error in `BotCommandRegistrationError` via `sanitizeErrorWithSecrets(err, [botToken, ...(secretsToRedact ?? [])])`:
```ts
export class BotCommandRegistrationError extends Error {
  override readonly cause?: Error;
  constructor(message: string, cause?: Error);
}
```

---

## 2. Slash Command & Button Handler Contracts (`src/bot/commands/*.ts`)

### Framework-Decoupled Interaction & Context Interfaces (`src/types/phase4.ts`)

```ts
export interface BotSlashCommandInteraction {
  readonly commandName: string;
  readonly userId: string;
  readonly guildId: string | null;
  readonly channelId: string | null;
  getSubcommand(required?: boolean): string | null;
  getStringOption(name: string, required?: boolean): string | null;
  getBooleanOption(name: string, required?: boolean): boolean | null;
  getIntegerOption(name: string, required?: boolean): number | null;
  replyEphemeral(payload: BotEphemeralReplyPayload): Promise<void>;
}

export interface BotButtonInteraction {
  readonly customId: string;
  readonly userId: string;
  readonly guildId: string | null;
  readonly channelId: string | null;
  replyEphemeral(payload: BotEphemeralReplyPayload): Promise<void>;
  updateEphemeral(payload: BotEphemeralReplyPayload): Promise<void>;
}

export interface BotCommandContext {
  readonly ownerUserId: string;
  readonly targetGuildId: string;
  readonly guildGuard: SingleGuildGuard;
  readonly taskQueue: TaskQueue;
  readonly interactionBus: InteractionBus;
  readonly memoryRepository: MemoryRepository;
  readonly watcherRepository: WatcherRepository;
  readonly getUserAccountReadiness: () => UserAccountReadinessSnapshot;
  readonly isShuttingDown: () => boolean;
}
```

Every handler enforces:
1. Owner-Only Guard: if `interaction.userId !== ctx.ownerUserId`, replies Ephemerally in Arabic (`'عذراً، هذا البوت مخصص للمالك فقط.'`) with zero side effects.
2. Strict Ephemeral-Only output: uses `interaction.replyEphemeral(...)` / `interaction.updateEphemeral(...)` exclusively.

### 2.1 `agentCommand.ts`
- Export: `handleAgentCommand(interaction: BotSlashCommandInteraction, ctx: BotCommandContext): Promise<void>`
- Behavior:
  1. Owner check -> Ephemeral Arabic rejection if unauthorized.
  2. Shutdown check -> Ephemeral Arabic shutting-down notice if `ctx.isShuttingDown()`.
  3. Read `prompt = interaction.getStringOption('prompt', true)?.trim() ?? ''`. If empty -> Ephemeral Arabic validation error.
  4. Read `needApproval = interaction.getBooleanOption('need-approval') ?? false`.
  5. **Context-Aware Single-Guild Capture**:
     - If `ctx.guildGuard.isTargetGuild(interaction.guildId)` AND `interaction.channelId` matches `DISCORD_SNOWFLAKE_REGEX`, set `sourceChannelId = interaction.channelId`.
     - Otherwise (foreign guild, Bot DM, PrivateChannel, or missing/invalid channelId), set `sourceChannelId = null`.
  6. Enqueue via `ctx.taskQueue.enqueue({ prompt, needApproval, sourceChannelId })` (catches `QueueShutdownError` cleanly -> Ephemeral Arabic shutting-down notice).
  7. Reply Ephemerally in Arabic containing `#${task.id}`, approval mode indicator when `needApproval` is true, and note that results will arrive in Owner DM.

### 2.2 `watchCommand.ts`
- Exports:
  - `buildWatchButtonCustomId(action: WatchButtonAction, watcherId: number): string`
  - `parseWatchButtonCustomId(customId: string): ParsedWatchButtonCustomId | null`
  - `renderWatchListView(watchers: readonly WatcherRecord[], notice?: string): BotEphemeralReplyPayload`
  - `handleWatchCommand(interaction: BotSlashCommandInteraction, ctx: BotCommandContext): Promise<void>`
  - `handleWatchButtonInteraction(interaction: BotButtonInteraction, ctx: BotCommandContext): Promise<void>`
- Behavior (`handleWatchCommand`):
  1. Owner check -> Ephemeral Arabic rejection if unauthorized.
  2. Shutdown check -> Ephemeral Arabic shutting-down notice if `ctx.isShuttingDown()` (prevents DB access during teardown).
  3. Read optional `rule = interaction.getStringOption('rule')`.
  4. If `rule !== null`:
     - Trim `rule`; if empty -> Ephemeral Arabic validation error, zero DB write.
     - Persist via `ctx.watcherRepository.create(trimmed)` and reply Ephemerally in Arabic with `#${watcher.id}` and rule text.
  5. If `rule === null`:
     - Read `ctx.watcherRepository.listAll()` (ascending numeric ID).
     - Reply Ephemerally with `renderWatchListView(watchers)`.
- Behavior (`renderWatchListView`):
  - If empty: Arabic message `'لا توجد قواعد مراقبة محفوظة حالياً.'` (prepended with `notice` if present), `components: []`.
  - If non-empty:
    - Interactive controls for `watchers.slice(0, 5)`: 1 row per watcher with 2 buttons (`Pause`/`Resume` + `Delete`).
    - Text body lists first 5 watchers (`#<id> [نشط|متوقف] <truncatedRule>`).
    - If `watchers.length > 5`: appends bounded plain-text Arabic summary of remaining watchers (IDs/states/snippets) and total count (`الإجمالي: ${watchers.length}`), strictly guaranteeing `content.length <= 2000`.
- Behavior (`handleWatchButtonInteraction`):
  1. Owner check -> Ephemeral Arabic rejection via `replyEphemeral`, zero DB mutation.
  2. Shutdown check -> Ephemeral Arabic notice via `replyEphemeral`.
  3. Parse `interaction.customId` via `parseWatchButtonCustomId`. If `null` -> Ephemeral Arabic invalid-action reply.
  4. Execute `toggleActive(watcherId)` or `deleteById(watcherId)`:
     - Stale/missing ID -> graceful Arabic notice (`المراقب #<id> غير موجود...`) + refreshed list.
     - Success -> Arabic confirmation notice + refreshed list.
  5. Update Ephemeral message in place via `interaction.updateEphemeral(renderWatchListView(updatedWatchers, notice))`.

### 2.3 `statusCommand.ts`
- Exports:
  - `buildOperationalStatusSnapshot(ctx: BotCommandContext): OperationalStatusSnapshot`
  - `formatStatusReply(snapshot: OperationalStatusSnapshot): string`
  - `handleStatusCommand(interaction: BotSlashCommandInteraction, ctx: BotCommandContext): Promise<void>`
- Behavior:
  - Owner check -> Ephemeral Arabic rejection if unauthorized.
  - Builds snapshot from `taskQueue.getSnapshot()`, `interactionBus.getPending()`, and `getUserAccountReadiness()`.
  - Renders concise Arabic operational summary (`<= 2000` chars) displaying:
    - Active task (`#<id>`, status in Arabic, bounded prompt preview) or idle indicator.
    - Queued task count.
    - Pending owner interaction (`ask_owner` / `need-approval` + `#<taskId>`) or none.
    - User Account readiness (`ready`, `connecting`, `disconnected`, `shutting_down` localized in Arabic).
  - Replies strictly Ephemerally.

### 2.4 `cancelCommand.ts`
- Export: `handleCancelCommand(interaction: BotSlashCommandInteraction, ctx: BotCommandContext): Promise<void>`
- Behavior:
  - Owner check -> Ephemeral Arabic rejection if unauthorized.
  - Calls `await ctx.taskQueue.cancelActive('تم إلغاء المهمة بواسطة المالك عبر /cancel.')` (cancels ONLY the active/waiting task; queued tasks remain intact).
  - Replies Ephemerally in Arabic with cancelled task `#${result.task.id}`, or states no active task is running.

### 2.5 `memoryCommand.ts`
- Exports:
  - `formatMemoryListReply(memories: readonly MemoryRecord[]): string`
  - `handleMemoryCommand(interaction: BotSlashCommandInteraction, ctx: BotCommandContext): Promise<void>`
- Behavior:
  - Owner check -> Ephemeral Arabic rejection if unauthorized.
  - Shutdown check -> Ephemeral Arabic shutting-down notice if `ctx.isShuttingDown()` (prevents DB access during teardown).
  - Reads `subcommand = interaction.getSubcommand()`:
    - `'list'`: calls `ctx.memoryRepository.list()`, formats bounded Arabic list (`<= 2000` chars, showing `#<id>`, `key`, `category`, content preview, and total count when truncated), replies Ephemerally.
    - `'forget'`: reads `id = interaction.getIntegerOption('id', true)`. Validates `Number.isSafeInteger(id) && id > 0`; if invalid -> Ephemeral Arabic validation error. Calls `ctx.memoryRepository.deleteById(id)`. Replies Ephemerally confirming deletion or stating ID not found.
    - Unknown subcommand -> Ephemeral Arabic error reply.

---

## 3. Official Bot Client & DM Listener (`src/bot/botClient.ts`)

### Public Exports
- `BotClient`
- `createDefaultBotTransportClient()` (internal/exported factory for `discord.js` v14 `Client` with `GatewayIntentBits.DirectMessages` + `Partials.Channel`)

### `BotTransportClient`, `BotLifecycleError` & `BotDiagnosticEvent` (`src/types/phase4.ts`)
```ts
export interface BotTransportClient {
  readonly userId: string | null;
  login(token: string): Promise<void>;
  destroy(): Promise<void> | void;
  onReady(listener: () => void): () => void;
  onSlashCommand(
    listener: (interaction: BotSlashCommandInteraction) => void,
  ): () => void;
  onButtonInteraction(
    listener: (interaction: BotButtonInteraction) => void,
  ): () => void;
  onDirectMessage(
    listener: (event: BotDirectMessageEvent) => void,
  ): () => void;
  onDisconnect(listener: (reason: string) => void): () => void;
  onError(listener: (error: unknown) => void): () => void;
}

export class BotLifecycleError extends Error {
  readonly currentState: BotClientReadinessState;
  readonly action: 'start' | 'shutdown';
  constructor(currentState: BotClientReadinessState, action: 'start' | 'shutdown');
}

export interface BotDiagnosticEvent {
  readonly level: 'warn' | 'error';
  readonly event:
    | 'startup_failed'
    | 'unexpected_disconnect'
    | 'client_error'
    | 'interaction_error'
    | 'dm_error';
  readonly message: string;
}
```

### `BotClientOptions`
```ts
export interface BotClientOptions {
  readonly botToken: string;
  readonly ownerUserId: string;
  readonly targetGuildId: string;
  readonly guildGuard: SingleGuildGuard;
  readonly taskQueue: TaskQueue;
  readonly interactionBus: InteractionBus;
  readonly memoryRepository: MemoryRepository;
  readonly watcherRepository: WatcherRepository;
  readonly getUserAccountReadiness: () => UserAccountReadinessSnapshot;
  readonly isRuntimeShuttingDown?: () => boolean;
  readonly secretsToRedact?: readonly string[];
  readonly onDiagnostic?: (event: BotDiagnosticEvent) => void;
  readonly clientFactory?: () => BotTransportClient;
}
```

### `BotClient` Public Methods
- `getReadinessStatus(): BotClientReadinessSnapshot`
- `start(): Promise<void>` — idempotent; connects gateway transport, attaches `interactionCreate` (slash + button) & `messageCreate` (Bot DM) listeners, resolves on `ready`, cleans up & throws redacted error on failure.
- `shutdown(): Promise<void>` — idempotent; transitions to `'shutting_down'`, detaches listeners, destroys transport client, transitions to `'disconnected'`.
- `handleSlashCommand(interaction: BotSlashCommandInteraction): Promise<void>` — Owner-Only guard -> routes `agent`/`watch`/`status`/`cancel`/`memory` -> unknown command Ephemeral Arabic fallback -> catches & redacts unexpected errors with Ephemeral Arabic fallback.
- `handleButtonInteraction(interaction: BotButtonInteraction): Promise<void>` — Owner-Only guard -> routes `glia:watch:*` to `handleWatchButtonInteraction` -> unknown customId Ephemeral Arabic fallback.
- `handleIncomingDirectMessage(event: BotDirectMessageEvent): Promise<BotDmRoutingDecision>`:
  1. Non-DM -> `ignored_non_dm` (no reply).
  2. Self / bot author -> `ignored_self` (no reply).
  3. `authorId !== ownerUserId` -> `ignored_unauthorized` (silently ignored, no reply).
  4. Whitespace-only -> `ignored_empty` (no reply).
  5. Shutting down -> plain-text Arabic shutdown notice in Bot DM -> `rejected_shutting_down`.
  6. `interactionBus.handleOwnerMessage({ senderId, text, source: 'bot_dm' })`:
     - If `handled` -> concise plain-text Arabic receipt/cancellation ack in Bot DM (zero new task enqueued) -> `routed_to_interaction`.
  7. Idle `'الغ'` or `'cancel'` (case-insensitive) -> `taskQueue.cancelActive(...)` -> concise plain-text Arabic confirmation in Bot DM -> `triggered_cancel`.
  8. Idle other text -> `taskQueue.enqueue({ prompt: trimmed, needApproval: false, sourceChannelId: null })` (catching `QueueShutdownError` -> concise plain-text Arabic shutting-down notice and returning `rejected_shutting_down`) -> concise plain-text Arabic ack with `#<taskId>` in Bot DM -> `enqueued_task`.
- `toJSON()` / `[Symbol.for('nodejs.util.inspect.custom')]()` — returns `BotClientReadinessSnapshot` (zero token exposure).

### Outbound Bot DM Restriction (FR-010)
- `BotClient` sends ONLY concise plain-text Arabic receipt/routing acknowledgments via `event.replyPlainText(content)` (zero embeds, zero buttons, never AI summaries, `ask_owner` prompts, `need-approval` plans, fallback notices, or `/watch` alerts).
