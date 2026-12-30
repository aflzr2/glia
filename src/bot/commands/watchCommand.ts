import type { WatcherRecord } from '../../types/phase1.js';
import {
  BOT_MAX_EPHEMERAL_LENGTH,
  MAX_WATCH_INTERACTIVE_ROWS,
  WATCH_BUTTON_CUSTOM_ID_PREFIX,
  type BotActionRowDescriptor,
  type BotCommandContext,
  type BotEphemeralReplyPayload,
  type BotButtonInteraction,
  type BotSlashCommandInteraction,
  type ParsedWatchButtonCustomId,
  type WatchButtonAction,
} from '../../types/phase4.js';

const UNAUTHORIZED_REPLY = 'عذراً، هذا البوت مخصص للمالك فقط.';
const SHUTDOWN_REPLY = 'البوت قيد الإيقاف حالياً، ولا يمكنه إدارة قواعد المراقبة.';
const EMPTY_WATCH_LIST = 'لا توجد قواعد مراقبة محفوظة حالياً.';

export function buildWatchButtonCustomId(
  action: WatchButtonAction,
  watcherId: number,
): string {
  return `${WATCH_BUTTON_CUSTOM_ID_PREFIX}${action}:${watcherId}`;
}

export function parseWatchButtonCustomId(
  customId: string,
): ParsedWatchButtonCustomId | null {
  const match = /^glia:watch:(toggle|delete):([1-9]\d*)$/.exec(customId);
  if (!match) return null;

  const watcherId = Number(match[2]);
  if (!Number.isSafeInteger(watcherId) || watcherId <= 0) return null;
  return {
    action: match[1] === 'toggle' ? 'toggle' : 'delete',
    watcherId,
  };
}

function truncate(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  if (maxLength <= 3) return text.slice(0, maxLength);
  return `${text.slice(0, maxLength - 3)}...`;
}

function watcherStatus(watcher: WatcherRecord): string {
  return watcher.isActive ? 'نشط' : 'متوقف';
}

function watcherSummary(watcher: WatcherRecord, maxRuleLength: number): string {
  return `#${watcher.id} [${watcherStatus(watcher)}] ${truncate(
    watcher.ruleText,
    maxRuleLength,
  )}`;
}

function boundedNotice(notice?: string): string {
  return notice ? truncate(notice, 350) : '';
}

export function renderWatchListView(
  watchers: readonly WatcherRecord[],
  notice?: string,
): BotEphemeralReplyPayload {
  if (watchers.length === 0) {
    const message = boundedNotice(notice);
    return {
      content: truncate(
        message ? `${message}\n${EMPTY_WATCH_LIST}` : EMPTY_WATCH_LIST,
        BOT_MAX_EPHEMERAL_LENGTH,
      ),
      components: [],
    };
  }

  const noticeText = boundedNotice(notice);
  const lines: string[] = [];
  if (noticeText) lines.push(noticeText);
  lines.push('قواعد المراقبة:');

  const interactiveWatchers = watchers.slice(0, MAX_WATCH_INTERACTIVE_ROWS);
  for (const watcher of interactiveWatchers) {
    lines.push(watcherSummary(watcher, 220));
  }

  const overflow = watchers.length > MAX_WATCH_INTERACTIVE_ROWS;
  const totalLine = overflow ? `الإجمالي: ${watchers.length}` : '';
  const overflowSuffix = overflow
    ? `\n… توجد قواعد أخرى.\n${totalLine}`
    : '';
  let content = lines.join('\n');
  const remaining = watchers.slice(MAX_WATCH_INTERACTIVE_ROWS);
  let shownRemaining = 0;
  for (const watcher of remaining) {
    const candidateLine = watcherSummary(watcher, 42);
    const footer = overflow
      ? `\n… تم عرض ${shownRemaining + 1} من ${remaining.length} قاعدة إضافية.\n${totalLine}`
      : '';
    const candidate = `${content}\n${candidateLine}${footer}`;
    if (candidate.length > BOT_MAX_EPHEMERAL_LENGTH) break;
    content = `${content}\n${candidateLine}`;
    shownRemaining += 1;
  }
  if (overflow) {
    const summary =
      shownRemaining < remaining.length
        ? `… تم عرض ${shownRemaining} من ${remaining.length} قاعدة إضافية.`
        : `تم عرض ${remaining.length} قاعدة إضافية.`;
    content = `${content}\n${summary}\n${totalLine}`;
  } else if (content.length > BOT_MAX_EPHEMERAL_LENGTH) {
    content = truncate(content, BOT_MAX_EPHEMERAL_LENGTH);
  }
  if (content.length > BOT_MAX_EPHEMERAL_LENGTH) {
    content = `${content.slice(0, BOT_MAX_EPHEMERAL_LENGTH - overflowSuffix.length)}${overflowSuffix}`;
  }

  const components: BotActionRowDescriptor[] = interactiveWatchers.map(
    (watcher) => ({
      buttons: [
        {
          customId: buildWatchButtonCustomId('toggle', watcher.id),
          label: watcher.isActive ? 'Pause' : 'Resume',
          style: watcher.isActive ? 'secondary' : 'success',
        },
        {
          customId: buildWatchButtonCustomId('delete', watcher.id),
          label: 'Delete',
          style: 'danger',
        },
      ],
    }),
  );
  return { content, components };
}

export async function handleWatchCommand(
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

  const rule = interaction.getStringOption('rule');
  if (rule !== null) {
    const trimmedRule = rule.trim();
    if (trimmedRule.length === 0) {
      await interaction.replyEphemeral({
        content: 'يرجى إدخال قاعدة مراقبة غير فارغة.',
      });
      return;
    }
    const watcher = ctx.watcherRepository.create(trimmedRule);
    await interaction.replyEphemeral({
      content: truncate(
        `تم حفظ قاعدة المراقبة #${watcher.id}: ${watcher.ruleText}`,
        BOT_MAX_EPHEMERAL_LENGTH,
      ),
    });
    return;
  }

  const watchers = ctx.watcherRepository.listAll();
  await interaction.replyEphemeral({
    ...renderWatchListView(watchers),
  });
}

export async function handleWatchButtonInteraction(
  interaction: BotButtonInteraction,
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

  const parsed = parseWatchButtonCustomId(interaction.customId);
  if (!parsed) {
    await interaction.replyEphemeral({
      content: 'إجراء المراقبة غير صالح.',
    });
    return;
  }

  let notice: string;
  if (parsed.action === 'toggle') {
    const updated = ctx.watcherRepository.toggleActive(parsed.watcherId);
    notice = updated
      ? `تم ${updated.isActive ? 'استئناف' : 'إيقاف'} المراقب #${updated.id}.`
      : `المراقب #${parsed.watcherId} غير موجود؛ ربما حُذف بالفعل.`;
  } else {
    const deleted = ctx.watcherRepository.deleteById(parsed.watcherId);
    notice = deleted
      ? `تم حذف المراقب #${parsed.watcherId}.`
      : `المراقب #${parsed.watcherId} غير موجود؛ ربما حُذف بالفعل.`;
  }

  const updatedWatchers = ctx.watcherRepository.listAll();
  await interaction.updateEphemeral(
    renderWatchListView(updatedWatchers, notice),
  );
}
