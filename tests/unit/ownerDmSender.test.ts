import { describe, expect, it, vi } from 'vitest';
import { OwnerDmSender } from '../../src/account/ownerDmSender.js';
import { PacingMiddleware } from '../../src/account/pacingMiddleware.js';
import { PlainTextGuard } from '../../src/account/plainTextGuard.js';
import {
  OwnerDmDeliveryError,
  OwnerLockError,
  PlainTextGuardError,
  UserAccountNotReadyError,
  sanitizeError,
  type OwnerDmChannelHandle,
  type OwnerDmTransport,
  type SanitizedPlainTextPayload,
} from '../../src/types/phase2.js';

const OWNER_ID = '610106151060635649';
const OTHER_ID = '999999999999999999';
const SECRET_TOKEN = 'super-secret-user-token-xyz';

function createFastPacing(): PacingMiddleware {
  return new PacingMiddleware({
    sleep: async () => {},
    random: () => 0.5,
  });
}

describe('OwnerDmSender', () => {
  it('enforces permanent owner lock before touching Discord', async () => {
    const openOwnerDmChannel = vi.fn();
    const sender = new OwnerDmSender({
      ownerUserId: OWNER_ID,
      pacingMiddleware: createFastPacing(),
      plainTextGuard: new PlainTextGuard(),
      transport: {
        assertReady: () => {},
        openOwnerDmChannel,
      },
    });

    await expect(
      sender.send('مرحبا', { recipientUserId: OTHER_ID }),
    ).rejects.toThrow(OwnerLockError);
    expect(openOwnerDmChannel).not.toHaveBeenCalled();
  });

  it('throws UserAccountNotReadyError directly when not ready', async () => {
    const sender = new OwnerDmSender({
      ownerUserId: OWNER_ID,
      pacingMiddleware: createFastPacing(),
      plainTextGuard: new PlainTextGuard(),
      transport: {
        assertReady: () => {
          throw new UserAccountNotReadyError('disconnected');
        },
        openOwnerDmChannel: vi.fn(),
      },
    });

    await expect(sender.send('تحديث')).rejects.toThrow(UserAccountNotReadyError);
  });

  it('caches DM channel across multiple sends and splits long reports into chunks', async () => {
    const sentPayloads: SanitizedPlainTextPayload[] = [];
    let msgSeq = 0;

    const dmChannel: OwnerDmChannelHandle = {
      id: 'dm-1',
      send: vi.fn(async (payload: SanitizedPlainTextPayload) => {
        sentPayloads.push(payload);
        msgSeq += 1;
        return { id: `msg-${msgSeq}` };
      }),
    };

    const openOwnerDmChannel = vi.fn(async () => dmChannel);
    const transport: OwnerDmTransport = {
      assertReady: () => {},
      openOwnerDmChannel,
    };

    const sender = new OwnerDmSender({
      ownerUserId: OWNER_ID,
      pacingMiddleware: createFastPacing(),
      plainTextGuard: new PlainTextGuard(),
      transport,
    });

    const longText = `${'أ'.repeat(1500)}\n\n${'ب'.repeat(1500)}`;
    const res1 = await sender.send(longText);
    expect(res1.mode).toBe('inline');
    expect(res1.sentChunks).toBe(2);
    expect(res1.totalChunks).toBe(2);
    expect(sender.hasCachedDmChannel()).toBe(true);
    expect(openOwnerDmChannel).toHaveBeenCalledTimes(1);

    const res2 = await sender.send('رسالة قصيرة');
    expect(res2.sentChunks).toBe(1);
    expect(openOwnerDmChannel).toHaveBeenCalledTimes(1);
    expect(sentPayloads).toHaveLength(3);
  });

  it('switches oversized reports (>4 chunks) to attachment mode with plain-text cover', async () => {
    const sentPayloads: SanitizedPlainTextPayload[] = [];
    const dmChannel: OwnerDmChannelHandle = {
      id: 'dm-2',
      send: vi.fn(async (payload: SanitizedPlainTextPayload) => {
        sentPayloads.push(payload);
        return { id: 'msg-att-1' };
      }),
    };

    const sender = new OwnerDmSender({
      ownerUserId: OWNER_ID,
      pacingMiddleware: createFastPacing(),
      plainTextGuard: new PlainTextGuard(),
      transport: {
        assertReady: () => {},
        openOwnerDmChannel: vi.fn(async () => dmChannel),
      },
    });

    const hugeText = Array.from({ length: 6 }, (_, i) => `Section ${i}\n${'x'.repeat(1800)}`).join('\n\n');
    const res = await sender.send(hugeText);
    expect(res.mode).toBe('attachment');
    expect(res.sentChunks).toBe(1);
    expect(sentPayloads[0]?.attachments?.[0]?.filename).toBe('report.md');
  });

  it('rejects embeds/components in sendPayload before hitting transport', async () => {
    const openOwnerDmChannel = vi.fn();
    const sender = new OwnerDmSender({
      ownerUserId: OWNER_ID,
      pacingMiddleware: createFastPacing(),
      plainTextGuard: new PlainTextGuard(),
      transport: {
        assertReady: () => {},
        openOwnerDmChannel,
      },
    });

    await expect(
      sender.sendPayload({ content: 'hi', embeds: [{ title: 'bad' }] }),
    ).rejects.toThrow(PlainTextGuardError);
    expect(openOwnerDmChannel).not.toHaveBeenCalled();
  });

  it('invalidates cache, halts on partial failure, and redacts USER_TOKEN', async () => {
    let callNum = 0;
    const dmChannel: OwnerDmChannelHandle = {
      id: 'dm-3',
      send: vi.fn(async () => {
        callNum += 1;
        if (callNum === 2) {
          throw new Error(`Discord error with token ${SECRET_TOKEN}`);
        }
        return { id: `msg-${callNum}` };
      }),
    };

    const sender = new OwnerDmSender({
      ownerUserId: OWNER_ID,
      pacingMiddleware: createFastPacing(),
      plainTextGuard: new PlainTextGuard(),
      transport: {
        assertReady: () => {},
        openOwnerDmChannel: vi.fn(async () => dmChannel),
        sanitizeError: (err) => sanitizeError(err, SECRET_TOKEN),
      },
    });

    const twoChunkText = `${'a'.repeat(1500)}\n\n${'b'.repeat(1500)}\n\n${'c'.repeat(1500)}`;
    let caught: unknown;
    try {
      await sender.send(twoChunkText);
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(OwnerDmDeliveryError);
    const deliveryErr = caught as OwnerDmDeliveryError;
    expect(deliveryErr.sentChunks).toBe(1);
    expect(deliveryErr.totalChunks).toBe(3);
    expect(deliveryErr.message).not.toContain(SECRET_TOKEN);
    expect(deliveryErr.message).toContain('[REDACTED]');
    expect(sender.hasCachedDmChannel()).toBe(false);
    expect(dmChannel.send).toHaveBeenCalledTimes(2);
  });
});
