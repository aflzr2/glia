# Contract: Unified Glia Runtime Bootstrap & Graceful Shutdown

**Feature Branch**: `004-bot-user-app-and-watchers`  
**Module**: `src/index.ts`

---

## 1. Public Exports (`src/index.ts`)

1. Version & Metadata:
   - `GLIA_VERSION = '0.5.0'`
   - `getAppInfo(): { name: string; version: string }`
2. Barrel Re-Exports:
   - All existing Phase 1, Phase 2, and Phase 3 exports preserved unchanged.
   - New Phase 4 exports: `types/phase4.js`, `bot/registerCommands.js`, `bot/commands/{agentCommand,watchCommand,statusCommand,cancelCommand,memoryCommand}.js`, `bot/botClient.js`, `account/watcherListener.js`.
3. Runtime Factory & Entrypoint:
   - `createGliaRuntime(options?: CreateGliaRuntimeOptions): GliaRuntime`
   - `startGlia(options?: StartGliaOptions): Promise<GliaRuntime>`
   - `isDirectExecution(metaUrl?: string, argvEntry?: string): boolean`

---

## 2. `CreateGliaRuntimeOptions` & Injectable Test Seams

```ts
export interface CreateGliaRuntimeOptions {
  readonly config?: GliaConfig;
  readonly skipCommandRegistration?: boolean;
  readonly pacingOptions?: PacingMiddlewareOptions;
  readonly selfbotClientFactory?: () => SelfbotTransportClient;
  readonly serverActionsTransportFactory?: (
    selfbotClient: SelfbotClient,
  ) => ServerActionsTransport;
  readonly watcherEventSourceFactory?: (
    selfbotClient: SelfbotClient,
  ) => WatcherEventSource;
  readonly botClientFactory?: () => BotTransportClient;
  readonly registerCommandsTransport?: RegisterCommandsTransport;
  readonly processSpawner?: CopilotProcessSpawner;
  readonly onDiagnostic?: (event: RuntimeDiagnosticEvent) => void;
}

export class GliaRuntimeLifecycleError extends Error {
  readonly currentState: GliaRuntimeState;
  readonly action: 'start' | 'shutdown';
  constructor(currentState: GliaRuntimeState, action: 'start' | 'shutdown');
}

export interface RuntimeDiagnosticEvent {
  readonly level: 'warn' | 'error';
  readonly event:
    | 'startup_rollback'
    | 'fallback_dm_failed'
    | 'user_dm_ack_failed'
    | 'shutdown_step_error';
  readonly message: string;
}

export interface StartGliaOptions extends CreateGliaRuntimeOptions {
  readonly registerSignalHandlers?: boolean;
  readonly signalTarget?: Pick<NodeJS.Process, 'on' | 'off'>;
}
```

### `GliaRuntime` Handle

```ts
export interface GliaRuntime {
  readonly config: GliaConfig;
  readonly database: SqliteDatabase;
  readonly memoryRepository: MemoryRepository;
  readonly taskRepository: TaskRepository;
  readonly watcherRepository: WatcherRepository;
  readonly interactionBus: InteractionBus;
  readonly taskQueue: TaskQueue;
  readonly selfbotClient: SelfbotClient;
  readonly serverActions: ServerActions;
  readonly mcpServer: GliaMcpServer;
  readonly copilotRunner: CopilotRunner;
  readonly watcherListener: WatcherListener;
  readonly botClient: BotClient;
  getState(): GliaRuntimeState;
  getReconciledStaleTasks(): ReconcileStaleTasksResult;
  start(): Promise<void>;
  shutdown(): Promise<void>;
}
```

---

## 3. Deterministic 6-Step Startup & Fail-Fast Rollback

`createGliaRuntime()` synchronously executes Steps 1–3 without opening network connections:
- **Step 1**: Load & validate `GliaConfig` (`options.config ?? loadEnv()`).
- **Step 2**: Open SQLite database (`openDatabase(config.sqliteDbPath)`), create repositories (`MemoryRepository`, `TaskRepository`, `WatcherRepository`), and run `taskRepository.reconcileStaleTasks()`.
- **Step 3**: Construct `InteractionBus`, `SelfbotClient` (with idle `user_dm` callbacks wired identically to `bot_dm`), `ServerActions`, `GliaMcpServer`, `CopilotRunner`, `TaskQueue`, `WatcherListener`, and `BotClient`.
  - If Step 3 throws after Step 2 opened SQLite, `createGliaRuntime()` MUST close `database` immediately before rethrowing `sanitizeErrorWithSecrets(error, [config.botToken, config.userToken])`.

Then `runtime.start()` executes Steps 4–6:
1. Validate state (`idle` -> `starting`; reject if `shutting_down` or `stopped` with `GliaRuntimeLifecycleError`; idempotent if already `running`).
2. **Step 4**: `await selfbotClient.start()` until `ready`, then `watcherListener.attach()`.
3. **Step 5**: Unless `options.skipCommandRegistration === true`, call `await registerGlobalCommands({ botToken, botClientId, secretsToRedact, transport })`.
4. **Step 6**: `await botClient.start()` until `ready`.
5. Transition state to `'running'`.

> Note: `startGlia(options)` calls `createGliaRuntime(options)`, attaches `SIGINT`/`SIGTERM` handlers if `options.registerSignalHandlers === true`, calls `await runtime.start()`, and returns `runtime` (if `runtime.start()` fails, `startGlia` detaches any signal handlers it registered before rethrowing the secret-redacted error).

### Rollback on Startup Failure
If Step 4, Step 5, or Step 6 throws:
- Immediately run reverse-order cleanup (`shutdownInternal()`) tearing down every already-started subsystem (detaching watcher listener, shutting down task queue, disconnecting bot client, shutting down selfbot client, closing MCP server, closing SQLite database, removing signal handlers).
- Emit redacted `RuntimeDiagnosticEvent` (`event: 'startup_rollback'`).
- Rethrow `sanitizeErrorWithSecrets(error, [config.botToken, config.userToken])`.

---

## 4. Dual Idle User Account DM Routing Parity (FR-014)

`SelfbotClient` is constructed with `onCancelTask` and `onEnqueueTask` callbacks mirroring `BotClient` idle DM behavior:
- `onCancelTask`:
  - If runtime is shutting down -> send concise Arabic shutting-down notice via `selfbotClient.sendOwnerDm(...)` (best-effort, redacted error caught).
  - Else call `await taskQueue.cancelActive('تم إلغاء المهمة بواسطة المالك عبر الخاص.')` and reply via `selfbotClient.sendOwnerDm(...)` confirming cancelled task `#<id>` or stating no active task is running.
- `onEnqueueTask`:
  - If runtime is shutting down -> send concise Arabic shutting-down notice via `selfbotClient.sendOwnerDm(...)`.
  - Else call `taskQueue.enqueue({ prompt: event.text, needApproval: false, sourceChannelId: null })` (catching `QueueShutdownError` -> send concise Arabic shutting-down notice via `selfbotClient.sendOwnerDm(...)`) and reply via `selfbotClient.sendOwnerDm(...)` with concise plain-text Arabic receipt containing `#<task.id>`.

---

## 5. Task Executor & Fallback Plain-Text Arabic Owner DM (FR-015)

The `TaskQueue` executor delegates each task to `copilotRunner.run(context)` inside a `try/catch`:
```text
try:
  outcome = await copilotRunner.run(context)
catch error:
  clean = sanitizeErrorWithSecrets(error, secrets)
  if (!context.signal.aborted):
    text = formatArabicFallbackFailure(task.id, clean.message)
    best-effort: await selfbotClient.sendOwnerDm(redactSecrets(text, secrets))
  return {
    status: context.signal.aborted ? 'cancelled' : 'failed',
    summary: clean.message,
  }

if (!outcome.ownerNotified && outcome.status !== 'cancelled' && !context.signal.aborted):
  if outcome.status === 'completed':
    text = formatArabicFallbackCompletion(task.id, outcome.summary)
  else if outcome.timedOut:
    text = formatArabicFallbackTimeout(task.id, outcome.summary)
  else:
    text = formatArabicFallbackFailure(task.id, outcome.summary)
  best-effort: await selfbotClient.sendOwnerDm(redactSecrets(text, secrets))

return {
  status: outcome.status,
  summary: outcome.summary,
  entityRefs: outcome.entityRefs,
}
```
- **Zero duplicates**: skipped whenever `outcome.ownerNotified === true`.
- **Zero cancellation spam**: skipped whenever `outcome.status === 'cancelled'` or `context.signal.aborted` (owner-cancelled or shutdown-cancelled).
- **Zero server-channel posts**: fallback goes strictly to `OWNER_USER_ID`'s DM via `SelfbotClient.sendOwnerDm()`.

---

## 6. Idempotent Reverse-Order Graceful Shutdown (FR-016)

Calling `runtime.shutdown()` (programmatically or via `SIGINT`/`SIGTERM`) coalesces concurrent/repeated calls on a single `activeShutdownPromise` and executes in strict reverse order:
1. Transition state to `'shutting_down'` (immediately causes Bot commands, Bot DMs, and User Account idle DMs to reject new tasks cleanly in Arabic).
2. `watcherListener.detach()`.
3. `await taskQueue.shutdown('تم إيقاف المساعد بشكل منظم.')` (cancels active/waiting and queued tasks cleanly and waits until idle).
4. `await botClient.shutdown()`.
5. `await selfbotClient.shutdown()`.
6. `await mcpServer.close()`.
7. `database.close()`.
8. Detach any registered `SIGINT`/`SIGTERM` handlers.
9. Transition state to `'stopped'`.

Each teardown step runs inside its own `try/catch` (logging a secret-redacted `RuntimeDiagnosticEvent` on error) so a single subsystem teardown error never leaves subsequent resources (like SQLite or `SelfbotClient`) unclosed.

---

## 7. CLI Entrypoint Detection

At the bottom of `src/index.ts`:
- `if (isDirectExecution())` invokes `startGlia({ registerSignalHandlers: true })`.
- On unhandled startup failure: writes secret-redacted message to `process.stderr` and sets `process.exitCode = 1`.
- Importing `src/index.ts` from Vitest or downstream modules NEVER triggers `startGlia()` or registers OS signal handlers.
