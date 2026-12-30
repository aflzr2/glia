import type { BotCommandContext, BotSlashCommandInteraction, OperationalStatusSnapshot } from '../../types/phase4.js';
import { BOT_MAX_EPHEMERAL_LENGTH } from '../../types/phase4.js';
import type { TaskStatus } from '../../types/phase1.js';

const UNAUTHORIZED_ARABIC_REPLY = 'عذراً، هذا البوت مخصص للمالك فقط.';
const MAX_PROMPT_PREVIEW_LENGTH = 180;

function truncate(text: string, maxLength: number): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLength) {
    return normalized;
  }
  return `${normalized.slice(0, maxLength - 1)}…`;
}

function taskStatusInArabic(status: TaskStatus): string {
  switch (status) {
    case 'queued':
      return 'في قائمة الانتظار';
    case 'running':
      return 'قيد التنفيذ';
    case 'waiting_owner':
      return 'بانتظار رد المالك';
    case 'completed':
      return 'مكتملة';
    case 'cancelled':
      return 'ملغاة';
    case 'failed':
      return 'فشلت';
  }
}

function interactionModeInArabic(mode: 'ask_owner' | 'need-approval'): string {
  return mode === 'ask_owner' ? 'سؤال للمالك' : 'بانتظار الموافقة';
}

function readinessInArabic(state: OperationalStatusSnapshot['userAccount']['state']): string {
  switch (state) {
    case 'ready':
      return 'جاهز';
    case 'connecting':
      return 'جارٍ الاتصال';
    case 'disconnected':
      return 'غير متصل';
    case 'shutting_down':
      return 'جارٍ الإيقاف';
  }
}

export function buildOperationalStatusSnapshot(
  ctx: BotCommandContext,
): OperationalStatusSnapshot {
  return {
    queue: ctx.taskQueue.getSnapshot(),
    pendingInteraction: ctx.interactionBus.getPending(),
    userAccount: ctx.getUserAccountReadiness(),
  };
}

export function formatStatusReply(snapshot: OperationalStatusSnapshot): string {
  const activeTask = snapshot.queue.activeTask;
  const activeLine = activeTask
    ? `المهمة النشطة: #${activeTask.id} — ${taskStatusInArabic(activeTask.status)} — «${truncate(activeTask.prompt, MAX_PROMPT_PREVIEW_LENGTH)}»`
    : 'المهمة النشطة: لا توجد مهام قيد التنفيذ.';
  const pending = snapshot.pendingInteraction;
  const pendingLine = pending
    ? `التفاعل المعلّق: ${interactionModeInArabic(pending.mode)} للمهمة #${pending.taskId}.`
    : 'التفاعل المعلّق: لا يوجد.';
  const reply = [
    activeLine,
    `المهام في الانتظار: ${snapshot.queue.queuedCount}.`,
    pendingLine,
    `حساب المستخدم: ${readinessInArabic(snapshot.userAccount.state)}.`,
  ].join('\n');

  return reply.length <= BOT_MAX_EPHEMERAL_LENGTH
    ? reply
    : `${reply.slice(0, BOT_MAX_EPHEMERAL_LENGTH - 1)}…`;
}

export async function handleStatusCommand(
  interaction: BotSlashCommandInteraction,
  ctx: BotCommandContext,
): Promise<void> {
  if (interaction.userId !== ctx.ownerUserId) {
    await interaction.replyEphemeral({ content: UNAUTHORIZED_ARABIC_REPLY });
    return;
  }

  await interaction.replyEphemeral({
    content: formatStatusReply(buildOperationalStatusSnapshot(ctx)),
  });
}
