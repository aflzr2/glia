import { DISCORD_SNOWFLAKE_REGEX, QueueShutdownError } from '../../types/phase1.js';
import type {
  BotCommandContext,
  BotSlashCommandInteraction,
} from '../../types/phase4.js';

const UNAUTHORIZED_REPLY = 'عذراً، هذا البوت مخصص للمالك فقط.';
const SHUTDOWN_REPLY = 'البوت قيد الإيقاف حالياً، ولا يمكنه قبول مهام جديدة.';

export async function handleAgentCommand(
  interaction: BotSlashCommandInteraction,
  ctx: BotCommandContext,
): Promise<void> {
  if (interaction.userId !== ctx.ownerUserId) {
    await interaction.replyEphemeral({ content: UNAUTHORIZED_REPLY });
    return;
  }

  if (ctx.isShuttingDown()) {
    await interaction.replyEphemeral({ content: SHUTDOWN_REPLY });
    return;
  }

  const prompt = interaction.getStringOption('prompt', true)?.trim() ?? '';
  if (prompt.length === 0) {
    await interaction.replyEphemeral({
      content: 'يرجى إدخال وصف للمهمة قبل إرسالها.',
    });
    return;
  }

  const needApproval =
    interaction.getBooleanOption('need-approval') ?? false;
  const sourceChannelId =
    ctx.guildGuard.isTargetGuild(interaction.guildId) &&
    interaction.channelId &&
    DISCORD_SNOWFLAKE_REGEX.test(interaction.channelId)
      ? interaction.channelId
      : null;

  let task;
  try {
    task = ctx.taskQueue.enqueue({
      prompt,
      needApproval,
      sourceChannelId,
    });
  } catch (error) {
    if (error instanceof QueueShutdownError) {
      await interaction.replyEphemeral({ content: SHUTDOWN_REPLY });
      return;
    }
    throw error;
  }

  const approvalNote = needApproval
    ? ' تتطلب هذه المهمة موافقة المالك قبل إجراء التغييرات.'
    : '';
  await interaction.replyEphemeral({
    content: `تمت إضافة المهمة #${task.id} إلى قائمة الانتظار.${approvalNote} ستصلك النتائج في رسالة خاصة من المالك.`,
  });
}
