# Contract: Mandatory System Prompt Wrapper & Headless Copilot CLI Runner

**Modules**: `src/core/systemPrompt.ts`, `src/agent/copilotRunner.ts`  
**Feature Branch**: `003-mcp-server-and-copilot-bridge`  
**Related Requirements**: FR-022 through FR-029

---

## 1. Mandatory System Prompt Wrapper (`src/core/systemPrompt.ts`)

```ts
export interface SystemPromptInput {
  readonly ownerUserId: string;
  readonly targetGuildId: string;
  readonly taskPrompt: string;
  readonly needApproval: boolean;
  readonly latestTaskPointer?: CompactTaskPointer | null;
  readonly sourceChannelId?: string | null;
}

export interface WrappedPromptPayload {
  readonly systemInstructions: string;
  readonly userPrompt: string;
  readonly combinedPrompt: string;
  readonly metadata: {
    readonly needApproval: boolean;
    readonly hasLatestTaskPointer: boolean;
    readonly latestTaskId: number | null;
    readonly sourceChannelId: string | null;
  };
}

export function buildSystemPromptWrapper(input: SystemPromptInput): WrappedPromptPayload;
```

### Validation & Content Guarantees
1. **Strict Input Validation**:
   - `ownerUserId` and `targetGuildId` MUST match `DISCORD_SNOWFLAKE_REGEX` (throws `ValidationError`).
   - `taskPrompt` MUST be a non-empty trimmed string (throws `ValidationError`).
   - `sourceChannelId`, if non-null/defined, MUST match `DISCORD_SNOWFLAKE_REGEX` (throws `ValidationError`).
2. **Mandatory Injected Directives** (present verbatim/structurally on EVERY call):
   - **Dual-Language Rule (Constitutional Principle IV)**:
     - Inside `TARGET_GUILD_ID`: ALWAYS write natural, casual **English** (including the concrete example: Arabic *"قولهم يوما سعيدا"* -> `"Have a great day!"`).
     - In Owner DM (`dm_owner` & `ask_owner`): ALWAYS write **Arabic** plain text with clickable `https://discord.com/channels/...` links.
   - **Strict Stealth & DM-Only Feedback Rule (Constitutional Principle III)**:
     - NEVER post AI summaries, status updates, questions, approval plans, or error notices in any server channel.
     - Act inside the server ONLY when explicitly instructed by the owner's prompt; emit zero AI meta-commentary or self-references.
     - Plain text only on all outbound server and DM messages (zero embeds, zero buttons).
   - **Identity & Scope Locks (Constitutional Principles I & II)**:
     - Owner User ID: `${ownerUserId}`, exact server mention format `<@${ownerUserId}>` when the owner asks to mention them.
     - Target Guild ID: `${targetGuildId}` (strictly single-guild locked).
   - **Approval-Gating Mode Instructions (Constitutional Principle VI)**:
     - When `needApproval === true`: explicitly instruct the assistant to perform read-only discovery first (`server_list_channels`, `server_read_messages`, etc.), send the exact planned write actions and clickable channel/message links in Arabic plain text via `ask_owner` with `mode: "need-approval"`, and wait for owner confirmation, inline modifications, or `"الغ"`/`"cancel"` before calling any mutating `server_*` tool (noting mutating tools are structurally blocked until approved).
     - When `needApproval === false`: execute the owner's instructions directly using `ask_owner` only if required facts/IDs are missing or ambiguous, and deliver the final Arabic summary via `dm_owner`.
   - **Dynamic Memory & Zero-Hardcoded-Workflow Guidance (Constitutional Principle IX)**:
     - Check persistent memory via `memory_search` / `memory_list` before assuming channel/category IDs or server workflows; ask the owner via `ask_owner` if unknown and persist learned entity IDs/playbooks via `memory_save`.
   - **Token-Efficient Latest-Task Pointer (Constitutional Principle VIII, FR-023)**:
     - If `latestTaskPointer` is provided: inject **ONLY** `taskId` and `status` (e.g., `Latest completed task pointer: #${latestTaskPointer.taskId} (status: ${latestTaskPointer.status})`) plus instructions to call `get_recent_task_context` or `search_task_history` on demand when the owner references a previous run.
     - **MUST NEVER** inject `latestTaskPointer.summary`, `latestTaskPointer.entityRefs`, prior prompts, or raw message histories into the prompt text!
     - If `latestTaskPointer` is absent/null: state that no prior terminal task exists and mention `search_task_history` is available if needed.
   - **Conditional Source Channel Context (FR-024)**:
     - If `sourceChannelId` is present: inject `sourceChannelId` AND clickable channel link `buildChannelLink(targetGuildId, sourceChannelId)` so instructions referencing "here" / "هنا" resolve immediately.
     - If `sourceChannelId` is null/undefined: omit the current-channel section completely.
3. **Zero Secrets**: `buildSystemPromptWrapper` accepts no tokens and never reads `process.env`.

---

## 2. Headless Assistant Runner (`src/agent/copilotRunner.ts`)

### Injectable Process Spawner Seam

```ts
export interface SpawnedCopilotProcess {
  readonly pid?: number;
  readonly stdout: Readable | null;
  readonly stderr: Readable | null;
  readonly exitPromise: Promise<{
    readonly code: number | null;
    readonly signal: NodeJS.Signals | null;
  }>;
  kill(signal?: NodeJS.Signals): boolean;
}

export interface CopilotSpawnRequest {
  readonly command: string;
  readonly args: readonly string[];
  readonly env: NodeJS.ProcessEnv;
  readonly cwd?: string;
}

export type CopilotProcessSpawner = (
  request: CopilotSpawnRequest,
) => SpawnedCopilotProcess;
```

Default implementation `defaultProcessSpawner`: uses `node:child_process` `spawn(request.command, [...request.args], { env: request.env, cwd: request.cwd, stdio: ['ignore', 'pipe', 'pipe'], shell: false })`.

### `CopilotRunner` Options & Run Interface

```ts
export interface CopilotRunnerOptions {
  readonly copilotCliPath: string;
  readonly copilotCliTimeoutMs: number;
  readonly ownerUserId: string;
  readonly targetGuildId: string;
  readonly mcpServer: GliaMcpServer;
  readonly taskRepository: TaskRepository;
  readonly secretsToRedact: readonly string[]; // [config.botToken, config.userToken]
  readonly processSpawner?: CopilotProcessSpawner;
  readonly cwd?: string;
  readonly killGraceMs?: number; // default 3_000 ms
  readonly now?: () => number;
  readonly setTimeoutFn?: typeof setTimeout;
  readonly clearTimeoutFn?: typeof clearTimeout;
  readonly baseEnv?: NodeJS.ProcessEnv;
}

export class CopilotRunner {
  run(context: TaskExecutionContext): Promise<HeadlessRunOutcome>;
  createTaskExecutor(): TaskExecutor;
}
```

### Exact Execution Lifecycle of `CopilotRunner.run(context)`

1. **Pre-Flight Cancellation Check**:
   - If `context.signal.aborted`, immediately return `{ status: 'cancelled', summary: 'Task cancelled before assistant execution started.', entityRefs: [], ownerNotified: false, exitCode: null, timedOut: false }`.
2. **Fetch Compact Latest-Task Pointer**:
   - Query `taskRepository.getLatestTaskPointer({ excludeTaskId: context.task.id })`.
3. **Build Mandatory System Prompt Wrapper**:
   - Call `buildSystemPromptWrapper({ ownerUserId, targetGuildId, taskPrompt: context.task.prompt, needApproval: context.task.needApproval, latestTaskPointer, sourceChannelId: context.task.sourceChannelId })`.
4. **Start Local Loopback MCP Bridge & Bind Active Task Session**:
   - Start `bridge = await mcpServer.startLocalHttpBridge()` (`http://127.0.0.1:<port>/mcp` + random `X-Glia-Session` token).
   - Create `PausableTimer(copilotCliTimeoutMs)` with `onTimeout` trigger.
   - Bind `session = mcpServer.bindSession({ executionContext: context, onOwnerWaitStart: () => timer.pause(), onOwnerWaitEnd: () => timer.resume() })`.
5. **Construct Sanitized Child Environment & Least-Privilege CLI Arguments**:
   - `env = buildSanitizedChildEnv(baseEnv ?? process.env, secretsToRedact)` — removes `BOT_TOKEN`, `USER_TOKEN`, and any env var whose value contains a configured secret.
   - `mcpConfigJson = JSON.stringify({ mcpServers: { [GLIA_MCP_SERVER_NAME]: { type: 'http', url: bridge.url, headers: { [bridge.sessionHeaderName]: bridge.sessionToken }, tools: ['*'] } } })`.
   - `args`:
     ```ts
     [
       '-p', wrapped.combinedPrompt,
       '-s',
       '--stream', 'off',
       '--no-color',
       '--no-ask-user',
       '--no-custom-instructions',
       '--no-auto-update',
       '--disable-builtin-mcps',
       '--additional-mcp-config', mcpConfigJson,
       '--allow-tool=glia',
     ]
     ```
6. **Spawn Process, Stream Capture, Timeout & Cancellation Management**:
   - Start `timer.start()`.
   - Spawn process via `processSpawner({ command: copilotCliPath, args, env, cwd })`.
   - Collect bounded `stdout` and `stderr` UTF-8 buffers (bounded to e.g. 64 KiB to prevent runaway memory).
   - Attach `context.signal` abort listener -> calls `terminateProcess(proc, killGraceMs)` (`SIGTERM`, then `SIGKILL` after `killGraceMs` if still running).
   - On `timer` timeout -> sets `timedOut = true` and calls `terminateProcess(proc, killGraceMs)`.
7. **Deterministic Teardown (`finally` block)**:
   - Clear `timer`, clear any `SIGKILL` escalation timer, remove `context.signal` abort listener.
   - Snapshot `{ entityRefs, ownerNotified } = session.getOutcomeSnapshot()`.
   - Call `session.close()` and `await bridge.close()` (idempotent, never leaks handles).
8. **Outcome Classification & Secret Redaction**:
   - Redact both `stdout` and `stderr` through `redactSecrets(text, secretsToRedact)`.
   - If `context.signal.aborted`: return `{ status: 'cancelled', summary: 'Task cancelled.', entityRefs, ownerNotified, exitCode, timedOut: false }`.
   - If `timedOut`: return `{ status: 'failed', summary: redactSecrets(\`Copilot CLI timed out after \${copilotCliTimeoutMs} ms of active execution.\`, secretsToRedact), entityRefs, ownerNotified, exitCode, timedOut: true }`.
   - If `exit.code === 0`: derive concise summary from redacted stdout (trimmed, bounded to 1,000 chars, fallback `'Task completed.'`), return `{ status: 'completed', summary, entityRefs, ownerNotified, exitCode: 0, timedOut: false }`.
   - Otherwise (non-zero exit, signal exit, or spawn error): return `{ status: 'failed', summary: redactSecrets(errorSummary, secretsToRedact), entityRefs, ownerNotified, exitCode, timedOut: false }`.

---

## 3. Coordination with `TaskQueue` (Caller Contract)

- `CopilotRunner.run()` **never** directly calls `TaskRepository.transitionStatus()` and **never** sends fallback DMs to `OwnerDmSender` directly.
- The `TaskQueue` executor wrapper (Phase 4 / bootstrap) awaits `const outcome = await runner.run(context)`:
  - If `!outcome.ownerNotified` and `outcome.status !== 'cancelled'` (or on failure/timeout), the caller delivers a single Arabic plain-text fallback DM via `OwnerDmSender` (never posting to any server channel).
  - Returns `{ status: outcome.status, summary: outcome.summary, entityRefs: outcome.entityRefs }` to `TaskQueue`, which performs atomic terminal persistence in SQLite.
