import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ApplicationIntegrationType,
  InteractionContextType,
} from 'discord.js';
import { SingleGuildGuard } from '../../src/account/guildGuard.js';
import { handleAgentCommand } from '../../src/bot/commands/agentCommand.js';
import { handleCancelCommand } from '../../src/bot/commands/cancelCommand.js';
import { handleMemoryCommand } from '../../src/bot/commands/memoryCommand.js';
import { handleStatusCommand } from '../../src/bot/commands/statusCommand.js';
import {
  buildWatchButtonCustomId,
  handleWatchButtonInteraction,
  handleWatchCommand,
  parseWatchButtonCustomId,
  renderWatchListView,
} from '../../src/bot/commands/watchCommand.js';
import {
  buildSlashCommandDefinitions,
  registerGlobalCommands,
} from '../../src/bot/registerCommands.js';
import { InteractionBus } from '../../src/core/interactionBus.js';
import { TaskQueue } from '../../src/core/taskQueue.js';
import { MemoryRepository } from '../../src/db/memoryRepository.js';
import { openDatabase, type SqliteDatabase } from '../../src/db/sqlite.js';
import { TaskRepository } from '../../src/db/taskRepository.js';
import { WatcherRepository } from '../../src/db/watcherRepository.js';
import type {
  BotButtonInteraction,
  BotCommandContext,
  BotEphemeralReplyPayload,
  BotSlashCommandInteraction,
} from '../../src/types/phase4.js';

const OWNER_ID = '610106151060635649';
const OTHER_ID = '999999999999999999';
const TARGET_GUILD_ID = '1424000843795136645';
const FOREIGN_GUILD_ID = '222222222222222222';
const CHANNEL_ID = '1424000843795136700';

describe('Bot slash commands & registration', () => {
  const openDbs: SqliteDatabase[] = [];

  afterEach(() => {
    while (openDbs.length > 0) {
      openDbs.pop()?.close();
    }
  });

  function setupContext() {
    const sqlite = openDatabase(':memory:');
    openDbs.push(sqlite);
    const memoryRepository = new MemoryRepository(sqlite.db);
    const taskRepository = new TaskRepository(sqlite.db);
    const watcherRepository = new WatcherRepository(sqlite.db);
    const interactionBus = new InteractionBus({ ownerUserId: OWNER_ID });
    const taskQueue = new TaskQueue({
      taskRepository,
      interactionBus,
      executor: async ({ signal }) => {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 100);
          signal.addEventListener('abort', () => {
            clearTimeout(timer);
            resolve();
          });
        });
        return { summary: 'ok' };
      },
    });

    const ctx: BotCommandContext = {
      ownerUserId: OWNER_ID,
      targetGuildId: TARGET_GUILD_ID,
      guildGuard: new SingleGuildGuard(TARGET_GUILD_ID),
      taskQueue,
      interactionBus,
      memoryRepository,
      watcherRepository,
      getUserAccountReadiness: () => ({
        state: 'ready',
        isReady: true,
        selfUserId: '111111111111111111',
        targetGuildId: TARGET_GUILD_ID,
        ownerUserId: OWNER_ID,
      }),
      isShuttingDown: () => false,
    };

    return { ctx, taskRepository, memoryRepository, watcherRepository, taskQueue };
  }

  function makeSlash(overrides: Partial<BotSlashCommandInteraction> & {
    strings?: Record<string, string | null>;
    booleans?: Record<string, boolean | null>;
    integers?: Record<string, number | null>;
    subcommand?: string | null;
  }) {
    const replies: BotEphemeralReplyPayload[] = [];
    const interaction: BotSlashCommandInteraction = {
      commandName: overrides.commandName ?? 'agent',
      userId: overrides.userId ?? OWNER_ID,
      guildId: overrides.guildId ?? TARGET_GUILD_ID,
      channelId: overrides.channelId ?? CHANNEL_ID,
      getSubcommand: () => overrides.subcommand ?? null,
      getStringOption: (name) => overrides.strings?.[name] ?? null,
      getBooleanOption: (name) => overrides.booleans?.[name] ?? null,
      getIntegerOption: (name) => overrides.integers?.[name] ?? null,
      replyEphemeral: vi.fn(async (payload) => {
        replies.push(payload);
      }),
    };
    return { interaction, replies };
  }

  it('builds all 5 User-Install global commands with Guild/BotDM/PrivateChannel contexts', async () => {
    const defs = buildSlashCommandDefinitions();
    expect(defs).toHaveLength(5);
    expect(defs.map((d) => d.name).sort()).toEqual([
      'agent',
      'cancel',
      'memory',
      'status',
      'watch',
    ]);

    for (const def of defs) {
      expect(def.integration_types).toEqual([ApplicationIntegrationType.UserInstall]);
      expect(def.contexts).toEqual([
        InteractionContextType.Guild,
        InteractionContextType.BotDM,
        InteractionContextType.PrivateChannel,
      ]);
    }

    const putGlobalCommands = vi.fn(async (_id, cmds) =>
      cmds.map((c: { name: string }) => ({ name: c.name })),
    );
    const res = await registerGlobalCommands({
      botToken: 'bot-token-test',
      botClientId: '123456789012345678',
      transport: { putGlobalCommands },
    });
    expect(res.registeredCount).toBe(5);
    expect(putGlobalCommands).toHaveBeenCalledTimes(1);
  });

  it('/agent enforces Owner lock, captures sourceChannelId strictly inside TARGET_GUILD_ID, and omits in foreign guilds', async () => {
    const { ctx, taskRepository, taskQueue } = setupContext();

    // Unauthorized rejected ephemerally
    const unauth = makeSlash({
      commandName: 'agent',
      userId: OTHER_ID,
      strings: { prompt: 'hack' },
    });
    await handleAgentCommand(unauth.interaction, ctx);
    expect(unauth.replies[0]?.content).toContain('للمالك فقط');
    expect(taskQueue.getSnapshot().queuedCount).toBe(0);

    // Inside TARGET_GUILD_ID captures channelId
    const inTarget = makeSlash({
      commandName: 'agent',
      guildId: TARGET_GUILD_ID,
      channelId: CHANNEL_ID,
      strings: { prompt: 'اقرأ آخر 10 رسائل هنا' },
      booleans: { 'need-approval': true },
    });
    await handleAgentCommand(inTarget.interaction, ctx);
    const t1 = taskRepository.getById(1);
    expect(t1?.sourceChannelId).toBe(CHANNEL_ID);
    expect(t1?.needApproval).toBe(true);

    // In foreign guild omits sourceChannelId
    const inForeign = makeSlash({
      commandName: 'agent',
      guildId: FOREIGN_GUILD_ID,
      channelId: CHANNEL_ID,
      strings: { prompt: 'شوف التذاكر' },
    });
    await handleAgentCommand(inForeign.interaction, ctx);
    const t2 = taskRepository.getById(2);
    expect(t2?.sourceChannelId).toBeNull();
    expect(t2?.needApproval).toBe(false);

    await taskQueue.shutdown();
  });

  it('/watch creates rules, renders <=5 interactive rows with >5 summary, and toggles/deletes via buttons', async () => {
    const { ctx, watcherRepository, taskQueue } = setupContext();

    for (let i = 1; i <= 6; i += 1) {
      const add = makeSlash({
        commandName: 'watch',
        strings: { rule: `rule ${i}` },
      });
      await handleWatchCommand(add.interaction, ctx);
    }

    const list = makeSlash({ commandName: 'watch' });
    await handleWatchCommand(list.interaction, ctx);
    expect(list.replies[0]?.components).toHaveLength(5);
    expect(list.replies[0]?.content).toContain('6');
    expect(list.replies[0]!.content.length).toBeLessThanOrEqual(2000);

    expect(parseWatchButtonCustomId(buildWatchButtonCustomId('toggle', 1))).toEqual({
      action: 'toggle',
      watcherId: 1,
    });

    const updates: BotEphemeralReplyPayload[] = [];
    const btn: BotButtonInteraction = {
      customId: buildWatchButtonCustomId('toggle', 1),
      userId: OWNER_ID,
      guildId: TARGET_GUILD_ID,
      channelId: CHANNEL_ID,
      replyEphemeral: vi.fn(async () => {}),
      updateEphemeral: vi.fn(async (p) => {
        updates.push(p);
      }),
    };

    await handleWatchButtonInteraction(btn, ctx);
    expect(watcherRepository.getById(1)?.isActive).toBe(false);
    expect(updates).toHaveLength(1);

    const delBtn: BotButtonInteraction = {
      ...btn,
      customId: buildWatchButtonCustomId('delete', 1),
    };
    await handleWatchButtonInteraction(delBtn, ctx);
    expect(watcherRepository.getById(1)).toBeNull();

    const emptyView = renderWatchListView([]);
    expect(emptyView.components).toEqual([]);

    await taskQueue.shutdown();
  });

  it('/status, /cancel, and /memory list|forget respond ephemerally in Arabic', async () => {
    const { ctx, memoryRepository, taskQueue } = setupContext();

    const status = makeSlash({ commandName: 'status' });
    await handleStatusCommand(status.interaction, ctx);
    expect(status.replies[0]?.content.length).toBeGreaterThan(0);

    const cancelIdle = makeSlash({ commandName: 'cancel' });
    await handleCancelCommand(cancelIdle.interaction, ctx);
    expect(cancelIdle.replies[0]?.content.length).toBeGreaterThan(0);

    const mem = memoryRepository.save({
      key: 'tickets_cat',
      category: 'entity_id',
      content: '1424000843795136700',
    });

    const memList = makeSlash({ commandName: 'memory', subcommand: 'list' });
    await handleMemoryCommand(memList.interaction, ctx);
    expect(memList.replies[0]?.content).toContain('tickets_cat');

    const memForget = makeSlash({
      commandName: 'memory',
      subcommand: 'forget',
      integers: { id: mem.id },
    });
    await handleMemoryCommand(memForget.interaction, ctx);
    expect(memoryRepository.getById(mem.id)).toBeNull();

    await taskQueue.shutdown();
  });
});
