import { describe, expect, it } from 'vitest';
import {
  PlainTextGuard,
  sanitizePlainTextPayload,
  toSelfbotSendOptions,
} from '../../src/account/plainTextGuard.js';
import {
  MAX_PLAIN_TEXT_ATTACHMENT_BYTES,
  PlainTextGuardError,
  type OutboundMessageInput,
} from '../../src/types/phase2.js';

const REPLY_ID = '1424000843795136645';
const guard = new PlainTextGuard();

function expectGuardFailure(payload: unknown, reason: string): void {
  let thrown: unknown;
  try {
    guard.validate(payload as OutboundMessageInput);
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toBeInstanceOf(PlainTextGuardError);
  expect(thrown).toMatchObject({ reason });
}

describe('PlainTextGuard', () => {
  it('keeps plain text and a valid reply reference', () => {
    expect(
      guard.validate({ content: 'hello', replyToMessageId: REPLY_ID }),
    ).toEqual({ content: 'hello', replyToMessageId: REPLY_ID });
  });

  it.each(['report.txt', 'notes.md', 'REPORT.MD'])(
    'accepts a plain-text attachment named %s',
    (filename) => {
      const sanitized = sanitizePlainTextPayload({
        attachments: [{ filename, content: 'plain text' }],
      });
      expect(sanitized.attachments?.[0]).toMatchObject({
        filename,
        content: Buffer.from('plain text'),
        sizeBytes: Buffer.byteLength('plain text'),
      });
    },
  );

  it('strips empty rich fields and returns only populated allowed fields', () => {
    const sanitized = guard.validate({
      content: 'hello',
      replyToMessageId: REPLY_ID,
      embeds: [],
      embed: null,
      components: [],
      stickers: null,
      poll: [],
      activity: undefined,
      forward: null,
      buttons: [],
      actionRows: null,
      files: [],
      ignoredUndefined: undefined,
    });

    expect(sanitized).toEqual({
      content: 'hello',
      replyToMessageId: REPLY_ID,
    });
    expect(Object.isFrozen(sanitized)).toBe(true);
    expect(Object.keys(sanitized)).toEqual(['content', 'replyToMessageId']);
  });

  it.each([
    ['embeds', { embeds: [{}] }, 'embeds_forbidden'],
    ['embed', { embed: {} }, 'embeds_forbidden'],
    ['components', { components: [{}] }, 'components_forbidden'],
    ['stickers', { stickers: ['sticker'] }, 'rich_field_forbidden'],
    ['poll', { poll: {} }, 'rich_field_forbidden'],
    ['activity', { activity: {} }, 'rich_field_forbidden'],
    ['forward', { forward: {} }, 'rich_field_forbidden'],
    ['buttons', { buttons: [{}] }, 'rich_field_forbidden'],
    ['files', { files: ['file'] }, 'rich_field_forbidden'],
  ])('rejects non-empty %s', (_field, extra, reason) => {
    expectGuardFailure({ content: 'hello', ...extra }, reason);
  });

  it('rejects unknown fields with defined values', () => {
    expectGuardFailure({ content: 'hello', ephemeral: true }, 'unknown_field');
    expectGuardFailure({ content: 'hello', custom: null }, 'unknown_field');
  });

  it('rejects malformed and oversized content', () => {
    expectGuardFailure({ content: 42 }, 'invalid_content');
    expectGuardFailure({ content: 'x'.repeat(2_001) }, 'content_too_long');
    expectGuardFailure({ content: '   ' }, 'empty_payload');
  });

  it('rejects empty and malformed payloads and reply references', () => {
    expectGuardFailure(null, 'invalid_payload');
    expectGuardFailure([], 'invalid_payload');
    expectGuardFailure({}, 'empty_payload');
    expectGuardFailure({ content: 'hello', replyToMessageId: 'bad' }, 'invalid_reply_target');
  });

  it.each([
    ['image extension', 'image.png', 'plain text', 'disallowed_attachment_type'],
    ['executable extension', 'program.exe', 'plain text', 'disallowed_attachment_type'],
    ['path traversal', '../a.md', 'plain text', 'invalid_attachment_filename'],
    ['whitespace-only stem', '   .md', 'plain text', 'invalid_attachment_filename'],
    ['empty filename', '', 'plain text', 'invalid_attachment_filename'],
    ['empty content', 'empty.txt', '', 'empty_attachment'],
    [
      'oversized content',
      'large.txt',
      Buffer.alloc(MAX_PLAIN_TEXT_ATTACHMENT_BYTES + 1),
      'attachment_too_large',
    ],
  ])('rejects an attachment with %s', (_case, filename, content, reason) => {
    expectGuardFailure(
      { attachments: [{ filename, content }] },
      reason,
    );
  });

  it('rejects invalid attachment shapes and non-string/non-Buffer data', () => {
    expectGuardFailure({ attachments: 'file.txt' }, 'invalid_attachment');
    expectGuardFailure({ attachments: [null] }, 'invalid_attachment');
    expectGuardFailure(
      { attachments: [{ filename: 'file.txt', content: 1 }] },
      'invalid_attachment',
    );
  });

  it('converts sanitized attachments and replies without rich send options', () => {
    const payload = guard.validate({
      content: 'hello',
      replyToMessageId: REPLY_ID,
      attachments: [{ filename: 'readme.md', content: '# title' }],
    });
    const options = toSelfbotSendOptions(payload);

    expect(options).toEqual({
      content: 'hello',
      files: [{ attachment: Buffer.from('# title'), name: 'readme.md' }],
      reply: { messageReference: REPLY_ID },
    });
    expect(options).not.toHaveProperty('embeds');
    expect(options).not.toHaveProperty('components');
    expect(options).not.toHaveProperty('stickers');
    expect(options).not.toHaveProperty('poll');
  });

  it('exposes PlainTextGuardError for rejected inputs', () => {
    try {
      guard.validate({ content: 'hello', embeds: [{}] });
      throw new Error('expected PlainTextGuardError');
    } catch (error) {
      expect(error).toBeInstanceOf(PlainTextGuardError);
      expect(error).toMatchObject({ reason: 'embeds_forbidden', offendingFields: ['embeds'] });
    }
  });
});
