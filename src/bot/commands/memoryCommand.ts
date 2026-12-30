import type { MemoryRecord } from '../../types/phase1.js';
import type { BotCommandContext, BotSlashCommandInteraction } from '../../types/phase4.js';
import { BOT_MAX_EPHEMERAL_LENGTH } from '../../types/phase4.js';

const UNAUTHORIZED_ARABIC_REPLY = 'عذراً، هذا البوت مخصص للمالك فقط.';
const SHUTTING_DOWN_ARABIC_REPLY = 'البوت قيد الإيقاف حالياً، حاول مرة أخرى لاحقاً.';
const EMPTY_MEMORY_LIST_REPLY = 'لا توجد ذكريات محفوظة حالياً.';
const MEMORY_LINE_LIMIT = 400;
const KEY_PREVIEW_LENGTH = 100;
const CONTENT_PREVIEW_LENGTH = 180;

function oneLinePreview(value: string, maxLength: number): string {
  const normalized = value.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLength) {
    return normalized;
  }
  return `${normalized.slice(0, maxLength - 1)}…`;
}

function memoryLine(memory: MemoryRecord): string {
  const line = `#${memory.id} | المفتاح: ${oneLinePreview(memory.key, KEY_PREVIEW_LENGTH)} | الفئة: ${memory.category} | المحتوى: ${oneLinePreview(memory.content, CONTENT_PREVIEW_LENGTH)}`;
  return line.length <= MEMORY_LINE_LIMIT
    ? line
    : `${line.slice(0, MEMORY_LINE_LIMIT - 1)}…`;
}

function listWithTruncation(
  lines: readonly string[],
  totalCount: number,
): string {
  return `${lines.join('\n')}\n… تم عرض ${lines.length} من أصل ${totalCount}.`;
}

export function formatMemoryListReply(memories: readonly MemoryRecord[]): string {
  if (memories.length === 0) {
    return EMPTY_MEMORY_LIST_REPLY;
  }

  const lines: string[] = [];
  for (const memory of memories) {
    const candidateLines = [...lines, memoryLine(memory)];
    const completeList = candidateLines.join('\n');
    const boundedList =
      candidateLines.length < memories.length
        ? listWithTruncation(candidateLines, memories.length)
        : completeList;
    if (boundedList.length > BOT_MAX_EPHEMERAL_LENGTH) {
      return listWithTruncation(lines, memories.length);
    }
    lines.push(candidateLines[candidateLines.length - 1]!);
  }

  return lines.join('\n');
}

export async function handleMemoryCommand(
  interaction: BotSlashCommandInteraction,
  ctx: BotCommandContext,
): Promise<void> {
  if (interaction.userId !== ctx.ownerUserId) {
    await interaction.replyEphemeral({ content: UNAUTHORIZED_ARABIC_REPLY });
    return;
  }
  if (ctx.isShuttingDown()) {
    await interaction.replyEphemeral({ content: SHUTTING_DOWN_ARABIC_REPLY });
    return;
  }

  const subcommand = interaction.getSubcommand();
  if (subcommand === 'list') {
    await interaction.replyEphemeral({
      content: formatMemoryListReply(ctx.memoryRepository.list()),
    });
    return;
  }
  if (subcommand === 'forget') {
    const id = interaction.getIntegerOption('id', true);
    if (id === null || !Number.isSafeInteger(id) || id <= 0) {
      await interaction.replyEphemeral({
        content: 'معرّف الذاكرة غير صالح؛ يجب أن يكون عدداً صحيحاً موجباً.',
      });
      return;
    }

    const deleted = ctx.memoryRepository.deleteById(id);
    await interaction.replyEphemeral({
      content: deleted
        ? `تم حذف الذاكرة #${id}.`
        : `لم يتم العثور على الذاكرة #${id}.`,
    });
    return;
  }

  await interaction.replyEphemeral({
    content: 'الأمر الفرعي غير معروف؛ استخدم list أو forget.',
  });
}
