import { DISCORD_SNOWFLAKE_REGEX } from '../types/phase1.js';
import {
  DISCORD_MAX_MESSAGE_LENGTH,
  MAX_PLAIN_TEXT_ATTACHMENT_BYTES,
  PlainTextGuardError,
  type OutboundMessageInput,
  type SanitizedPlainTextAttachment,
  type SanitizedPlainTextPayload,
  type SelfbotPlainTextSendOptions,
} from '../types/phase2.js';

const FORBIDDEN_RICH_KEYS = new Set([
  'stickers',
  'poll',
  'activity',
  'forward',
  'buttons',
  'actionRows',
  'files',
]);

const KNOWN_KEYS = new Set([
  'content',
  'attachments',
  'replyToMessageId',
  'embeds',
  'embed',
  'components',
  ...FORBIDDEN_RICH_KEYS,
]);

// eslint-disable-next-line no-control-regex
const CONTROL_CHAR_REGEX = /[\x00-\x1f\x7f]/;

function isEmptyOrNullish(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    (Array.isArray(value) && value.length === 0)
  );
}

export function validatePlainTextAttachmentFilename(filename: unknown): string {
  if (typeof filename !== 'string' || filename.length === 0) {
    throw new PlainTextGuardError('invalid_attachment_filename', ['attachments']);
  }

  if (
    filename !== filename.trim() ||
    filename.includes('/') ||
    filename.includes('\\') ||
    filename.includes('..') ||
    CONTROL_CHAR_REGEX.test(filename)
  ) {
    throw new PlainTextGuardError('invalid_attachment_filename', ['attachments']);
  }

  const lastDot = filename.lastIndexOf('.');
  if (lastDot <= 0) {
    throw new PlainTextGuardError('invalid_attachment_filename', ['attachments']);
  }

  const ext = filename.slice(lastDot + 1).toLowerCase();
  if (ext !== 'txt' && ext !== 'md') {
    throw new PlainTextGuardError('disallowed_attachment_type', ['attachments']);
  }

  const stem = filename.slice(0, lastDot);
  if (stem.trim().length === 0 || stem.startsWith('.')) {
    throw new PlainTextGuardError('invalid_attachment_filename', ['attachments']);
  }

  return filename;
}

export function sanitizePlainTextPayload(
  payload: OutboundMessageInput,
): SanitizedPlainTextPayload {
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new PlainTextGuardError('invalid_payload');
  }

  for (const key of Object.keys(payload)) {
    const value = payload[key];

    if (key === 'embeds') {
      if (!isEmptyOrNullish(value)) {
        throw new PlainTextGuardError('embeds_forbidden', ['embeds']);
      }
      continue;
    }

    if (key === 'embed') {
      if (value !== undefined && value !== null) {
        throw new PlainTextGuardError('embeds_forbidden', ['embed']);
      }
      continue;
    }

    if (key === 'components') {
      if (!isEmptyOrNullish(value)) {
        throw new PlainTextGuardError('components_forbidden', ['components']);
      }
      continue;
    }

    if (FORBIDDEN_RICH_KEYS.has(key)) {
      if (!isEmptyOrNullish(value)) {
        throw new PlainTextGuardError('rich_field_forbidden', [key]);
      }
      continue;
    }

    if (!KNOWN_KEYS.has(key) && value !== undefined) {
      throw new PlainTextGuardError('unknown_field', [key]);
    }
  }

  let validatedContent: string | undefined;
  if (payload.content !== undefined && payload.content !== null) {
    if (typeof payload.content !== 'string') {
      throw new PlainTextGuardError('invalid_content', ['content']);
    }
    if (payload.content.length > DISCORD_MAX_MESSAGE_LENGTH) {
      throw new PlainTextGuardError('content_too_long', ['content']);
    }
    validatedContent = payload.content;
  }

  let validatedReplyTo: string | undefined;
  if (
    payload.replyToMessageId !== undefined &&
    payload.replyToMessageId !== null
  ) {
    if (
      typeof payload.replyToMessageId !== 'string' ||
      !DISCORD_SNOWFLAKE_REGEX.test(payload.replyToMessageId)
    ) {
      throw new PlainTextGuardError('invalid_reply_target', ['replyToMessageId']);
    }
    validatedReplyTo = payload.replyToMessageId;
  }

  let validatedAttachments: SanitizedPlainTextAttachment[] | undefined;
  if (payload.attachments !== undefined && payload.attachments !== null) {
    if (!Array.isArray(payload.attachments)) {
      throw new PlainTextGuardError('invalid_attachment', ['attachments']);
    }

    const list: SanitizedPlainTextAttachment[] = [];
    for (const item of payload.attachments) {
      if (item === null || typeof item !== 'object') {
        throw new PlainTextGuardError('invalid_attachment', ['attachments']);
      }
      const filename = validatePlainTextAttachmentFilename(item.filename);

      let buffer: Buffer;
      if (typeof item.content === 'string') {
        buffer = Buffer.from(item.content, 'utf8');
      } else if (Buffer.isBuffer(item.content)) {
        buffer = Buffer.from(item.content);
      } else {
        throw new PlainTextGuardError('invalid_attachment', ['attachments']);
      }

      if (buffer.byteLength === 0) {
        throw new PlainTextGuardError('empty_attachment', ['attachments']);
      }
      if (buffer.byteLength > MAX_PLAIN_TEXT_ATTACHMENT_BYTES) {
        throw new PlainTextGuardError('attachment_too_large', ['attachments']);
      }

      list.push(
        Object.freeze({
          filename,
          content: buffer,
          sizeBytes: buffer.byteLength,
        }),
      );
    }

    if (list.length > 0) {
      validatedAttachments = list;
    }
  }

  const hasContent =
    validatedContent !== undefined && validatedContent.trim().length > 0;
  const hasAttachments =
    validatedAttachments !== undefined && validatedAttachments.length > 0;

  if (!hasContent && !hasAttachments) {
    throw new PlainTextGuardError('empty_payload');
  }

  const result: {
    content?: string;
    attachments?: readonly SanitizedPlainTextAttachment[];
    replyToMessageId?: string;
  } = {};

  if (hasContent && validatedContent !== undefined) {
    result.content = validatedContent;
  }
  if (hasAttachments && validatedAttachments !== undefined) {
    result.attachments = Object.freeze(validatedAttachments);
  }
  if (validatedReplyTo !== undefined) {
    result.replyToMessageId = validatedReplyTo;
  }

  return Object.freeze(result);
}

export function toSelfbotSendOptions(
  payload: SanitizedPlainTextPayload,
): SelfbotPlainTextSendOptions {
  const options: {
    content?: string;
    files?: ReadonlyArray<{ readonly attachment: Buffer; readonly name: string }>;
    reply?: { readonly messageReference: string };
  } = {};

  if (payload.content !== undefined) {
    options.content = payload.content;
  }
  if (payload.attachments !== undefined && payload.attachments.length > 0) {
    options.files = payload.attachments.map((att) => ({
      attachment: att.content,
      name: att.filename,
    }));
  }
  if (payload.replyToMessageId !== undefined) {
    options.reply = { messageReference: payload.replyToMessageId };
  }

  return Object.freeze(options);
}

export class PlainTextGuard {
  validate(payload: OutboundMessageInput): SanitizedPlainTextPayload {
    return sanitizePlainTextPayload(payload);
  }
}
