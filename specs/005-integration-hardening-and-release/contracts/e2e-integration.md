# Contract: End-to-End Integration Harness & Flows

**Feature Branch**: `005-integration-hardening-and-release`  
**Date**: 2026-12-30

## 1. Shared Harness (`tests/integration/support.ts`)

### 1.1 `createIntegrationHarness(options?)`

Constructs and returns:
- `runtime: GliaRuntime` created via `createGliaRuntime({ config, skipCommandRegistration, registerCommandsTransport?, selfbotClientFactory, botClientFactory, serverActionsTransportFactory, watcherEventSourceFactory, pacingOptions: { sleep: async () => {} }, processSpawner, onDiagnostic })`.
- `started` not implicit; tests call `await runtime.start()` and must `await runtime.shutdown()` in `afterEach`/`finally`.
- `scripts: CopilotScript[]` queue consumed in spawn order; every spawn must have a scripted handler (fail test if none registered).
- Captures:
  - `ephemeralReplies: Array<{ kind: 'slash' | 'button_reply' | 'button_update'; payload: BotEphemeralReplyPayload }>`
  - `botDmReplies: string[]`
  - `ownerDmPayloads: Array<{ recipientUserId: string; payload: SanitizedPlainTextPayload }>`
  - `sentServerMessages: Array<{ guildId: string; channelId: string; content: string }>`
  - `serverActionCalls: Array<{ operation: string; guildId: string }>`
  - `registeredCommands: RESTPostAPIChatInputApplicationCommandsJSONBody[]`
  - `spawnRequests: CopilotSpawnRequest[]`
  - `diagnostics: RuntimeDiagnosticEvent[]`
- Event emitters:
  - `emitSlash(input: SlashEmitInput): void` — builds `BotSlashCommandInteraction` with only `replyEphemeral(payload)` recording into `ephemeralReplies` and dispatches to registered Bot slash listeners.
  - `emitButton(input: ButtonEmitInput): void` — builds `BotButtonInteraction` with `replyEphemeral` and `updateEphemeral` recording respectively, dispatches to registered Bot button listeners.
  - `emitBotDm(input: { authorId?: string; content: string; isDm?: boolean; authorIsBot?: boolean }): void` — builds `BotDirectMessageEvent` whose `replyPlainText(content)` records into `botDmReplies` and dispatches to Bot DM listeners.
  - `emitUserDm(input: { authorId?: string; content: string; channelType?: string; ... }): void` — dispatches `IncomingSelfbotMessageEvent` to User Account message listeners.
  - `emitWatcherMessage(event: WatcherMessageTriggerEvent): void`, `emitWatcherChannel(event: WatcherChannelTriggerEvent): void`.
- Helper waiters:
  - `waitForOwnerDm(count: number)` using `vi.waitFor`.
  - `waitForPendingInteraction()` using `vi.waitFor(() => runtime.interactionBus.hasPending())`.
  - `waitForEphemeralReplies(count: number)`.
- Cleanup: `afterEach` must detach/shutdown runtime if still running and close any open DBs.

### 1.2 Scripted Copilot CLI Stub Contract

For every spawn:
1. Record `request` in `spawnRequests`.
2. Assert request args include `-p <prompt>`, `--additional-mcp-config <json>`, `--disable-builtin-mcps`, `--allow-tool=glia`.
3. Parse `mcpServers.glia.url` and `headers` from the JSON argument.
4. Create `Client` (`@modelcontextprotocol/sdk/client/index.js`) + `StreamableHTTPClientTransport` (`@modelcontextprotocol/sdk/client/streamableHttp.js`) with `requestInit: { headers }`; call `client.connect(transport)`.
5. Provide `callTool(name, args)` returning `{ isError: boolean; envelope: { ok: boolean; data?: unknown; error?: { name: string; code?: string; message: string } } }` parsed from `result.content[0].text`.
6. After scripted handler finishes, `await client.close()` in `finally` before resolving the process exit promise.
7. Script handler returns `{ exitCode?: number; stdout?: string; stderr?: string }`; default `{ exitCode: 0, stdout: 'Completed' }`.
8. `kill(signal)` resolves the process exit immediately with `{ code: null, signal: signal ?? 'SIGTERM' }` and returns `true`; late script completion must not double-resolve.
9. `stdout`/`stderr` are `PassThrough` streams ended before exit resolution so `CopilotRunner` captures output.

## 2. Agent Flow End-to-End Contract (`tests/integration/agentFlow.test.ts`)

### 2.1 Standard `/agent` + Teaching/Memory Reuse

Sequence:
1. `runtime.start()` with command registration enabled; assert 5 global commands registered with `integration_types: [1]` and `contexts: [0, 1, 2]`.
2. Enqueue script #1:
   - Inspect `prompt`: contains `TARGET_GUILD_ID`, owner ID and `<@OWNER_ID>`, "Inside TARGET_GUILD_ID" English mandate, "In Owner DM" Arabic mandate, stealth directive, approval-gating mode, and source channel context for `CHANNEL_ID`; does not include tokens or unrelated full history.
   - `memory_search({ query: 'ticket_category' })` → count 0.
   - `ask_owner({ question: 'ما هو معرف فئة التذاكر؟' })` → blocks until owner reply.
   - `memory_save({ key: 'ticket_category', category: 'entity_id', content: replyText })`.
   - `server_list_channels({})` → target guild channels.
   - `server_list_channels({ guildId: FOREIGN_GUILD_ID })` → `isError: true` (guard error).
   - `server_send_message({ channelId: SUPPORT_CHANNEL_ID, content: 'Have a great day!' })` → succeeds.
   - `dm_owner({ message: 'تم إرسال التحية إلى قناة الدعم.\nhttps://discord.com/channels/...' })`.
3. Emit owner `/agent` slash command inside `TARGET_GUILD_ID` with Arabic prompt.
4. Assert Ephemeral reply includes `#1` and `need-approval` false task persisted with `sourceChannelId === CHANNEL_ID`.
5. Wait for pending interaction; assert User Account Owner DM question payload is plain text (keys contain no `embeds`/`components`) and Arabic.
6. Emit owner Bot DM reply `'1424000843795136700'`; assert Bot DM plain-text ack contains `#1`, interaction resolved with `source: 'bot_dm'`, task count remains 1.
7. Wait `runtime.taskQueue.whenIdle()`; assert task #1 completed, memory saved, server message captured only for target guild (`'Have a great day!'`), Owner DM summary captured plain text with link, zero encrypted/secret leaks, no embedded fields.
8. Enqueue script #2:
   - `memory_search({ query: 'ticket_category' })` → count 1 (reused content).
   - Does NOT call `ask_owner`.
   - `server_send_message` + `dm_owner` Arabic summary.
9. Emit second `/agent` slash; await idle; assert no new pending interaction/ask_owner DM, total owner DMs include exactly summary counts for 2 tasks plus 1 ask question (no extra fallback), and server message count is 2.

### 2.2 Approval-Gated Flows

Sequence A — Approve via Bot DM:
1. Enqueue script:
   - `server_list_channels({})` succeeds (read-only).
   - `server_send_message(...)` returns `isError: true` with `error.code === 'approval_required'` and `sentServerMessages.length === 0`.
   - `ask_owner({ question: Arabic plan with link, mode: 'need-approval' })` blocks.
   - On approved outcome, `server_send_message(...)` succeeds.
   - `dm_owner({ message: Arabic summary })`.
2. Emit `/agent` need-approval true inside target guild.
3. Wait pending; Owner DM question plain text; emit Bot DM `'اعتمد'`.
4. Await idle; task completed, server message sent once, `dm_owner` summary sent, approval gate approved.

Sequence B — Edit instructions via User Account DM:
1. Enqueue script:
   - `ask_owner({ mode: 'need-approval', question: plan with two channels })` blocks.
   - Parse replyText; assert reply from `source: 'user_dm'`; choose first channel subset based on reply text; `server_send_message` to that channel; `dm_owner`.
2. Emit `/agent` need-approval true; wait pending; emit User Account DM (channelType `'DM'`, author `OWNER_ID`) with edited instruction text; await idle.
3. Assert task completed, exactly one server message to chosen first channel, no duplicate queued task, Owner DM summary sent, no fallback DM.

Sequence C — Cancel via `"الغ"` / `"cancel"`:
1. Enqueue script:
   - `ask_owner({ mode: 'need-approval' })` blocks.
   - After outcome, call `server_send_message` and assert `isError: true`, `error.code === 'approval_blocked'`.
   - Do not call `dm_owner`.
2. Emit `/agent` need-approval true; wait pending; emit Bot DM or User Account DM `"الغ"`; await idle.
3. Assert task status `cancelled`, zero server messages, gate blocked, Owner DMs count equals only the ask_owner question (no fallback duplicate).

### 2.3 Guard, Redaction & Shutdown Integrations

- Unauthorized `/agent` from `OTHER_ID`: Ephemeral rejection content contains Arabic owner-only notice, zero tasks queued, zero spawns, zero server/owner DM.
- Foreign-guild `/agent` (`FOREIGN_GUILD_ID` with `CHANNEL_ID`): task persisted with `sourceChannelId === null`; spawned prompt lacks `sourceChannelId` and `Current Source Channel Context`; stub calling `server_send_message` to foreign guild or foreign channel (`FOREIGN_CHANNEL_ID`) gets `isError: true`; mocked transport receives zero foreign-guild calls.
- Fallback DM & redaction: Script exits 0 with stdout containing `${USER_TOKEN} done` without calling `dm_owner`; task completes and exactly one fallback Arabic plain-text Owner DM is delivered containing `[REDACTED]` and not the token; task summary/DB summary lacks token. Second script fails exit 1 without `dm_owner` and delivers exactly one failure fallback DM. Spawner env has no `BOT_TOKEN`/`USER_TOKEN`. Every captured payload/reply across test contains neither token.
- Shutdown: `await runtime.shutdown()` twice is idempotent, state `stopped`, database closed, watcher listener detached, Bot/User Account transport `destroy()` called once, no fallback DM for cancelled tasks.

## 3. Watcher Flow End-to-End Contract (`tests/integration/watchFlow.test.ts`)

### 3.1 `/watch` Management UI

1. Start runtime.
2. Emit `/watch` slash with rule `'urgent'` → single Ephemeral reply with `#1`; SQLite record active.
3. Emit `/watch` with rule `'billing'` → `#2`.
4. Emit `/watch` with no rule → Ephemeral reply ordered `#1`, `#2`, 2 ActionRows with paired toggle (`Pause`/`Resume`) and `Delete` buttons (`glia:watch:toggle:<id>`, `glia:watch:delete:<id>`), content length `<= 2000`, row count `<= 5`.
5. Emit `/watch` with whitespace-only rule → Ephemeral Arabic validation error, no new watcher.
6. Emit button `glia:watch:toggle:1` as owner → `updateEphemeral` called (not `replyEphemeral`), watcher #1 inactive, refreshed row label `'Resume'`; emit again → active, label `'Pause'`.
7. Emit button `glia:watch:delete:2` as owner → `updateEphemeral`, watcher #2 deleted, list shows only #1.
8. Emit unauthorized button/slash as `OTHER_ID` → Ephemeral owner-only rejection, zero watcher mutations; non-owner never receives list details.
9. Stale delete on nonexistent ID as owner → `updateEphemeral` with Arabic not-found notice and refreshed list without throwing.
10. Overflow: create 6 watchers (via repository or slash), emit `/watch` → 5 interactive rows max, content `<= 2000`, includes total count `6` and bounded overflow summary.

### 3.2 Passive Watcher Alerts & Guards

1. With watchers (e.g., `'urgent'`, `'billing'`, paused `'pausedonly'`), emit target-guild `message_create` event from another author whose content/channel matches both active watchers → `waitFor` one Owner DM; assert:
   - exactly one DM payload (consolidated), plain text (no `embeds`/`components`), Arabic header mentioning 2 rules, both watcher IDs/rules, clickable URL `https://discord.com/channels/1424000843795136645/<channelId>/<messageId>`.
   - zero server-channel messages sent (`sentServerMessages` remains empty).
2. Emit events from foreign guild, `guildId: null` DM, and `authorId === SELF_ID` matching active watchers → no additional Owner DM and no watcher querying side effects observable.
3. Pause a watcher via `/watch` toggle button; emit event matching only that watcher → no new Owner DM. Resume via button; emit again → new Owner DM delivered.
4. Emit target-guild `channel_create` matching active watcher → single Owner DM containing `https://discord.com/channels/1424000843795136645/<channelId>` channel link and matched rule.
5. Optional failure safety: when the mocked User Account DM send rejects during alert delivery, listener does not crash, no automated health/disconnect DM is sent, and subsequent events still process normally.
