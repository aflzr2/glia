import { describe, expect, it } from 'vitest';
import {
  buildChannelLink,
  buildMessageLink,
  formatOutboundMessage,
  splitMessage,
} from '../../src/core/messageFormatter.js';
import {
  DEFAULT_ARABIC_ATTACHMENT_COVER,
  DEFAULT_INLINE_CHUNK_CAP,
} from '../../src/types/phase2.js';
import { ValidationError } from '../../src/types/phase1.js';

const GUILD_ID = '123456789012345678';
const CHANNEL_ID = '234567890123456789';
const MESSAGE_ID = '345678901234567890';

describe('messageFormatter', () => {
  describe('Discord link builders', () => {
    it('builds exact channel and message links', () => {
      expect(buildChannelLink(GUILD_ID, CHANNEL_ID)).toBe(
        `https://discord.com/channels/${GUILD_ID}/${CHANNEL_ID}`,
      );
      expect(buildMessageLink(GUILD_ID, CHANNEL_ID, MESSAGE_ID)).toBe(
        `https://discord.com/channels/${GUILD_ID}/${CHANNEL_ID}/${MESSAGE_ID}`,
      );
    });

    it('rejects invalid snowflakes', () => {
      expect(() => buildChannelLink('123', CHANNEL_ID)).toThrow(ValidationError);
      expect(() => buildChannelLink(GUILD_ID, '123x')).toThrow(ValidationError);
      expect(() => buildMessageLink(GUILD_ID, CHANNEL_ID, '')).toThrow(
        ValidationError,
      );
    });
  });

  describe('splitMessage', () => {
    it('rejects empty text and invalid chunk lengths', () => {
      expect(() => splitMessage('')).toThrow(ValidationError);
      expect(() => splitMessage('   ')).toThrow(ValidationError);
      expect(() => splitMessage('text', 0)).toThrow(ValidationError);
      expect(() => splitMessage('text', 2001)).toThrow(ValidationError);
      expect(() => splitMessage('text', 1.5)).toThrow(ValidationError);
    });

    it('returns short text unchanged', () => {
      expect(splitMessage('  hello  ', 20)).toEqual(['  hello  ']);
    });

    it('uses paragraph, line, and whitespace boundaries in priority order', () => {
      expect(splitMessage('first\n\nsecond', 8)).toEqual(['first', 'second']);
      expect(splitMessage('first\nsecond', 8)).toEqual(['first', 'second']);
      expect(splitMessage('hello world', 8)).toEqual(['hello', 'world']);
      expect(splitMessage('one  two', 5)).toEqual(['one', 'two']);
    });

    it('trims only separating whitespace', () => {
      const chunks = splitMessage('  alpha \n\n beta  ', 8);
      expect(chunks.join('')).not.toContain('\n\n');
      expect(chunks.every((chunk) => chunk.length <= 8)).toBe(true);
    });

    it('preserves grapheme clusters and emoji', () => {
      const text = `A👨‍👩‍👧‍👦B${'x'.repeat(30)}`;
      const chunks = splitMessage(text, 20);
      expect(chunks.join('')).toBe(text);
      expect(chunks.every((chunk) => chunk.length <= 20)).toBe(true);
      expect(chunks.join('')).not.toMatch(/[\uD800-\uDFFF](?![\uDC00-\uDFFF])/u);
    });

    it('preserves Arabic combining marks as graphemes', () => {
      const text = 'مَرْحَبًا'.repeat(20);
      const chunks = splitMessage(text, 10);
      expect(chunks.join('')).toBe(text);
      expect(chunks.every((chunk) => chunk.length <= 10)).toBe(true);
    });

    it('does not cut Discord links when an earlier boundary exists', () => {
      const link = `https://discord.com/channels/${GUILD_ID}/${CHANNEL_ID}/${MESSAGE_ID}`;
      const chunks = splitMessage(`قبل الرابط\n${link}\nبعد الرابط`, 100);
      expect(chunks.some((chunk) => chunk.includes(link))).toBe(true);
      expect(chunks.join('')).toContain(link);
    });
  });

  describe('formatOutboundMessage', () => {
    it('returns inline chunks below the default cap', () => {
      expect(formatOutboundMessage('hello')).toEqual({
        mode: 'inline',
        chunks: ['hello'],
      });
    });

    it('uses attachment fallback above four inline chunks', () => {
      const text = Array.from(
        { length: DEFAULT_INLINE_CHUNK_CAP + 1 },
        (_, i) => `chunk-${i}-${'x'.repeat(30)}`,
      ).join('\n');
      const result = formatOutboundMessage(text, { maxChunkLength: 40 });
      expect(result.mode).toBe('attachment');
      if (result.mode === 'attachment') {
        expect(result.coverText).toBe(DEFAULT_ARABIC_ATTACHMENT_COVER);
        expect(result.attachment.filename).toBe('report.md');
        expect(result.attachment.content).toBe(text);
      }
    });

    it('supports forced attachments and txt filenames', () => {
      const result = formatOutboundMessage('report text', {
        forceAttachment: true,
        attachmentFormat: 'txt',
        attachmentFilename: 'my-report.txt',
        coverMessage: 'full report',
      });
      expect(result).toEqual({
        mode: 'attachment',
        coverText: 'full report',
        attachment: { filename: 'my-report.txt', content: 'report text' },
      });
    });

    it('validates options and filenames', () => {
      expect(() =>
        formatOutboundMessage('text', { maxInlineChunks: 0 }),
      ).toThrow(ValidationError);
      expect(() =>
        formatOutboundMessage('text', { attachmentFilename: '../bad.md' }),
      ).toThrow(ValidationError);
      expect(() =>
        formatOutboundMessage('text', { attachmentFilename: '.secret.md' }),
      ).toThrow(ValidationError);
      expect(() =>
        formatOutboundMessage('text', { attachmentFilename: 'report.pdf' }),
      ).toThrow(ValidationError);
      expect(() =>
        formatOutboundMessage('text', { coverMessage: '   ' }),
      ).toThrow(ValidationError);
      expect(() =>
        formatOutboundMessage('text', { coverMessage: 'x'.repeat(2001) }),
      ).toThrow(ValidationError);
    });
  });
});
