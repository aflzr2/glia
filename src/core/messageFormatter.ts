import { DISCORD_SNOWFLAKE_REGEX, ValidationError } from '../types/phase1.js';
import {
  DEFAULT_ARABIC_ATTACHMENT_COVER,
  DEFAULT_INLINE_CHUNK_CAP,
  DISCORD_MAX_MESSAGE_LENGTH,
  type AttachmentFormat,
  type FormatMessageOptions,
  type FormattedMessageOutput,
} from '../types/phase2.js';

const DISCORD_LINK_REGEX =
  /https:\/\/discord\.com\/channels\/\d{17,20}\/\d{17,20}(?:\/\d{17,20})?/g;

// eslint-disable-next-line no-control-regex
const CONTROL_CHAR_REGEX = /[\x00-\x1f\x7f]/;

function validateSnowflake(value: string, label: string): void {
  if (typeof value !== 'string' || !DISCORD_SNOWFLAKE_REGEX.test(value)) {
    throw new ValidationError(`${label} must be a valid 17-20 digit Discord snowflake.`);
  }
}

function validateChunkLength(value: number | undefined): number {
  const maxChunkLength =
    value === undefined ? DISCORD_MAX_MESSAGE_LENGTH : value;
  if (
    !Number.isSafeInteger(maxChunkLength) ||
    maxChunkLength < 1 ||
    maxChunkLength > DISCORD_MAX_MESSAGE_LENGTH
  ) {
    throw new ValidationError(
      'maxChunkLength must be an integer in the range [1, 2000].',
    );
  }
  return maxChunkLength;
}

function validateInlineChunkCap(value: number | undefined): number {
  const maxInlineChunks =
    value === undefined ? DEFAULT_INLINE_CHUNK_CAP : value;
  if (!Number.isSafeInteger(maxInlineChunks) || maxInlineChunks < 1) {
    throw new ValidationError(
      'maxInlineChunks must be a positive safe integer.',
    );
  }
  return maxInlineChunks;
}

function validateAttachmentFormat(value: AttachmentFormat | undefined): AttachmentFormat {
  const format = value === undefined ? 'md' : value;
  if (format !== 'md' && format !== 'txt') {
    throw new ValidationError('attachmentFormat must be "md" or "txt".');
  }
  return format;
}

function validateAttachmentFilename(filename: string): string {
  if (
    filename.length === 0 ||
    filename !== filename.trim() ||
    filename.includes('/') ||
    filename.includes('\\') ||
    filename.includes('..') ||
    CONTROL_CHAR_REGEX.test(filename)
  ) {
    throw new ValidationError('Invalid attachment filename.');
  }

  const lastDot = filename.lastIndexOf('.');
  if (lastDot <= 0) {
    throw new ValidationError('Invalid attachment filename.');
  }

  const extension = filename.slice(lastDot + 1).toLowerCase();
  if (extension !== 'md' && extension !== 'txt') {
    throw new ValidationError('Attachment filename must use an .md or .txt extension.');
  }

  const stem = filename.slice(0, lastDot);
  if (stem.trim().length === 0 || stem.startsWith('.')) {
    throw new ValidationError('Invalid attachment filename.');
  }

  return filename;
}

function findDiscordLinkSpans(text: string): Array<readonly [number, number]> {
  const spans: Array<readonly [number, number]> = [];
  DISCORD_LINK_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = DISCORD_LINK_REGEX.exec(text)) !== null) {
    const start = match.index;
    spans.push([start, start + match[0].length]);
  }
  return spans;
}

function rangeOverlapsLink(
  start: number,
  end: number,
  spans: ReadonlyArray<readonly [number, number]>,
): boolean {
  return spans.some(([linkStart, linkEnd]) => start < linkEnd && end > linkStart);
}

function hasLoneSurrogate(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdfff) {
      if (
        code >= 0xd800 &&
        code <= 0xdbff &&
        i + 1 < text.length &&
        text.charCodeAt(i + 1) >= 0xdc00 &&
        text.charCodeAt(i + 1) <= 0xdfff
      ) {
        i += 1;
        continue;
      }
      return true;
    }
  }
  return false;
}

export function buildChannelLink(guildId: string, channelId: string): string {
  validateSnowflake(guildId, 'guildId');
  validateSnowflake(channelId, 'channelId');
  return `https://discord.com/channels/${guildId}/${channelId}`;
}

export function buildMessageLink(
  guildId: string,
  channelId: string,
  messageId: string,
): string {
  validateSnowflake(guildId, 'guildId');
  validateSnowflake(channelId, 'channelId');
  validateSnowflake(messageId, 'messageId');
  return `https://discord.com/channels/${guildId}/${channelId}/${messageId}`;
}

export function splitMessage(
  text: string,
  maxChunkLength?: number,
): string[] {
  if (typeof text !== 'string' || text.trim().length === 0) {
    throw new ValidationError('text must be a non-empty string.');
  }

  const limit = validateChunkLength(maxChunkLength);
  if (text.length <= limit) {
    return [text];
  }

  const chunks: string[] = [];
  let remaining = text;

  while (remaining.length > limit) {
    const spans = findDiscordLinkSpans(remaining);
    let split: { start: number; end: number } | null = null;

    for (let i = limit; i >= 1 && split === null; i -= 1) {
      if (i + 1 <= remaining.length && remaining.slice(i - 1, i + 1) === '\n\n') {
        const start = i - 1;
        if (
          start >= 1 &&
          start <= limit &&
          !rangeOverlapsLink(start, start + 2, spans)
        ) {
          split = { start, end: start + 2 };
        }
      }
    }

    if (split === null) {
      for (let i = limit; i >= 1; i -= 1) {
        if (remaining[i - 1] === '\n') {
          const start = i - 1;
          if (
            start >= 1 &&
            !rangeOverlapsLink(start, start + 1, spans)
          ) {
            split = { start, end: start + 1 };
            break;
          }
        }
      }
    }

    if (split === null) {
      for (let i = limit; i >= 1; i -= 1) {
        const code = remaining[i - 1];
        if (
          code !== undefined &&
          /\s/u.test(code) &&
          !rangeOverlapsLink(i - 1, i, spans)
        ) {
          split = { start: i - 1, end: i };
          break;
        }
      }
    }

    if (split !== null) {
      let left = remaining.slice(0, split.start).replace(/\s+$/u, '');
      let rest = remaining.slice(split.end).replace(/^\s+/u, '');
      if (left.length === 0) {
        left = remaining.slice(0, split.start);
        rest = remaining.slice(split.end);
      }
      if (left.length > 0 && left.length <= limit) {
        chunks.push(left);
        remaining = rest;
        continue;
      }
    }

    let graphemeEnd = limit;
    for (const [linkStart, linkEnd] of spans) {
      if (graphemeEnd > linkStart && graphemeEnd < linkEnd) {
        if (linkStart > 0) {
          graphemeEnd = linkStart;
        } else if (linkEnd <= limit) {
          graphemeEnd = linkEnd;
        }
        break;
      }
    }

    const segmenter = new Intl.Segmenter('und', { granularity: 'grapheme' });
    let left = '';
    for (const segment of segmenter.segment(remaining)) {
      if (left.length + segment.segment.length > graphemeEnd) {
        break;
      }
      left += segment.segment;
      if (left.length >= limit) {
        break;
      }
    }

    if (left.length === 0) {
      const first = segmenter.segment(remaining);
      const firstEntry = first[Symbol.iterator]().next();
      if (!firstEntry.done) {
        left = firstEntry.value.segment;
      }
    }

    if (left.length === 0 || left.length > limit || hasLoneSurrogate(left)) {
      throw new ValidationError('Unable to split text safely at maxChunkLength.');
    }

    chunks.push(left);
    remaining = remaining.slice(left.length);
  }

  if (remaining.length > 0) {
    chunks.push(remaining);
  }

  return chunks;
}

export function formatOutboundMessage(
  text: string,
  options?: FormatMessageOptions,
): FormattedMessageOutput {
  if (typeof text !== 'string' || text.trim().length === 0) {
    throw new ValidationError('text must be a non-empty string.');
  }

  const maxChunkLength = validateChunkLength(options?.maxChunkLength);
  const maxInlineChunks = validateInlineChunkCap(options?.maxInlineChunks);
  const attachmentFormat = validateAttachmentFormat(options?.attachmentFormat);

  if (
    options?.forceAttachment !== undefined &&
    typeof options.forceAttachment !== 'boolean'
  ) {
    throw new ValidationError('forceAttachment must be a boolean.');
  }

  const coverText =
    options?.coverMessage === undefined
      ? DEFAULT_ARABIC_ATTACHMENT_COVER
      : options.coverMessage;
  if (
    typeof coverText !== 'string' ||
    coverText.trim().length === 0 ||
    coverText.length > DISCORD_MAX_MESSAGE_LENGTH
  ) {
    throw new ValidationError(
      'coverMessage must be non-empty and at most 2000 characters.',
    );
  }

  const filename = validateAttachmentFilename(
    options?.attachmentFilename ??
      (attachmentFormat === 'md' ? 'report.md' : 'report.txt'),
  );

  if (options?.forceAttachment === true) {
    return {
      mode: 'attachment',
      coverText,
      attachment: { filename, content: text },
    };
  }

  const chunks = splitMessage(text, maxChunkLength);
  if (chunks.length <= maxInlineChunks) {
    return { mode: 'inline', chunks };
  }

  return {
    mode: 'attachment',
    coverText,
    attachment: { filename, content: text },
  };
}
