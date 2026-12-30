import { afterEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { SingleGuildGuard } from '../../src/account/guildGuard.js';
import { OwnerDmSender } from '../../src/account/ownerDmSender.js';
import { PacingMiddleware } from '../../src/account/pacingMiddleware.js';
import { PlainTextGuard } from '../../src/account/plainTextGuard.js';
import {
  ServerActions,
  type ServerActionsTransport,
} from '../../src/account/serverActions.js';
import { InteractionBus } from '../../src/core/interactionBus.js';
import { MemoryRepository } from '../../src/db/memoryRepository.js';
import { openDatabase, type SqliteDatabase } from '../../src/db/sqlite.js';
import { TaskRepository } from '../../src/db/taskRepository.js';
import { GliaMcpServer } from '../../src/mcp/mcpServer.js';
import type { TaskExecutionContext } from '../../src/types/phase1.js';

const OWNER_ID = '610106151060635649';
const TARGET_GUILD_ID = '1424000843795136645';
const FOREIGN_GUILD_ID = '999999999999999999';
const CHANNEL_ID = '1424000843795136700';
const MESSAGE_ID = '1424000843795136800';
const SECRET_USER_TOKEN = 'secret-user-token-mcp-test';

function parseToolEnvelope(result: { content?: unknown }): {
  ok: boolean;
  data?: Record<string, unknown>;
  error?: { name: string; code?: string; message: string };
} {
  const arr = result.content as Array<{ type: string; text: string }>;
  return JSON.parse(arr[0]!.text);
}

describe('GliaMcpServer integration', () => {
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

  async function setupHarness() {
    const sqlite = openDatabase(':memory:');
    openDbs.push(sqlite);
    const memoryRepository = new MemoryRepository(sqlite.db);
    const taskRepository = new TaskRepository(sqlite.db);
    const pacing = new PacingMiddleware({ sleep: async () => {} });
    const guildGuard = new SingleGuildGuard(TARGET_GUILD_ID);
    const plainTextGuard = new PlainTextGuard();
    const interactionBus = new InteractionBus({ ownerUserId: OWNER_ID, defaultTimeoutMs: 5_000 });

    const sentDms: string[] = [];
    const ownerDmSender = new OwnerDmSender({
      ownerUserId: OWNER_ID,
      pacingMiddleware: pacing,
      plainTextGuard,
      transport: {
        assertReady: () => {},
        openOwnerDmChannel: async () => ({
          id: 'dm-owner',
          send: async (payload) => {
            sentDms.push(payload.content ?? '');
            return { id: `dm-${sentDms.length}` };
          },
        }),
      },
    });

    const sentServerMessages: string[] = [];
    const transport: ServerActionsTransport = {
      resolveChannelGuild: vi.fn(async (chId: string) => ({
        id: chId,
        guildId: TARGET_GUILD_ID,
        type: 'GUILD_TEXT',
      })),
      listChannels: vi.fn(async () => [
        {
          id: CHANNEL_ID,
          name: 'ticket-001',
          type: 'GUILD_TEXT',
          parentId: null,
          parentName: null,
          archived: false,
          locked: false,
          url: `https://discord.com/channels/${TARGET_GUILD_ID}/${CHANNEL_ID}`,
        },
      ]),
      readMessages: vi.fn(async () => []),
      searchMessages: vi.fn(async () => ({ totalMatched: 0, messages: [] })),
      getChannelInfo: vi.fn(async () => null),
      getMemberInfo: vi.fn(async () => null),
      sendMessage: vi.fn(async (_g, _c, payload) => {
        sentServerMessages.push(payload.content ?? '');
        return { id: MESSAGE_ID };
      }),
      replyMessage: vi.fn(async () => ({ id: MESSAGE_ID })),
      editMessage: vi.fn(async () => ({ id: MESSAGE_ID, editedAt: new Date().toISOString() })),
      deleteMessage: vi.fn(async () => {}),
      addReaction: vi.fn(async () => {}),
      getMessageComponents: vi.fn(async () => []),
      clickButton: vi.fn(async () => {}),
      selectMenu: vi.fn(async () => {}),
      sendSlashCommand: vi.fn(async () => {}),
      manageChannel: vi.fn(async () => ({
        action: 'rename' as const,
        guildId: TARGET_GUILD_ID,
        channelId: CHANNEL_ID,
        name: 'closed',
        parentId: null,
        archived: false,
        locked: false,
        deleted: false,
        url: `https://discord.com/channels/${TARGET_GUILD_ID}/${CHANNEL_ID}`,
      })),
      manageRoles: vi.fn(async () => {}),
    };

    const serverActions = new ServerActions({
      guildGuard,
      pacingMiddleware: pacing,
      plainTextGuard,
      transport,
      assertReady: () => {},
      secretsToRedact: [SECRET_USER_TOKEN],
    });

    const mcpServer = new GliaMcpServer({
      targetGuildId: TARGET_GUILD_ID,
      ownerUserId: OWNER_ID,
      serverActions,
      ownerDmSender,
      memoryRepository,
      taskRepository,
      secretsToRedact: [SECRET_USER_TOKEN],
    });
    servers.push(mcpServer);

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await mcpServer.connectTransport(serverTransport);

    const client = new Client({ name: 'test-client', version: '1.0.0' });
    await client.connect(clientTransport);

    return {
      mcpServer,
      client,
      memoryRepository,
      taskRepository,
      interactionBus,
      sentDms,
      sentServerMessages,
      transport,
    };
  }

  it('registers all 23 tools with Single-Guild & Dual-Language descriptions', async () => {
    const { client } = await setupHarness();
    const { tools } = await client.listTools();

    expect(tools).toHaveLength(23);
    const serverTools = tools.filter((t) => t.name.startsWith('server_'));
    expect(serverTools).toHaveLength(15);
    for (const tool of serverTools) {
      expect(tool.description).toContain(TARGET_GUILD_ID);
      expect(tool.description).toContain('English');
    }
  });

  it('enforces structural need-approval gate, dual-DM ask_owner unlock, and automatic entityRefs collection', async () => {
    const { mcpServer, client, interactionBus, sentDms, sentServerMessages } =
      await setupHarness();

    const controller = new AbortController();
    const ctx: TaskExecutionContext = {
      task: {
        id: 1,
        prompt: 'close ticket',
        needApproval: true,
        sourceChannelId: null,
        status: 'running',
        summary: null,
        entityRefs: [],
        createdAt: new Date().toISOString(),
        completedAt: null,
      },
      signal: controller.signal,
      waitForOwner: (params) =>
        interactionBus.waitForOwnerReply({
          taskId: 1,
          mode: params.mode,
          prompt: params.prompt,
          timeoutMs: params.timeoutMs,
          signal: controller.signal,
        }),
    };

    const session = mcpServer.bindSession({ executionContext: ctx });

    // Read-only allowed before approval
    const listRes = await client.callTool({ name: 'server_list_channels', arguments: {} });
    expect(listRes.isError).toBe(false);

    // Mutating blocked before approval
    const blockedRes = await client.callTool({
      name: 'server_send_message',
      arguments: { channelId: CHANNEL_ID, content: 'Have a great day!' },
    });
    expect(blockedRes.isError).toBe(true);
    expect(parseToolEnvelope(blockedRes).error?.code).toBe('approval_required');
    expect(sentServerMessages).toHaveLength(0);

    // Clarifying ask_owner (default mode) does NOT unlock approval gate
    const qPromise = client.callTool({
      name: 'ask_owner',
      arguments: { question: 'أي قسم؟' },
    });
    await vi.waitFor(() => expect(interactionBus.hasPending()).toBe(true));
    interactionBus.handleOwnerMessage({
      senderId: OWNER_ID,
      text: 'قسم التذاكر',
      source: 'bot_dm',
    });
    const qRes = await qPromise;
    expect(qRes.isError).toBe(false);
    expect(parseToolEnvelope(qRes).data?.approvalUnlocked).toBe(false);

    // Still blocked until mode="need-approval"
    const stillBlocked = await client.callTool({
      name: 'server_send_message',
      arguments: { channelId: CHANNEL_ID, content: 'Have a great day!' },
    });
    expect(stillBlocked.isError).toBe(true);

    // Explicit mode="need-approval" unlocked via User Account DM reply
    const approvePromise = client.callTool({
      name: 'ask_owner',
      arguments: { question: 'خطة الإغلاق...', mode: 'need-approval' },
    });
    await vi.waitFor(() => expect(interactionBus.hasPending()).toBe(true));
    interactionBus.handleOwnerMessage({
      senderId: OWNER_ID,
      text: 'اعتمد',
      source: 'user_dm',
    });
    const approveRes = await approvePromise;
    expect(approveRes.isError).toBe(false);
    expect(parseToolEnvelope(approveRes).data?.approvalUnlocked).toBe(true);

    // Now mutating succeeds!
    const sendRes = await client.callTool({
      name: 'server_send_message',
      arguments: { channelId: CHANNEL_ID, content: 'Have a great day!' },
    });
    expect(sendRes.isError).toBe(false);
    expect(sentServerMessages).toEqual(['Have a great day!']);
    expect(sentDms).toHaveLength(2);

    const snap = session.getOutcomeSnapshot();
    expect(snap.ownerNotified).toBe(true);
    expect(snap.approvalState).toBe('approved');
    expect(snap.entityRefs.some((r) => r.type === 'channel' && r.id === CHANNEL_ID)).toBe(true);
    expect(snap.entityRefs.some((r) => r.type === 'message' && r.id === MESSAGE_ID)).toBe(true);

    session.close();

    // Closed session rejects subsequent tool calls
    const afterClose = await client.callTool({ name: 'server_list_channels', arguments: {} });
    expect(afterClose.isError).toBe(true);
    expect(parseToolEnvelope(afterClose).error?.code).toBe('no_active_session');
  });

  it('latches approval gate permanently blocked on cancel and enforces memory, context, and loopback auth', async () => {
    const { mcpServer, client, interactionBus, taskRepository } = await setupHarness();

    const prevTask = taskRepository.create({ prompt: 'Old ticket run' });
    taskRepository.transitionStatus(prevTask.id, 'running');
    taskRepository.transitionStatus(prevTask.id, 'completed', {
      summary: 'Closed 2 tickets',
    });

    const controller = new AbortController();
    const session = mcpServer.bindSession({
      executionContext: {
        task: {
          id: 99,
          prompt: 'new task',
          needApproval: true,
          sourceChannelId: null,
          status: 'running',
          summary: null,
          entityRefs: [],
          createdAt: new Date().toISOString(),
          completedAt: null,
        },
        signal: controller.signal,
        waitForOwner: (params) =>
          interactionBus.waitForOwnerReply({
            taskId: 99,
            mode: params.mode,
            prompt: params.prompt,
            signal: controller.signal,
          }),
      },
    });

    // Memory tools upsert & search
    const save1 = await client.callTool({
      name: 'memory_save',
      arguments: { key: 'ticket_cat', category: 'entity_id', content: '111' },
    });
    expect(save1.isError).toBe(false);

    const searchMem = await client.callTool({
      name: 'memory_search',
      arguments: { query: 'ticket_cat' },
    });
    expect(parseToolEnvelope(searchMem).data?.count).toBe(1);

    // Context tools
    const ctxRes = await client.callTool({
      name: 'get_recent_task_context',
      arguments: {},
    });
    expect(parseToolEnvelope(ctxRes).data?.found).toBe(true);

    // Foreign guild blocked
    const foreignRes = await client.callTool({
      name: 'server_list_channels',
      arguments: { guildId: FOREIGN_GUILD_ID },
    });
    expect(foreignRes.isError).toBe(true);

    // Owner cancels approval -> permanently blocked
    const p = client.callTool({
      name: 'ask_owner',
      arguments: { question: 'Approve?', mode: 'need-approval' },
    });
    await vi.waitFor(() => expect(interactionBus.hasPending()).toBe(true));
    interactionBus.handleOwnerMessage({
      senderId: OWNER_ID,
      text: 'الغ',
      source: 'user_dm',
    });
    await p;

    const blockedMut = await client.callTool({
      name: 'server_send_message',
      arguments: { channelId: CHANNEL_ID, content: 'hi' },
    });
    expect(blockedMut.isError).toBe(true);
    expect(parseToolEnvelope(blockedMut).error?.code).toBe('approval_blocked');

    // Local HTTP bridge rejects unauthorized requests with 401 and wrong path with 404
    const bridge = await mcpServer.startLocalHttpBridge();
    expect(bridge.url.startsWith('http://127.0.0.1:')).toBe(true);
    const res401 = await fetch(bridge.url, { method: 'POST' });
    expect(res401.status).toBe(401);
    const res404 = await fetch(bridge.url.replace('/mcp', '/other'), { method: 'POST' });
    expect(res404.status).toBe(404);

    await bridge.close();
    session.close();
  });
});
