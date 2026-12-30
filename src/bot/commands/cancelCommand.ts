import type { BotCommandContext, BotSlashCommandInteraction } from '../../types/phase4.js';

const UNAUTHORIZED_ARABIC_REPLY = 'عذراً، هذا البوت مخصص للمالك فقط.';
const CANCEL_SUMMARY = 'تم إلغاء المهمة بواسطة المالك عبر /cancel.';

export async function handleCancelCommand(
  interaction: BotSlashCommandInteraction,
  ctx: BotCommandContext,
): Promise<void> {
  if (interaction.userId !== ctx.ownerUserId) {
    await interaction.replyEphemeral({ content: UNAUTHORIZED_ARABIC_REPLY });
    return;
  }

  const result = await ctx.taskQueue.cancelActive(CANCEL_SUMMARY);
  const content = result.cancelled
    ? `تم إلغاء المهمة النشطة #${result.task.id}.`
    : 'لا توجد مهمة نشطة قيد التشغيل.';
  await interaction.replyEphemeral({ content });
}
