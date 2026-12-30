import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SingleGuildGuard } from '../../src/account/guildGuard.js';
import { OwnerDmSender } from '../../src/account/ownerDmSender.js';
import { PacingMiddleware } from '../../src/account/pacingMiddleware.js';
import { PlainTextGuard } from '../../src/account/plainTextGuard.js';
import {
  ServerActions,
  type ServerActionsTransport,
} from '../../src/account/serverActions.js';
import {
  CopilotRunner,
  buildSanitizedChildEnv,
  type CopilotSpawnRequest,
} from '../../src/agent/copilotRunner.js';
import { InteractionBus } from '../../src/core/interactionBus.js';
import { MemoryRepository } from '../../src/db/memoryRepository.js';
import { openDatabase, type SqliteDatabase } from '../../src/db/sqlite.js';
import { TaskRepository } from '../../src/db/taskRepository.js';
import { GliaMcpServer } from '../../src/mcp/mcpServer.js';
import type { TaskExecutionContext } from '../../src/types/phase1.js';

const OWNER_ID = '610106151060635649';
const TARGET_GUILD_ID = '1424000843795136645';
const BOT_TOKEN = 'secret-bot-token-aaa';
const USER_TOKEN = 'secret-user-token-bbb';

describe('CopilotRunner', () => {
  const openDbs: SqliteDatabase[] = [];
  const servers: GliaMcpServer[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      await servers.pop()?.close();
    }
    while (openDbs.length > 0) {
      openDbs.pop()?.close();
    }
  });

  function setupDeps() {
    const sqlite = openDatabase(':memory:');
    openDbs.push(sqlite);
    const memoryRepository = new MemoryRepository(sqlite.db);
    const taskRepository = new TaskRepository(sqlite.db);
    const pacing = new PacingMiddleware({ sleep: async () => {} });
    const interactionBus = new InteractionBus({ ownerUserId: OWNER_ID });

    const ownerDmSender = new OwnerDmSender({
      ownerUserId: OWNER_ID,
      pacingMiddleware: pacing,
      plainTextGuard: new PlainTextGuard(),
      transport: {
        assertReady: () => {},
        openOwnerDmChannel: async () => ({
          id: 'dm-1',
          send: async () => ({ id: 'm1' }),
        }),
      },
    });

    const serverActions = new ServerActions({
      guildGuard: new SingleGuildGuard(TARGET_GUILD_ID),
      pacingMiddleware: pacing,
      plainTextGuard: new PlainTextGuard(),
      transport: {} as ServerActionsTransport,
      assertReady: () => {},
    });

    const mcpServer = new GliaMcpServer({
      targetGuildId: TARGET_GUILD_ID,
      ownerUserId: OWNER_ID,
      serverActions,
      ownerDmSender,
      memoryRepository,
      taskRepository,
      secretsToRedact: [BOT_TOKEN, USER_TOKEN],
    });
    servers.push(mcpServer);

    return { taskRepository, mcpServer, interactionBus };
  }

  it('strips BOT_TOKEN and USER_TOKEN from child environment', () => {
    const env = buildSanitizedChildEnv(
      {
        PATH: '/usr/bin',
        BOT_TOKEN,
        USER_TOKEN,
        LEAKED: `prefix-${USER_TOKEN}-suffix`,
        SAFE: 'ok',
      },
      [BOT_TOKEN, USER_TOKEN],
    );
    expect(env.BOT_TOKEN).toBeUndefined();
    expect(env.USER_TOKEN).toBeUndefined();
    expect(env.LEAKED).toBeUndefined();
    expect(env.SAFE).toBe('ok');
  });

  it('injects mandatory prompt wrapper, wires loopback MCP config, and redacts stdout secrets', async () => {
    const { taskRepository, mcpServer, interactionBus } = setupDeps();
    let capturedReq: CopilotSpawnRequest | null = null;

    const runner = new CopilotRunner({
      copilotCliPath: 'copilot',
      copilotCliTimeoutMs: 10_000,
      ownerUserId: OWNER_ID,
      targetGuildId: TARGET_GUILD_ID,
      mcpServer,
      taskRepository,
      secretsToRedact: [BOT_TOKEN, USER_TOKEN],
      baseEnv: { PATH: '/usr/bin', BOT_TOKEN, USER_TOKEN },
      processSpawner: (req) => {
        capturedReq = req;
        const stdout = new PassThrough();
        const stderr = new PassThrough();
        stdout.end(`Done! Debug token=${USER_TOKEN}`);
        stderr.end();
        return {
          pid: 1234,
          stdout,
          stderr,
          exitPromise: Promise.resolve({ code: 0, signal: null }),
          kill: () => true,
        };
      },
    });

    const controller = new AbortController();
    const ctx: TaskExecutionContext = {
      task: {
        id: 1,
        prompt: 'قولهم يوما سعيدا',
        needApproval: false,
        sourceChannelId: null,
        status: 'running',
        summary: null,
        entityRefs: [],
        createdAt: new Date().toISOString(),
        completedAt: null,
      },
      signal: controller.signal,
      waitForOwner: (p) =>
        interactionBus.waitForOwnerReply({ taskId: 1, ...p, signal: controller.signal }),
    };

    const outcome = await runner.run(ctx);
    expect(outcome.status).toBe('completed');
    expect(outcome.summary).not.toContain(USER_TOKEN);
    expect(outcome.summary).toContain('[REDACTED]');

    expect(capturedReq).not.toBeNull();
    expect(capturedReq!.env.BOT_TOKEN).toBeUndefined();
    expect(capturedReq!.env.USER_TOKEN).toBeUndefined();
    expect(capturedReq!.args).toContain('--disable-builtin-mcps');
    expect(capturedReq!.args).toContain('--allow-tool=glia');

    const promptArgIdx = capturedReq!.args.indexOf('-p');
    const combinedPrompt = capturedReq!.args[promptArgIdx + 1]!;
    expect(combinedPrompt).toContain(TARGET_GUILD_ID);
    expect(combinedPrompt).toContain(`<@${OWNER_ID}>`);
    expect(combinedPrompt).toContain('Have a great day!');
  });

  it('handles timeout termination and AbortSignal cancellation cleanly', async () => {
    const { taskRepository, mcpServer, interactionBus } = setupDeps();
    const kills: Array<NodeJS.Signals | undefined> = [];

    const runner = new CopilotRunner({
      copilotCliPath: 'copilot',
      copilotCliTimeoutMs: 40,
      killGraceMs: 20,
      ownerUserId: OWNER_ID,
      targetGuildId: TARGET_GUILD_ID,
      mcpServer,
      taskRepository,
      secretsToRedact: [BOT_TOKEN, USER_TOKEN],
      processSpawner: () => {
        let resolveExit!: (v: { code: number | null; signal: NodeJS.Signals | null }) => void;
        const exitPromise = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(
          (r) => {
            resolveExit = r;
          },
        );
        return {
          pid: 555,
          stdout: new PassThrough(),
          stderr: new PassThrough(),
          exitPromise,
          kill: vi.fn((sig?: NodeJS.Signals) => {
            kills.push(sig);
            resolveExit({ code: null, signal: sig ?? 'SIGTERM' });
            return true;
          }),
        };
      },
    });

    const c1 = new AbortController();
    const timeoutOutcome = await runner.run({
      task: {
        id: 2,
        prompt: 'slow task',
        needApproval: false,
        sourceChannelId: null,
        status: 'running',
        summary: null,
        entityRefs: [],
        createdAt: new Date().toISOString(),
        completedAt: null,
      },
      signal: c1.signal,
      waitForOwner: (p) => interactionBus.waitForOwnerReply({ taskId: 2, ...p }),
    });

    expect(timeoutOutcome.status).toBe('failed');
    expect(timeoutOutcome.timedOut).toBe(true);
    expect(kills).toContain('SIGTERM');

    const c2 = new AbortController();
    c2.abort();
    const preAborted = await runner.run({
      task: {
        id: 3,
        prompt: 'already cancelled',
        needApproval: false,
        sourceChannelId: null,
        status: 'running',
        summary: null,
        entityRefs: [],
        createdAt: new Date().toISOString(),
        completedAt: null,
      },
      signal: c2.signal,
      waitForOwner: (p) => interactionBus.waitForOwnerReply({ taskId: 3, ...p }),
    });
    expect(preAborted.status).toBe('cancelled');
  });
});
