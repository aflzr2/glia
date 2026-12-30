import { buildChannelLink, buildMessageLink } from '../core/messageFormatter.js';
import type { WatcherRepository } from '../db/watcherRepository.js';
import type { WatcherRecord } from '../types/phase1.js';
import { sanitizeErrorWithSecrets } from '../types/phase3.js';
import {
  MAX_WATCH_ALERT_SNIPPET_CHARS,
  type WatcherChannelTriggerEvent,
  type WatcherDiagnosticEvent,
  type WatcherEvaluationOutcome,
  type WatcherEventSource,
  type WatcherMessageTriggerEvent,
  type WatcherTriggerEvent,
} from '../types/phase4.js';
import type { SingleGuildGuard } from './guildGuard.js';
import type { OwnerDmSender } from './ownerDmSender.js';
import type { SelfbotClient } from './selfbotClient.js';

const WATCH_STOPWORDS = new Set([
  // English grammatical & alert-intent stopwords
  'a',
  'an',
  'the',
  'in',
  'on',
  'at',
  'to',
  'for',
  'of',
  'if',
  'when',
  'is',
  'are',
  'was',
  'be',
  'by',
  'with',
  'from',
  'about',
  'any',
  'me',
  'my',
  'watch',
  'alert',
  'notify',
  'tell',
  'ping',
  // Arabic grammatical & alert-intent stopwords (normalized forms)
  'في',
  'من',
  'علي',
  'الي',
  'عن',
  'اذا',
  'لو',
  'ان',
  'او',
  'و',
  'هو',
  'هي',
  'هذا',
  'هذه',
  'اي',
  'راقب',
  'نبهني',
  'بلغني',
  'اخبرني',
  'قولي',
]);

export function normalizeWatchText(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractSignificantTokens(
  normalizedRule: string,
): readonly string[] {
  const allTokens = normalizedRule
    .split(' ')
    .map((t) => t.trim())
    .filter((t) => t.length > 0);

  if (allTokens.length === 0) {
    return [];
  }

  const dedupedSignificant: string[] = [];
  const seen = new Set<string>();
  for (const token of allTokens) {
    if (!WATCH_STOPWORDS.has(token) && !seen.has(token)) {
      seen.add(token);
      dedupedSignificant.push(token);
    }
  }

  if (dedupedSignificant.length > 0) {
    return dedupedSignificant;
  }

  return Array.from(new Set(allTokens));
}

function buildEventHaystack(event: WatcherTriggerEvent): string {
  const parts: Array<string | null | undefined> =
    event.kind === 'message_create'
      ? [
          event.content,
          event.channelName,
          event.parentName,
          event.authorDisplayName,
          event.authorUsername,
          event.authorId,
        ]
      : [event.channelName, event.parentName, event.channelType];

  return parts
    .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
    .map((p) => normalizeWatchText(p))
    .filter((p) => p.length > 0)
    .join(' ');
}

export function evaluateWatcherRule(
  ruleText: string,
  event: WatcherTriggerEvent,
): boolean {
  const normalizedRule = normalizeWatchText(ruleText);
  if (normalizedRule.length === 0) {
    return false;
  }

  const haystack = buildEventHaystack(event);
  if (haystack.length === 0) {
    return false;
  }

  if (haystack.includes(normalizedRule)) {
    return true;
  }

  const significantTokens = extractSignificantTokens(normalizedRule);
  return (
    significantTokens.length > 0 &&
    significantTokens.every((token) => haystack.includes(token))
  );
}

export function matchWatchers(
  watchers: readonly WatcherRecord[],
  event: WatcherTriggerEvent,
): readonly WatcherRecord[] {
  return watchers
    .filter((w) => w.isActive)
    .filter((w) => evaluateWatcherRule(w.ruleText, event));
}

export function formatWatcherAlert(
  matchedWatchers: readonly WatcherRecord[],
  event: WatcherTriggerEvent,
  url: string,
): string {
  const header =
    matchedWatchers.length === 1
      ? 'تنبيه مراقبة:'
      : `تنبيه مراقبة (تطابق ${matchedWatchers.length} قواعد):`;

  const watcherLines = matchedWatchers.map((w) => `- #${w.id}: ${w.ruleText}`);

  const detailLines: string[] = [];
  if (event.kind === 'message_create') {
    const channelLabel = event.channelName
      ? `#${event.channelName}`
      : event.channelId;
    const categorySuffix = event.parentName ? ` (${event.parentName})` : '';
    const authorLabel = event.authorDisplayName || event.authorUsername || event.authorId;
    const rawContent = event.content.trim();
    const snippet =
      rawContent.length === 0
        ? '(رسالة بدون نص)'
        : rawContent.length > MAX_WATCH_ALERT_SNIPPET_CHARS
          ? `${rawContent.slice(0, MAX_WATCH_ALERT_SNIPPET_CHARS - 3)}...`
          : rawContent;

    detailLines.push(`الحدث: رسالة جديدة في ${channelLabel}${categorySuffix}`);
    detailLines.push(`المرسل: ${authorLabel}`);
    detailLines.push(`المحتوى: ${snippet}`);
  } else {
    const categorySuffix = event.parentName ? ` (${event.parentName})` : '';
    detailLines.push(
      `الحدث: تم إنشاء قناة جديدة #${event.channelName}${categorySuffix}`,
    );
  }

  return [
    header,
    ...watcherLines,
    '',
    ...detailLines,
    `الرابط: ${url}`,
  ].join('\n');
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export function createSelfbotWatcherEventSource(
  selfbotClient: SelfbotClient,
): WatcherEventSource {
  return {
    onGuildMessageCreate(listener: (event: WatcherMessageTriggerEvent) => void): () => void {
      const client = selfbotClient.getRawClient() as any;
      if (!client || typeof client.on !== 'function') {
        return () => {};
      }
      const wrapped = (msg: any) => {
        const guildId =
          typeof msg?.guildId === 'string'
            ? msg.guildId
            : typeof msg?.guild?.id === 'string'
              ? msg.guild.id
              : null;
        if (!guildId) {
          return;
        }
        listener({
          kind: 'message_create',
          guildId,
          channelId: String(msg.channelId ?? msg.channel?.id ?? ''),
          channelName: typeof msg.channel?.name === 'string' ? msg.channel.name : null,
          parentName: typeof msg.channel?.parent?.name === 'string' ? msg.channel.parent.name : null,
          messageId: String(msg.id ?? ''),
          authorId: String(msg.author?.id ?? ''),
          authorUsername: String(msg.author?.username ?? ''),
          authorDisplayName: String(
            msg.member?.displayName ?? msg.author?.globalName ?? msg.author?.username ?? '',
          ),
          content: typeof msg.content === 'string' ? msg.content : '',
        });
      };
      client.on('messageCreate', wrapped);
      return () => {
        client.off('messageCreate', wrapped);
      };
    },

    onGuildChannelCreate(listener: (event: WatcherChannelTriggerEvent) => void): () => void {
      const client = selfbotClient.getRawClient() as any;
      if (!client || typeof client.on !== 'function') {
        return () => {};
      }
      const wrapped = (ch: any) => {
        const guildId =
          typeof ch?.guildId === 'string'
            ? ch.guildId
            : typeof ch?.guild?.id === 'string'
              ? ch.guild.id
              : null;
        if (!guildId) {
          return;
        }
        listener({
          kind: 'channel_create',
          guildId,
          channelId: String(ch.id ?? ''),
          channelName: String(ch.name ?? ''),
          parentName: typeof ch.parent?.name === 'string' ? ch.parent.name : null,
          channelType: String(ch.type ?? 'UNKNOWN'),
        });
      };
      client.on('channelCreate', wrapped);
      return () => {
        client.off('channelCreate', wrapped);
      };
    },
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

export interface WatcherListenerOptions {
  readonly targetGuildId: string;
  readonly guildGuard: SingleGuildGuard;
  readonly watcherRepository: WatcherRepository;
  readonly ownerDmSender: OwnerDmSender;
  readonly eventSource: WatcherEventSource;
  readonly getSelfUserId: () => string | null;
  readonly secretsToRedact?: readonly string[];
  readonly onDiagnostic?: (event: WatcherDiagnosticEvent) => void;
}

export class WatcherListener {
  private readonly targetGuildId: string;
  private readonly guildGuard: SingleGuildGuard;
  private readonly watcherRepository: WatcherRepository;
  private readonly ownerDmSender: OwnerDmSender;
  private readonly eventSource: WatcherEventSource;
  private readonly getSelfUserId: () => string | null;
  private readonly secretsToRedact: readonly string[];
  private readonly onDiagnostic?: (event: WatcherDiagnosticEvent) => void;

  private attached = false;
  private detachedOrShuttingDown = false;
  private unsubscribers: Array<() => void> = [];

  constructor(options: WatcherListenerOptions) {
    this.targetGuildId = options.targetGuildId;
    this.guildGuard = options.guildGuard;
    this.watcherRepository = options.watcherRepository;
    this.ownerDmSender = options.ownerDmSender;
    this.eventSource = options.eventSource;
    this.getSelfUserId = options.getSelfUserId;
    this.secretsToRedact = options.secretsToRedact ?? [];
    this.onDiagnostic = options.onDiagnostic;
  }

  attach(): void {
    if (this.attached) {
      return;
    }
    this.detachedOrShuttingDown = false;
    const unsubMsg = this.eventSource.onGuildMessageCreate((event) => {
      void this.handleEvent(event);
    });
    const unsubCh = this.eventSource.onGuildChannelCreate((event) => {
      void this.handleEvent(event);
    });
    this.unsubscribers = [unsubMsg, unsubCh];
    this.attached = true;
  }

  detach(): void {
    this.detachedOrShuttingDown = true;
    const subs = this.unsubscribers.splice(0, this.unsubscribers.length);
    for (const unsub of subs) {
      try {
        unsub();
      } catch {
        // ignore cleanup error
      }
    }
    this.attached = false;
  }

  isAttached(): boolean {
    return this.attached;
  }

  async handleEvent(
    event: WatcherTriggerEvent,
  ): Promise<WatcherEvaluationOutcome> {
    if (this.detachedOrShuttingDown) {
      return { status: 'ignored_shutting_down' };
    }

    if (!this.guildGuard.isTargetGuild(event.guildId)) {
      return { status: 'ignored_foreign_guild' };
    }

    if (event.kind === 'message_create') {
      const selfId = this.getSelfUserId();
      if (selfId !== null && event.authorId === selfId) {
        return { status: 'ignored_self_author' };
      }
    }

    let activeWatchers: WatcherRecord[];
    try {
      activeWatchers = this.watcherRepository.listActive();
    } catch (error) {
      const clean = sanitizeErrorWithSecrets(error, this.secretsToRedact);
      this.onDiagnostic?.({
        level: 'error',
        event: 'evaluation_error',
        message: clean.message,
      });
      return { status: 'no_match', evaluatedCount: 0 };
    }

    const matched = matchWatchers(activeWatchers, event);
    if (matched.length === 0) {
      return { status: 'no_match', evaluatedCount: activeWatchers.length };
    }

    const url =
      event.kind === 'message_create'
        ? buildMessageLink(this.targetGuildId, event.channelId, event.messageId)
        : buildChannelLink(this.targetGuildId, event.channelId);

    const alertText = formatWatcherAlert(matched, event, url);
    const matchedWatcherIds = matched.map((w) => w.id);

    try {
      await this.ownerDmSender.send(alertText);
      return { status: 'alert_sent', matchedWatcherIds, url };
    } catch (error) {
      const clean = sanitizeErrorWithSecrets(error, this.secretsToRedact);
      this.onDiagnostic?.({
        level: 'error',
        event: 'alert_delivery_failed',
        message: clean.message,
      });
      return {
        status: 'alert_failed',
        matchedWatcherIds,
        url,
        errorMessage: clean.message,
      };
    }
  }
}
