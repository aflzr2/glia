import { spawn } from 'node:child_process';
import type { Readable } from 'node:stream';
import { buildSystemPromptWrapper } from '../core/systemPrompt.js';
import type { TaskRepository } from '../db/taskRepository.js';
import type { GliaMcpServer } from '../mcp/mcpServer.js';
import type { TaskExecutionContext, TaskExecutor } from '../types/phase1.js';
import {
  DEFAULT_COPILOT_KILL_GRACE_MS,
  GLIA_MCP_SERVER_NAME,
  redactSecrets,
  type HeadlessRunOutcome,
} from '../types/phase3.js';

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

export interface CopilotRunnerOptions {
  readonly copilotCliPath: string;
  readonly copilotCliTimeoutMs: number;
  readonly ownerUserId: string;
  readonly targetGuildId: string;
  readonly mcpServer: GliaMcpServer;
  readonly taskRepository: TaskRepository;
  readonly secretsToRedact: readonly string[];
  readonly processSpawner?: CopilotProcessSpawner;
  readonly cwd?: string;
  readonly killGraceMs?: number;
  readonly now?: () => number;
  readonly setTimeoutFn?: typeof setTimeout;
  readonly clearTimeoutFn?: typeof clearTimeout;
  readonly baseEnv?: NodeJS.ProcessEnv;
}

const MAX_STREAM_CAPTURE_BYTES = 64 * 1024;
const MAX_SUMMARY_CHARS = 1_000;

function defaultProcessSpawner(
  request: CopilotSpawnRequest,
): SpawnedCopilotProcess {
  const child = spawn(request.command, [...request.args], {
    env: request.env,
    cwd: request.cwd,
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: false,
  });

  const exitPromise = new Promise<{
    readonly code: number | null;
    readonly signal: NodeJS.Signals | null;
  }>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code, signal) => {
      resolve({ code, signal });
    });
  });

  return {
    pid: child.pid,
    stdout: child.stdout,
    stderr: child.stderr,
    exitPromise,
    kill: (sig) => child.kill(sig),
  };
}

export function buildSanitizedChildEnv(
  baseEnv: NodeJS.ProcessEnv,
  secretsToRedact: readonly string[],
): NodeJS.ProcessEnv {
  const trimmedSecrets = secretsToRedact
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  const sanitized: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(baseEnv)) {
    if (key === 'BOT_TOKEN' || key === 'USER_TOKEN') {
      continue;
    }
    if (value === undefined) {
      continue;
    }
    if (trimmedSecrets.some((sec) => value.includes(sec))) {
      continue;
    }
    sanitized[key] = value;
  }
  return sanitized;
}

class PausableTimer {
  private remainingMs: number;
  private startedAtMs: number | null = null;
  private handle: ReturnType<typeof setTimeout> | null = null;
  private paused = false;
  private cleared = false;

  constructor(
    durationMs: number,
    private readonly onTimeout: () => void,
    private readonly now: () => number,
    private readonly setTimeoutFn: typeof setTimeout,
    private readonly clearTimeoutFn: typeof clearTimeout,
  ) {
    this.remainingMs = durationMs;
  }

  start(): void {
    if (this.cleared || this.paused) return;
    this.startedAtMs = this.now();
    this.handle = this.setTimeoutFn(() => {
      this.handle = null;
      if (!this.cleared && !this.paused) {
        this.onTimeout();
      }
    }, Math.max(1, this.remainingMs));
  }

  pause(): void {
    if (this.cleared || this.paused) return;
    this.paused = true;
    if (this.handle !== null) {
      this.clearTimeoutFn(this.handle);
      this.handle = null;
    }
    if (this.startedAtMs !== null) {
      const elapsed = Math.max(0, this.now() - this.startedAtMs);
      this.remainingMs = Math.max(1, this.remainingMs - elapsed);
      this.startedAtMs = null;
    }
  }

  resume(): void {
    if (this.cleared || !this.paused) return;
    this.paused = false;
    this.start();
  }

  clear(): void {
    this.cleared = true;
    if (this.handle !== null) {
      this.clearTimeoutFn(this.handle);
      this.handle = null;
    }
  }
}

function captureStream(stream: Readable | null): { getText: () => string } {
  let bytes = 0;
  const chunks: Buffer[] = [];
  if (stream) {
    stream.on('data', (chunk: Buffer | string) => {
      if (bytes >= MAX_STREAM_CAPTURE_BYTES) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8');
      const remaining = MAX_STREAM_CAPTURE_BYTES - bytes;
      const slice = buf.byteLength > remaining ? buf.subarray(0, remaining) : buf;
      chunks.push(slice);
      bytes += slice.byteLength;
    });
  }
  return {
    getText: () => Buffer.concat(chunks).toString('utf8'),
  };
}

function truncateSummary(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length <= MAX_SUMMARY_CHARS) {
    return trimmed;
  }
  return `${trimmed.slice(0, MAX_SUMMARY_CHARS - 3)}...`;
}

export class CopilotRunner {
  private readonly copilotCliPath: string;
  private readonly copilotCliTimeoutMs: number;
  private readonly ownerUserId: string;
  private readonly targetGuildId: string;
  private readonly mcpServer: GliaMcpServer;
  private readonly taskRepository: TaskRepository;
  private readonly secretsToRedact: readonly string[];
  private readonly processSpawner: CopilotProcessSpawner;
  private readonly cwd?: string;
  private readonly killGraceMs: number;
  private readonly now: () => number;
  private readonly setTimeoutFn: typeof setTimeout;
  private readonly clearTimeoutFn: typeof clearTimeout;
  private readonly baseEnv?: NodeJS.ProcessEnv;

  constructor(options: CopilotRunnerOptions) {
    this.copilotCliPath = options.copilotCliPath;
    this.copilotCliTimeoutMs = options.copilotCliTimeoutMs;
    this.ownerUserId = options.ownerUserId;
    this.targetGuildId = options.targetGuildId;
    this.mcpServer = options.mcpServer;
    this.taskRepository = options.taskRepository;
    this.secretsToRedact = options.secretsToRedact;
    this.processSpawner = options.processSpawner ?? defaultProcessSpawner;
    this.cwd = options.cwd;
    this.killGraceMs = options.killGraceMs ?? DEFAULT_COPILOT_KILL_GRACE_MS;
    this.now = options.now ?? (() => Date.now());
    this.setTimeoutFn = options.setTimeoutFn ?? setTimeout;
    this.clearTimeoutFn = options.clearTimeoutFn ?? clearTimeout;
    this.baseEnv = options.baseEnv;
  }

  async run(context: TaskExecutionContext): Promise<HeadlessRunOutcome> {
    if (context.signal.aborted) {
      return {
        status: 'cancelled',
        summary: 'Task cancelled before assistant execution started.',
        entityRefs: [],
        ownerNotified: false,
        exitCode: null,
        timedOut: false,
      };
    }

    const latestTaskPointer = this.taskRepository.getLatestTaskPointer({
      excludeTaskId: context.task.id,
    });

    const wrapped = buildSystemPromptWrapper({
      ownerUserId: this.ownerUserId,
      targetGuildId: this.targetGuildId,
      taskPrompt: context.task.prompt,
      needApproval: context.task.needApproval,
      latestTaskPointer,
      sourceChannelId: context.task.sourceChannelId,
    });

    const bridge = await this.mcpServer.startLocalHttpBridge();
    let timedOut = false;
    let proc: SpawnedCopilotProcess | null = null;
    let killEscalationTimer: ReturnType<typeof setTimeout> | null = null;

    const terminateProcess = () => {
      if (!proc) return;
      try {
        proc.kill('SIGTERM');
      } catch {
        // ignore if already exited
      }
      if (killEscalationTimer === null) {
        killEscalationTimer = this.setTimeoutFn(() => {
          try {
            proc?.kill('SIGKILL');
          } catch {
            // ignore
          }
        }, this.killGraceMs);
      }
    };

    const timer = new PausableTimer(
      this.copilotCliTimeoutMs,
      () => {
        timedOut = true;
        terminateProcess();
      },
      this.now,
      this.setTimeoutFn,
      this.clearTimeoutFn,
    );

    const session = this.mcpServer.bindSession({
      executionContext: context,
      onOwnerWaitStart: () => timer.pause(),
      onOwnerWaitEnd: () => timer.resume(),
    });

    const onAbort = () => {
      terminateProcess();
    };
    context.signal.addEventListener('abort', onAbort, { once: true });

    let exitCode: number | null = null;
    let spawnError: Error | null = null;
    let stdoutCap: { getText: () => string } = { getText: () => '' };
    let stderrCap: { getText: () => string } = { getText: () => '' };

    try {
      const mcpConfigJson = JSON.stringify({
        mcpServers: {
          [GLIA_MCP_SERVER_NAME]: {
            type: 'http',
            url: bridge.url,
            headers: {
              [bridge.sessionHeaderName]: bridge.sessionToken,
            },
            tools: ['*'],
          },
        },
      });

      const args = [
        '-p',
        wrapped.combinedPrompt,
        '-s',
        '--stream',
        'off',
        '--no-color',
        '--no-ask-user',
        '--no-custom-instructions',
        '--no-auto-update',
        '--disable-builtin-mcps',
        '--additional-mcp-config',
        mcpConfigJson,
        `--allow-tool=${GLIA_MCP_SERVER_NAME}`,
      ];

      const env = buildSanitizedChildEnv(
        this.baseEnv ?? process.env,
        this.secretsToRedact,
      );

      timer.start();
      proc = this.processSpawner({
        command: this.copilotCliPath,
        args,
        env,
        cwd: this.cwd,
      });

      stdoutCap = captureStream(proc.stdout);
      stderrCap = captureStream(proc.stderr);

      const exit = await proc.exitPromise;
      exitCode = exit.code;
    } catch (error) {
      spawnError = error instanceof Error ? error : new Error(String(error));
    } finally {
      timer.clear();
      if (killEscalationTimer !== null) {
        this.clearTimeoutFn(killEscalationTimer);
        killEscalationTimer = null;
      }
      context.signal.removeEventListener('abort', onAbort);
    }

    const snapshot = session.getOutcomeSnapshot();
    session.close();
    await bridge.close();

    const cleanStdout = redactSecrets(stdoutCap.getText(), this.secretsToRedact).trim();
    const cleanStderr = redactSecrets(stderrCap.getText(), this.secretsToRedact).trim();

    if (context.signal.aborted) {
      return {
        status: 'cancelled',
        summary: 'Task cancelled.',
        entityRefs: snapshot.entityRefs,
        ownerNotified: snapshot.ownerNotified,
        exitCode,
        timedOut: false,
      };
    }

    if (timedOut) {
      return {
        status: 'failed',
        summary: truncateSummary(
          redactSecrets(
            `Copilot CLI timed out after ${this.copilotCliTimeoutMs} ms of active execution.`,
            this.secretsToRedact,
          ),
        ),
        entityRefs: snapshot.entityRefs,
        ownerNotified: snapshot.ownerNotified,
        exitCode,
        timedOut: true,
      };
    }

    if (spawnError) {
      return {
        status: 'failed',
        summary: truncateSummary(
          redactSecrets(`Copilot CLI spawn failed: ${spawnError.message}`, this.secretsToRedact),
        ),
        entityRefs: snapshot.entityRefs,
        ownerNotified: snapshot.ownerNotified,
        exitCode: null,
        timedOut: false,
      };
    }

    if (exitCode === 0) {
      return {
        status: 'completed',
        summary: truncateSummary(cleanStdout || 'Task completed.'),
        entityRefs: snapshot.entityRefs,
        ownerNotified: snapshot.ownerNotified,
        exitCode: 0,
        timedOut: false,
      };
    }

    const detail = cleanStderr || cleanStdout || `Copilot CLI exited with code ${exitCode ?? 'unknown'}.`;
    return {
      status: 'failed',
      summary: truncateSummary(detail),
      entityRefs: snapshot.entityRefs,
      ownerNotified: snapshot.ownerNotified,
      exitCode,
      timedOut: false,
    };
  }

  createTaskExecutor(): TaskExecutor {
    return async (context) => {
      const outcome = await this.run(context);
      return {
        status: outcome.status,
        summary: outcome.summary,
        entityRefs: outcome.entityRefs,
      };
    };
  }
}
