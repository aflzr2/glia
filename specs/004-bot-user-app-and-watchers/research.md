# Phase 0 Research & Technical Decisions: Official User-Install Bot Interface, Passive Watchers, and Full Runtime Lifecycle

**Feature Branch**: `004-bot-user-app-and-watchers`  
**Date**: 2026-12-31  
**Spec**: [spec.md](./spec.md)

## 1. User-Install App Global Command Registration (`discord.js` v14.29.0)

### Decision
Register all 5 slash commands (`/agent`, `/watch`, `/status`, `/cancel`, `/memory`) strictly as global User-Install commands via `discord.js` v14 `SlashCommandBuilder`, `REST`, and `Routes.applicationCommands(botClientId)`:
- `.setIntegrationTypes(ApplicationIntegrationType.UserInstall)` (`[1]` — NEVER `ApplicationIntegrationType.GuildInstall` (`0`))
- `.setContexts(InteractionContextType.Guild, InteractionContextType.BotDM, InteractionContextType.PrivateChannel)` (`[0, 1, 2]`)
- Publish globally with `PUT /applications/{application.id}/commands` via `Routes.applicationCommands(botClientId)` (NEVER `Routes.applicationGuildCommands`, which would violate stealth by binding the Bot to a server).
- Expose an injectable `RegisterCommandsTransport` seam so unit tests validate the exact serialized JSON command definitions and error-redaction paths offline without hitting Discord's REST API.

### Rationale
- Verified against the installed `discord.js@14.29.0` runtime: `ApplicationIntegrationType.UserInstall === 1` and `InteractionContextType.{Guild,BotDM,PrivateChannel} === {0,1,2}` are natively supported on `SlashCommandBuilder`.
- User-Install global registration guarantees the Bot is installed solely on `OWNER_USER_ID`'s personal account and works inside `TARGET_GUILD_ID`, foreign guilds, Bot DMs, and private channels without ever appearing in a server's member list (Constitutional Principle III).
- Global `PUT` is idempotent on startup and removes stale command schemas automatically.

### Alternatives Considered
- **Guild-scoped command registration (`applicationGuildCommands`)**: Rejected — requires adding the Bot to `TARGET_GUILD_ID`, directly violating Constitutional Principle III (Strict Stealth).
- **Allowing both `GuildInstall` and `UserInstall`**: Rejected — spec FR-001 and `PLAN.md` lock the Bot exclusively to `ApplicationIntegrationType.UserInstall`.

---

## 2. Minimal Gateway Intents & Partials for Bot DM Listener (`discord.js` v14)

### Decision
Configure the default `discord.js` v14 `Client` inside `src/bot/botClient.ts` with:
- `intents: [GatewayIntentBits.DirectMessages]`
- `partials: [Partials.Channel]`

Do **not** request `GatewayIntentBits.Guilds`, `GatewayIntentBits.GuildMessages`, or the privileged `GatewayIntentBits.MessageContent` intent.

### Rationale
- Slash command and button interactions (`interactionCreate`) require zero gateway intents in Discord API v10+.
- Receiving plain-text one-on-one Direct Messages (`messageCreate` in DM channels) requires `GatewayIntentBits.DirectMessages` and `Partials.Channel` (so uncached DM channels are dispatched to `messageCreate`).
- In Discord API v10+, Bots always receive full `message.content` in Direct Messages without enabling the privileged `MessageContent` intent in the Developer Portal, eliminating unnecessary `Used disallowed intents` startup errors and minimizing gateway footprint.
- Omitting guild intents also structurally reinforces stealth: the Bot never observes server traffic.

### Alternatives Considered
- **Enabling `GatewayIntentBits.MessageContent`**: Rejected — privileged intent not needed for Bot DMs and creates avoidable deployment misconfiguration risk.
- **Enabling `GatewayIntentBits.Guilds`**: Rejected — the Bot is User-Install only and never joins servers.

---

## 3. Structural Ephemeral-Only & Owner-Only Enforcement via Typed Interaction Seams

### Decision
Introduce framework-decoupled interfaces in `src/types/phase4.ts` (`BotSlashCommandInteraction`, `BotButtonInteraction`, `BotDirectMessageEvent`, `BotTransportClient`) modeled after Phase 2's `SelfbotTransportClient` and Phase 3's `ServerActionsTransport`:
- `BotSlashCommandInteraction` exposes only `replyEphemeral(payload)` (never a generic `reply()` that could omit the Ephemeral flag).
- `BotButtonInteraction` exposes only `replyEphemeral(payload)` and `updateEphemeral(payload)`.
- In the live `discord.js` v14 adapter (`createDefaultBotTransportClient()`), `replyEphemeral()` unconditionally injects `flags: MessageFlags.Ephemeral` (`64`), and `updateEphemeral()` calls `interaction.update()` exclusively on Ephemeral messages (Discord preserves ephemerality on component updates).
- `BotClient` enforces the Owner-Only Guard (`interaction.userId !== ownerUserId`) centrally before routing any slash command or button interaction, and each handler also validates owner authorization if invoked directly in unit tests (defense-in-depth).

### Rationale
- Makes public Bot replies structurally impossible at the TypeScript API layer (Constitutional Principle III & Permanent Out-of-Scope #8).
- Avoids fragile mocking of `discord.js` internal class hierarchies in Vitest while keeping the real `discord.js` adapter concise and auditable.
- Guarantees `MessageFlags.Ephemeral` (`64`) is used instead of the deprecated `ephemeral: true` option in `discord.js` v14.29+.

### Alternatives Considered
- **Passing raw `discord.js` `ChatInputCommandInteraction` directly into command handlers**: Rejected — couples every unit test to `discord.js` internal constructors and allows a handler to accidentally omit `MessageFlags.Ephemeral`.

---

## 4. `/watch` Ephemeral Button Layout & Platform Limits

### Decision
- Order watchers strictly by ascending numeric ID (`watcherRepository.listAll()`, which already executes `ORDER BY id ASC`).
- Render up to `MAX_WATCH_INTERACTIVE_ROWS = 5` interactive `ActionRow`s (one watcher per row), pairing two buttons on each row:
  1. Toggle button: `customId = "glia:watch:toggle:<id>"`, label `"إيقاف #<id>"` (`ButtonStyle.Secondary`) when active or `"تفعيل #<id>"` (`ButtonStyle.Success`) when paused.
  2. Delete button: `customId = "glia:watch:delete:<id>"`, label `"حذف #<id>"` (`ButtonStyle.Danger`).
- Parse button `customId` strictly via `/^glia:watch:(toggle|delete):([1-9]\d*)$/`.
- When more than 5 watchers exist, display interactive rows for the first 5 watchers and append a bounded plain-text Arabic summary of remaining watchers plus the total watcher count (`الإجمالي: <N>`) while enforcing `content.length <= 2000` (`DISCORD_MAX_MESSAGE_LENGTH`).
- If a button references a deleted watcher ID (stale Ephemeral UI), do not throw: include an Arabic notice and refresh the Ephemeral view in place.

### Rationale
- Respects Discord's hard platform limits of 5 ActionRows per message, 80-character button labels, 100-character customIds, and 2,000-character message content without introducing pagination state or extra buttons.
- Matches Clarification #2 and Constitutional Principle V (interactive buttons allowed strictly on the official Bot's Ephemeral `/watch` management UI for Pause/Resume and Delete).

### Alternatives Considered
- **Stateful pagination with Prev/Next buttons**: Rejected — consumes an ActionRow, introduces in-memory pagination state/TTL expiry, and conflicts with Clarification #2.
- **Packing multiple watchers onto one ActionRow**: Rejected — makes Pause/Resume and Delete buttons visually ambiguous across watchers and violates Clarification #2.

---

## 5. Deterministic Natural-Language & Keyword Matcher for Passive `/watch` Listener

### Decision
Implement a pure, zero-AI, deterministic text matcher in `src/account/watcherListener.ts` (exported as `normalizeWatchText()`, `extractSignificantTokens()`, `evaluateWatcherRule()`, and `matchWatchers()`):
1. **Text Normalization (`normalizeWatchText`)**:
   - NFKC Unicode normalization + `.toLowerCase()`.
   - Arabic orthographic normalization: strip tashkeel/diacritics (`[\u064B-\u065F\u0670]`) and tatweel (`\u0640`), normalize alef forms (`أ`/`إ`/`آ` -> `ا`), alef maqsura (`ى` -> `ي`), and ta marbuta (`ة` -> `ه`).
   - Replace punctuation/separators with spaces (preserving letters, digits, and `#` stripped to space) and collapse repeated spaces.
2. **Combined Text-Only Metadata Haystack**:
   - `message_create`: `[event.content, event.channelName, event.parentName, event.authorDisplayName, event.authorUsername, event.authorId]`
   - `channel_create`: `[event.channelName, event.parentName, event.channelType]`
   - Strictly text-only — NEVER inspects or downloads attachments, images, or embeds (Constitutional Permanent Out-of-Scope #12).
3. **Rule Evaluation**:
   - Skip inactive (`isActive === false`) watchers.
   - Normalize `watcher.ruleText`. If empty after normalization, return `false`.
   - **Match Condition A (Full Phrase Substring)**: `haystack.includes(normalizedRule)`.
   - **Match Condition B (All Significant Tokens)**: Extract significant tokens by filtering out a compact list of pure grammatical/intent stopwords (English: `a`, `an`, `the`, `is`, `are`, `was`, `were`, `in`, `on`, `at`, `of`, `to`, `for`, `with`, `and`, `or`, `by`, `from`, `if`, `when`, `whenever`, `about`, `that`, `this`, `it`, `me`, `my`, `please`, `alert`, `notify`, `watch`; Arabic normalized: `في`, `من`, `علي`, `عن`, `الي`, `ان`, `اذا`, `عند`, `عندما`, `او`, `و`, `مع`, `هل`, `ما`, `هذا`, `هذه`, `لي`, `بلغني`, `نبهني`, `راقب`, `اخبرني`). If all tokens were stopwords, fall back to all raw normalized tokens. Match succeeds if `tokens.every((t) => haystack.includes(t))`.
4. **Multi-Watcher Consolidation**:
   - Evaluate all active watchers for a single event; if 1+ match, compose ONE consolidated plain-text Arabic alert listing all matched watcher IDs/rules, concise event details, and the clickable Discord URL (`buildMessageLink` / `buildChannelLink`), and deliver once via `OwnerDmSender.send()`.

### Rationale
- Satisfies Clarification #1, FR-012, FR-013, and Permanent Out-of-Scope #13 (zero AI-compiled rule engine, zero LLM calls per event).
- Arabic orthographic normalization solves real-world Arabic spelling variance (`تذكرة` vs `تذكره`, `إلغاء` vs `الغاء`, `أولوية` vs `اولوية`) deterministically in ~15 lines of pure code.
- Single consolidated alert per event prevents redundant DM bursts through `PacingMiddleware` (Constitutional Principle VII).

### Alternatives Considered
- **AI-compiled regex / LLM classifier**: Explicitly forbidden by Constitutional Permanent Out-of-Scope #13.
- **Exact case-sensitive substring only**: Rejected — fails on natural-language Arabic/English watch rules such as `"بلغني عند فتح تذكرة دعم"` matching a channel named `ticket-support` or message `"تذكره دعم جديده"`.

---

## 6. Passive `/watch` Event Wiring to Phase 2 `SelfbotClient`

### Decision
Define a minimal `WatcherEventSource` interface in `src/types/phase4.ts`:
```ts
export interface WatcherEventSource {
  onGuildMessageCreate(listener: (event: WatcherMessageTriggerEvent) => void): () => void;
  onGuildChannelCreate(listener: (event: WatcherChannelTriggerEvent) => void): () => void;
}
```
Provide `createSelfbotWatcherEventSource(selfbotClient: SelfbotClient): WatcherEventSource` in `src/account/watcherListener.ts` that reads `selfbotClient.getRawClient()` (already exposed since Phase 3) and subscribes to `messageCreate` and `channelCreate` on the live `discord.js-selfbot-v13` client, returning exact `client.off(...)` unsubscribers.

### Rationale
- Zero breaking changes required to Phase 2's `SelfbotClient` or `SelfbotTransportClient`!
- Clean separation of concerns: `SelfbotClient` owns User Account lifecycle, guards, pacing, and Owner DM intake, while `WatcherListener` owns passive guild monitoring and cleanly detaches its own listeners on shutdown.
- `WatcherListener` remains 100% unit-testable with a lightweight mock `WatcherEventSource` (no real selfbot socket needed).

### Alternatives Considered
- **Modifying `SelfbotClient` to embed watcher matching directly**: Rejected — violates `PLAN.md` Section 7 modular split (`src/account/watcherListener.ts`) and couples Phase 2's client to Phase 4's watcher matching logic.

---

## 7. Unified Runtime Bootstrap, Dual Idle DM Parity & Fallback Owner DM (`src/index.ts`)

### Decision
Implement `createGliaRuntime(options?: CreateGliaRuntimeOptions): GliaRuntime` and `startGlia(options?: StartGliaOptions): Promise<GliaRuntime>` in `src/index.ts`, alongside an ESM CLI entrypoint detector (`isMainModule()`):
- **Deterministic 6-Step Startup** (Clarification #5, FR-014):
  1. Load & validate `GliaConfig` (`options.config ?? loadEnv()`).
  2. Open SQLite database (`openDatabase(config.sqliteDbPath)`), instantiate repositories (`MemoryRepository`, `TaskRepository`, `WatcherRepository`), and run `taskRepository.reconcileStaleTasks()`.
  3. Construct `InteractionBus`, `SelfbotClient` (with idle `user_dm` callbacks wired identically to `bot_dm`), `ServerActions`, `GliaMcpServer`, `CopilotRunner`, and `TaskQueue` (wired with fallback-aware executor).
  4. Start `SelfbotClient` until ready, then attach `WatcherListener`.
  5. Register all 5 global User-Install slash commands (unless `options.skipCommandRegistration === true`).
  6. Start `BotClient` until ready.
- **Startup Failure Rollback**: Wrap steps 2–6 in `try/catch`; on any failure, run reverse-order teardown of initialized subsystems and rethrow `sanitizeErrorWithSecrets(error, secrets)`.
- **Dual Idle DM Parity (Clarification #4, FR-010, FR-014)**:
  - Both `BotClient` (on `bot_dm`) and `SelfbotClient` (on `user_dm`) route first to `InteractionBus`.
  - When idle: `"الغ"` / `"cancel"` cancels ONLY the active/waiting task (`taskQueue.cancelActive(...)`) and sends a concise plain-text Arabic confirmation on the receiving DM channel; any other non-empty text enqueues `{ prompt, needApproval: false, sourceChannelId: null }` and sends a concise plain-text Arabic receipt acknowledgment with `#<taskId>` on the receiving DM channel.
  - Note: For `user_dm`, `SelfbotClient.handleIncomingMessage()` invokes `onCancelTask` / `onEnqueueTask` when idle (while `InteractionBus` handles pending waits); the runtime's `onCancelTask` and `onEnqueueTask` callbacks send the concise Arabic confirmation via `selfbotClient.sendOwnerDm(...)` (wrapped in `try/catch` with secret-redacted diagnostic reporting).
- **Fallback Owner DM (Clarification #3, FR-015)**:
  - Runtime task executor runs `const outcome = await copilotRunner.run(context)`.
  - Sends ONE fallback plain-text Arabic Owner DM via `selfbotClient.sendOwnerDm(...)` strictly when `!outcome.ownerNotified && outcome.status !== 'cancelled' && !context.signal.aborted`.
  - Never sends fallback DM when `outcome.ownerNotified === true`, nor when cancelled by owner or shutdown.
- **Idempotent Reverse-Order Shutdown (Clarification #5, FR-016)**:
  - Coalesce concurrent/repeated `shutdown()` calls on a single promise.
  - Reverse order: (1) set `shutting_down` flag to stop accepting new commands/tasks, (2) detach `WatcherListener` and mark `BotClient` rejecting new tasks, (3) `await taskQueue.shutdown(...)`, (4) `await botClient.shutdown()`, (5) `await selfbotClient.shutdown()`, (6) `await mcpServer.close()`, (7) `database.close()`, (8) remove `SIGINT`/`SIGTERM` listeners.
- **CLI Entrypoint Detection**:
  - Compare `path.resolve(fileURLToPath(import.meta.url))` against `process.argv[1] ? path.resolve(process.argv[1]) : ''` (and realpath fallback when paths exist) so importing `src/index.ts` in tests or libraries never auto-starts Glia.

### Rationale
- Gives Phase 4 a single, deterministic, testable composition root (`createGliaRuntime()` / `startGlia()`) ready for both Phase 5 E2E integration tests and production Docker execution (`node dist/index.js`).
- Eliminates race conditions between startup steps (e.g., Bot receiving `/agent` before User Account is ready, or stale DB tasks lingering across restarts).
- Keeps all error paths secret-redacted (`BOT_TOKEN` and `USER_TOKEN` scrubbed to `[REDACTED]`).

### Alternatives Considered
- **Starting Bot and Selfbot concurrently via `Promise.all`**: Rejected — allows commands to arrive before the User Account and watcher listener are ready and complicates deterministic rollback; explicitly ruled out by Clarification #5.
- **Top-level side effect in `src/index.ts`**: Rejected — would execute live logins whenever unit tests import exports from `src/index.ts`.
