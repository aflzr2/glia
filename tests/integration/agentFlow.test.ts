import {
  ApplicationIntegrationType,
  InteractionContextType,
} from 'discord.js';
import { afterEach, describe, expect, it } from 'vitest';
import {
  BOT_TOKEN,
  createIntegrationHarness,
  assertPlainTextOwnerPayload,
  FOREIGN_CHANNEL_ID,
  FOREIGN_GUILD_ID,
  OWNER_ID,
  OTHER_ID,
  SUPPORT_CHANNEL_ID,
  TARGET_GUILD_ID,
  USER_TOKEN,
  waitForCondition,
  type IntegrationHarness,
} from './support.js';

describe('Glia end-to-end agent flows', () => {
  let harness: IntegrationHarness | null = null;

  afterEach(async () => {
    if (harness) {
      await harness.shutdown();
      harness = null;
    }
  });

  it(
    'runs /agent end-to-end with Ephemeral ack, dual-language prompt, ask_owner teaching, memory persistence and reuse',
    async () => {
      const h = createIntegrationHarness();
      harness = h;

      h.enqueueScript(async ({ prompt, callTool, request }) => {
        expect(prompt).toContain(TARGET_GUILD_ID);
        expect(prompt).toContain(`Owner User ID: ${OWNER_ID}`);
        expect(prompt).toContain(`<@${OWNER_ID}>`);
        expect(prompt).toContain('ALWAYS write natural casual English');
        expect(prompt).toContain('ALWAYS write Arabic plain text');
        expect(prompt).toContain('NEVER post AI summaries');
        expect(prompt).toContain('needApproval is false');
        expect(prompt).toContain(`sourceChannelId: ${SUPPORT_CHANNEL_ID}`);
        expect(prompt).not.toContain(BOT_TOKEN);
        expect(prompt).not.toContain(USER_TOKEN);
        expect(request.env.BOT_TOKEN).toBeUndefined();
        expect(request.env.USER_TOKEN).toBeUndefined();

        const searchBefore = await callTool('memory_search', {
          query: 'ticket_category',
        });
        expect(searchBefore.isError).toBe(false);
        expect(searchBefore.envelope.ok).toBe(true);
        expect(searchBefore.envelope.data).toMatchObject({ count: 0 });

        const ask = await callTool('ask_owner', {
          question: 'ما هو معرف فئة التذاكر؟',
        });
        expect(ask.isError).toBe(false);
        const askData = ask.envelope.data as {
          outcome: {
            status: string;
            replyText?: string;
            source?: string;
          };
          approvalUnlocked: boolean;
        };
        expect(askData.outcome.status).toBe('replied');
        expect(askData.outcome.replyText).toBe(SUPPORT_CHANNEL_ID);
        expect(askData.outcome.source).toBe('bot_dm');
        expect(askData.approvalUnlocked).toBe(false);

        const save = await callTool('memory_save', {
          key: 'ticket_category',
          category: 'entity_id',
          content: askData.outcome.replyText,
        });
        expect(save.isError).toBe(false);

        const foreign = await callTool('server_list_channels', {
          guildId: FOREIGN_GUILD_ID,
        });
        expect(foreign.isError).toBe(true);
        expect(foreign.envelope.ok).toBe(false);

        const listed = await callTool('server_list_channels', {});
        expect(listed.isError).toBe(false);
        expect(listed.envelope.data).toMatchObject({ guildId: TARGET_GUILD_ID });

        const sent = await callTool('server_send_message', {
          channelId: SUPPORT_CHANNEL_ID,
          content: 'Have a great day!',
        });
        expect(sent.isError).toBe(false);

        const dm = await callTool('dm_owner', {
          message: `تم إرسال التحية إلى قناة الدعم.\nhttps://discord.com/channels/${TARGET_GUILD_ID}/${SUPPORT_CHANNEL_ID}`,
        });
        expect(dm.isError).toBe(false);

        return { exitCode: 0, stdout: 'Completed first task' };
      });

      await h.runtime.start();
      expect(h.runtime.getState()).toBe('running');

      expect(h.registeredCommands).toHaveLength(5);
      expect(h.registeredCommands.map((c) => c.name).sort()).toEqual([
        'agent',
        'cancel',
        'memory',
        'status',
        'watch',
      ]);
      for (const command of h.registeredCommands) {
        expect(command.integration_types).toEqual([
          ApplicationIntegrationType.UserInstall,
        ]);
        expect(command.contexts).toEqual([
          InteractionContextType.Guild,
          InteractionContextType.BotDM,
          InteractionContextType.PrivateChannel,
        ]);
      }

      h.emitSlash({
        commandName: 'agent',
        strings: { prompt: 'قولهم يوما سعيدا' },
      });
      await waitForCondition(() => h.ephemeralReplies.length === 1);
      expect(h.ephemeralReplies[0]?.kind).toBe('slash');
      expect(h.ephemeralReplies[0]?.payload.content).toContain('#1');

      await waitForCondition(() => h.ownerDmPayloads.length === 1);
      await waitForCondition(() => h.runtime.interactionBus.hasPending());
      expect(h.runtime.taskRepository.getById(1)).toMatchObject({
        status: 'waiting_owner',
        sourceChannelId: SUPPORT_CHANNEL_ID,
        needApproval: false,
      });
      assertPlainTextOwnerPayload(h.ownerDmPayloads[0]!.payload);
      expect(h.ownerDmPayloads[0]!.recipientUserId).toBe(OWNER_ID);
      expect(h.ownerDmPayloads[0]!.payload.content).toContain('معرف فئة التذاكر');

      h.emitBotDm({ content: SUPPORT_CHANNEL_ID });
      await waitForCondition(() => h.botDmReplies.length === 1);
      expect(h.botDmReplies[0]).toContain('#1');

      await waitForCondition(
        () => h.runtime.taskRepository.getById(1)?.status === 'completed',
      );
      await h.runtime.taskQueue.whenIdle();

      expect(h.runtime.taskRepository.getById(1)).toMatchObject({
        status: 'completed',
        sourceChannelId: SUPPORT_CHANNEL_ID,
        needApproval: false,
      });
      expect(h.runtime.memoryRepository.search('ticket_category')).toHaveLength(1);
      expect(h.sentServerMessages).toEqual([
        {
          guildId: TARGET_GUILD_ID,
          channelId: SUPPORT_CHANNEL_ID,
          content: 'Have a great day!',
        },
      ]);
      expect(h.ownerDmPayloads).toHaveLength(2);
      assertPlainTextOwnerPayload(h.ownerDmPayloads[1]!.payload);
      expect(h.ownerDmPayloads[1]!.payload.content).toContain(
        `https://discord.com/channels/${TARGET_GUILD_ID}/${SUPPORT_CHANNEL_ID}`,
      );

      // Second run must reuse the persisted memory without ask_owner.
      h.enqueueScript(async ({ prompt, callTool }) => {
        expect(prompt).toContain('Latest completed task pointer: #1');
        const searchReuse = await callTool('memory_search', {
          query: 'ticket_category',
        });
        expect(searchReuse.isError).toBe(false);
        const data = searchReuse.envelope.data as {
          count: number;
          memories: Array<{ content: string }>;
        };
        expect(data.count).toBe(1);
        expect(data.memories[0]?.content).toBe(SUPPORT_CHANNEL_ID);

        const sent = await callTool('server_send_message', {
          channelId: SUPPORT_CHANNEL_ID,
          content: 'Have a great day!',
        });
        expect(sent.isError).toBe(false);

        const dm = await callTool('dm_owner', {
          message: 'تم إرسال التحية مرة أخرى.',
        });
        expect(dm.isError).toBe(false);
        return { exitCode: 0, stdout: 'Completed second task' };
      });

      const ownerDmCountBeforeSecond = h.ownerDmPayloads.length;
      h.emitSlash({
        commandName: 'agent',
        strings: { prompt: 'شوف التذاكر وقولهم يوما سعيدا' },
      });
      await waitForCondition(() => h.ephemeralReplies.length === 2);
      await waitForCondition(
        () => h.runtime.taskRepository.getById(2) !== null,
      );
      await h.runtime.taskQueue.whenIdle();

      expect(h.runtime.taskRepository.getById(2)?.status).toBe('completed');
      expect(h.runtime.interactionBus.hasPending()).toBe(false);
      expect(h.ownerDmPayloads).toHaveLength(ownerDmCountBeforeSecond + 1);
      expect(h.ownerDmPayloads[h.ownerDmPayloads.length - 1]!.payload.content).toContain(
        'التحية',
      );
      expect(h.sentServerMessages).toHaveLength(2);
      expect(h.sentServerMessages.every((m) => m.guildId === TARGET_GUILD_ID)).toBe(
        true,
      );
      expect(h.spawnRequests).toHaveLength(2);
      expect(h.spawnRequests.every((r) => r.env.BOT_TOKEN === undefined)).toBe(true);
      expect(h.spawnRequests.every((r) => r.env.USER_TOKEN === undefined)).toBe(true);

      const captured = JSON.stringify({
        ephemeralReplies: h.ephemeralReplies,
        botDmReplies: h.botDmReplies,
        ownerDmPayloads: h.ownerDmPayloads,
        sentServerMessages: h.sentServerMessages,
      });
      expect(captured).not.toContain(BOT_TOKEN);
      expect(captured).not.toContain(USER_TOKEN);
    },
    20_000,
  );

  it(
    'gates need-approval mutations until owner plain-text approval arrives in Bot DM',
    async () => {
      const h = createIntegrationHarness();
      harness = h;

      h.enqueueScript(async ({ prompt, callTool }) => {
        expect(prompt).toContain('Approval-Gating Mode');
        expect(prompt).toContain('Perform read-only discovery');
        expect(prompt).toContain('mode: "need-approval"');

        const blocked = await callTool('server_send_message', {
          channelId: SUPPORT_CHANNEL_ID,
          content: 'Have a great day!',
        });
        expect(blocked.isError).toBe(true);
        expect(blocked.envelope.ok).toBe(false);
        expect(blocked.envelope.error?.code).toBe('approval_required');

        const readOnly = await callTool('server_list_channels', {});
        expect(readOnly.isError).toBe(false);

        const ask = await callTool('ask_owner', {
          question: `خطة الإرسال إلى قناة الدعم: https://discord.com/channels/${TARGET_GUILD_ID}/${SUPPORT_CHANNEL_ID}`,
          mode: 'need-approval',
        });
        expect(ask.isError).toBe(false);
        const askData = ask.envelope.data as {
          approvalUnlocked: boolean;
          approvalState: string;
          outcome: { status: string; replyText?: string; source?: string };
        };
        expect(askData.outcome.status).toBe('replied');
        expect(askData.outcome.replyText).toBe('اعتمد');
        expect(askData.outcome.source).toBe('bot_dm');
        expect(askData.approvalUnlocked).toBe(true);
        expect(askData.approvalState).toBe('approved');

        const approvedSend = await callTool('server_send_message', {
          channelId: SUPPORT_CHANNEL_ID,
          content: 'Have a great day!',
        });
        expect(approvedSend.isError).toBe(false);

        const dm = await callTool('dm_owner', {
          message: 'تم تنفيذ الخطة بعد موافقة المالك.',
        });
        expect(dm.isError).toBe(false);
        return { exitCode: 0, stdout: 'Approved and completed' };
      });

      await h.runtime.start();
      h.emitSlash({
        commandName: 'agent',
        strings: { prompt: 'أرسل تحية للدعم' },
        booleans: { 'need-approval': true },
      });
      await waitForCondition(() => h.ephemeralReplies.length === 1);
      expect(h.ephemeralReplies[0]?.payload.content).toContain('#1');

      await waitForCondition(() => h.runtime.interactionBus.hasPending());
      await waitForCondition(() => h.ownerDmPayloads.length === 1);
      assertPlainTextOwnerPayload(h.ownerDmPayloads[0]!.payload);
      expect(h.ownerDmPayloads[0]!.payload.content).toContain('خطة الإرسال');
      expect(h.sentServerMessages).toHaveLength(0);

      h.emitBotDm({ content: 'اعتمد' });
      await waitForCondition(
        () => h.runtime.taskRepository.getById(1)?.status === 'completed',
      );
      await h.runtime.taskQueue.whenIdle();

      expect(h.runtime.taskRepository.getById(1)).toMatchObject({
        status: 'completed',
        needApproval: true,
      });
      expect(h.sentServerMessages).toEqual([
        {
          guildId: TARGET_GUILD_ID,
          channelId: SUPPORT_CHANNEL_ID,
          content: 'Have a great day!',
        },
      ]);
      expect(h.ownerDmPayloads).toHaveLength(2);
      expect(h.botDmReplies.length).toBe(1);
      expect(h.botDmReplies[0]).toContain('#1');
    },
    20_000,
  );

  it(
    'accepts edited instructions via User Account DM and applies only the edited subset',
    async () => {
      const h = createIntegrationHarness();
      harness = h;

      h.enqueueScript(async ({ callTool }) => {
        const ask = await callTool('ask_owner', {
          question: 'الخطة: إرسال التحية إلى قناتين. هل تريد تعديلها؟',
          mode: 'need-approval',
        });
        expect(ask.isError).toBe(false);
        const askData = ask.envelope.data as {
          approvalUnlocked: boolean;
          outcome: { status: string; replyText?: string; source?: string };
        };
        expect(askData.outcome.status).toBe('replied');
        expect(askData.outcome.source).toBe('user_dm');
        expect(askData.outcome.replyText).toBe('أرسل للقناة الأولى فقط');
        expect(askData.approvalUnlocked).toBe(true);

        const targetChannel = SUPPORT_CHANNEL_ID;
        const sent = await callTool('server_send_message', {
          channelId: targetChannel,
          content: 'Have a great day!',
        });
        expect(sent.isError).toBe(false);

        const dm = await callTool('dm_owner', {
          message: 'تم تنفيذ التعديل وإرسال التحية للقناة الأولى فقط.',
        });
        expect(dm.isError).toBe(false);
        return { exitCode: 0, stdout: 'Applied edited subset' };
      });

      await h.runtime.start();
      h.emitSlash({
        commandName: 'agent',
        strings: { prompt: 'أرسل تحية للقناتين' },
        booleans: { 'need-approval': true },
      });
      await waitForCondition(() => h.runtime.interactionBus.hasPending());
      await waitForCondition(() => h.ownerDmPayloads.length === 1);
      assertPlainTextOwnerPayload(h.ownerDmPayloads[0]!.payload);

      h.emitUserDm({ content: 'أرسل للقناة الأولى فقط', channelType: 'DM' });
      await waitForCondition(
        () => h.runtime.taskRepository.getById(1)?.status === 'completed',
      );
      await h.runtime.taskQueue.whenIdle();

      expect(h.runtime.taskRepository.getById(2)).toBeNull();
      expect(h.sentServerMessages).toEqual([
        {
          guildId: TARGET_GUILD_ID,
          channelId: SUPPORT_CHANNEL_ID,
          content: 'Have a great day!',
        },
      ]);
      expect(h.ownerDmPayloads).toHaveLength(2);
      expect(h.ownerDmPayloads[1]!.payload.content).toContain('التعديل');
      expect(h.botDmReplies).toHaveLength(0);
    },
    20_000,
  );

  it(
    'cancels a waiting need-approval task via owner plain-text cancel keyword without fallback DM',
    async () => {
      const h = createIntegrationHarness();
      harness = h;

      h.enqueueScript(async ({ callTool }) => {
        try {
          await callTool('ask_owner', {
            question: 'خطة تحتاج موافقة المالك قبل التنفيذ.',
            mode: 'need-approval',
          });
        } catch {
          return { exitCode: 0, stdout: 'cancelled' };
        }
        return { exitCode: 0, stdout: 'cancelled' };
      });

      await h.runtime.start();
      h.emitSlash({
        commandName: 'agent',
        strings: { prompt: 'مهمة تحتاج موافقة' },
        booleans: { 'need-approval': true },
      });
      await waitForCondition(() => h.runtime.interactionBus.hasPending());
      await waitForCondition(() => h.ownerDmPayloads.length === 1);
      assertPlainTextOwnerPayload(h.ownerDmPayloads[0]!.payload);

      h.emitUserDm({ content: 'cancel', channelType: 'DM' });
      await waitForCondition(
        () => h.runtime.taskRepository.getById(1)?.status === 'cancelled',
      );
      await h.runtime.taskQueue.whenIdle();

      expect(h.runtime.interactionBus.hasPending()).toBe(false);
      expect(h.sentServerMessages).toHaveLength(0);
      expect(h.ownerDmPayloads).toHaveLength(1);
    },
    20_000,
  );

  it(
    'enforces owner-only, single-guild, fallback-DM, secret-redaction and idempotent shutdown hardening',
    async () => {
      const h = createIntegrationHarness();
      harness = h;

      await h.runtime.start();

      // Unauthorized slash rejected Ephemerally with zero side effects.
      h.emitSlash({
        commandName: 'agent',
        userId: OTHER_ID,
        strings: { prompt: 'hack' },
      });
      await waitForCondition(() => h.ephemeralReplies.length === 1);
      expect(h.ephemeralReplies[0]?.kind).toBe('slash');
      expect(h.ephemeralReplies[0]?.payload.content).toContain('للمالك فقط');
      expect(h.runtime.taskRepository.getById(1)).toBeNull();
      expect(h.spawnRequests).toHaveLength(0);

      // Foreign-guild invocation omits source channel context; foreign server calls fail.
      h.enqueueScript(async ({ prompt, callTool }) => {
        expect(prompt).not.toContain('sourceChannelId:');
        expect(prompt).not.toContain('Current Source Channel Context');

        const foreignGuild = await callTool('server_send_message', {
          guildId: FOREIGN_GUILD_ID,
          channelId: SUPPORT_CHANNEL_ID,
          content: 'hi',
        });
        expect(foreignGuild.isError).toBe(true);

        const foreignChannel = await callTool('server_send_message', {
          channelId: FOREIGN_CHANNEL_ID,
          content: 'hi',
        });
        expect(foreignChannel.isError).toBe(true);

        const dm = await callTool('dm_owner', {
          message: 'تم رفض العملية خارج السيرفر المحدد.',
        });
        expect(dm.isError).toBe(false);
        return { exitCode: 0, stdout: 'Guard verified' };
      });

      h.emitSlash({
        commandName: 'agent',
        guildId: FOREIGN_GUILD_ID,
        channelId: SUPPORT_CHANNEL_ID,
        strings: { prompt: 'اعمل في سيرفر آخر' },
      });
      await waitForCondition(() => h.runtime.taskRepository.getById(1) !== null);
      await waitForCondition(
        () => h.runtime.taskRepository.getById(1)?.status === 'completed',
      );
      await h.runtime.taskQueue.whenIdle();

      expect(h.runtime.taskRepository.getById(1)).toMatchObject({
        status: 'completed',
        sourceChannelId: null,
      });
      expect(h.sentServerMessages).toHaveLength(0);
      expect(
        h.serverActionCalls.filter((c) => c.operation === 'sendMessage'),
      ).toHaveLength(0);
      expect(h.ownerDmPayloads).toHaveLength(1);

      // Unnotified completion receives exactly one fallback DM with redacted secret.
      h.enqueueScript(async () => ({
        exitCode: 0,
        stdout: `Completed with token ${USER_TOKEN}`,
      }));
      h.emitSlash({
        commandName: 'agent',
        strings: { prompt: 'مهمة بدون إشعار' },
      });
      await waitForCondition(() => h.runtime.taskRepository.getById(2) !== null);
      await waitForCondition(
        () => h.runtime.taskRepository.getById(2)?.status === 'completed',
      );
      await h.runtime.taskQueue.whenIdle();

      expect(h.ownerDmPayloads).toHaveLength(2);
      const completionFallback = h.ownerDmPayloads[1]!;
      assertPlainTextOwnerPayload(completionFallback.payload);
      expect(completionFallback.payload.content).toContain('تم إكمال المهمة #2');
      expect(completionFallback.payload.content).toContain('[REDACTED]');
      expect(completionFallback.payload.content).not.toContain(USER_TOKEN);
      expect(h.runtime.taskRepository.getById(2)?.summary).toContain('[REDACTED]');
      expect(h.runtime.taskRepository.getById(2)?.summary).not.toContain(USER_TOKEN);

      // Unnotified failure receives exactly one redacted failure fallback DM.
      h.enqueueScript(async () => ({
        exitCode: 1,
        stdout: '',
        stderr: `Failure token ${BOT_TOKEN}`,
      }));
      h.emitSlash({
        commandName: 'agent',
        strings: { prompt: 'مهمة فاشلة' },
      });
      await waitForCondition(() => h.runtime.taskRepository.getById(3) !== null);
      await waitForCondition(
        () => h.runtime.taskRepository.getById(3)?.status === 'failed',
      );
      await h.runtime.taskQueue.whenIdle();

      expect(h.ownerDmPayloads).toHaveLength(3);
      const failureFallback = h.ownerDmPayloads[2]!;
      assertPlainTextOwnerPayload(failureFallback.payload);
      expect(failureFallback.payload.content).toContain('تعذر إكمال المهمة #3');
      expect(failureFallback.payload.content).toContain('[REDACTED]');
      expect(failureFallback.payload.content).not.toContain(BOT_TOKEN);

      expect(h.spawnRequests).toHaveLength(3);
      for (const request of h.spawnRequests) {
        expect(request.env.BOT_TOKEN).toBeUndefined();
        expect(request.env.USER_TOKEN).toBeUndefined();
      }

      // Idempotent shutdown closes resources and destroys transports once.
      expect(h.runtime.getState()).toBe('running');
      expect(h.runtime.watcherListener.isAttached()).toBe(true);
      await h.runtime.shutdown();
      expect(h.runtime.getState()).toBe('stopped');
      expect(h.runtime.database.isOpen()).toBe(false);
      expect(h.runtime.watcherListener.isAttached()).toBe(false);
      expect(h.getBotDestroyCount()).toBe(1);
      expect(h.getSelfbotDestroyCount()).toBe(1);

      await h.runtime.shutdown();
      expect(h.getBotDestroyCount()).toBe(1);
      expect(h.getSelfbotDestroyCount()).toBe(1);

      const captured = JSON.stringify({
        ephemeralReplies: h.ephemeralReplies,
        botDmReplies: h.botDmReplies,
        ownerDmPayloads: h.ownerDmPayloads,
        sentServerMessages: h.sentServerMessages,
      });
      expect(captured).not.toContain(BOT_TOKEN);
      expect(captured).not.toContain(USER_TOKEN);
    },
    20_000,
  );
});
