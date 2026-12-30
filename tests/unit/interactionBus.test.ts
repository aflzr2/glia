import { afterEach, describe, expect, it, vi } from 'vitest';
import { InteractionBus } from '../../src/core/interactionBus.js';
import {
  InteractionAlreadyPendingError,
  ValidationError,
} from '../../src/types/phase1.js';

const OWNER_ID = '610106151060635649';
const OTHER_USER_ID = '999999999999999999';

describe('InteractionBus', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('validates constructor options', () => {
    expect(() => new InteractionBus({ ownerUserId: 'invalid' })).toThrow(ValidationError);
    expect(
      () => new InteractionBus({ ownerUserId: OWNER_ID, defaultTimeoutMs: 0 }),
    ).toThrow(ValidationError);
  });

  it('resolves ask_owner reply from bot_dm and clears pending state', async () => {
    const bus = new InteractionBus({ ownerUserId: OWNER_ID, defaultTimeoutMs: 10_000 });

    const waitPromise = bus.waitForOwnerReply({
      taskId: 1,
      mode: 'ask_owner',
      prompt: 'أي قسم للتذاكر؟',
    });

    expect(bus.hasPending()).toBe(true);
    expect(bus.getPending()?.taskId).toBe(1);
    expect(bus.getPending()?.mode).toBe('ask_owner');

    const res = bus.handleOwnerMessage({
      senderId: OWNER_ID,
      text: 'قسم 123456789012345678',
      source: 'bot_dm',
    });

    expect(res).toEqual({ handled: true, outcome: 'replied', taskId: 1 });
    const outcome = await waitPromise;
    expect(outcome.status).toBe('replied');
    if (outcome.status === 'replied') {
      expect(outcome.replyText).toBe('قسم 123456789012345678');
      expect(outcome.source).toBe('bot_dm');
    }
    expect(bus.hasPending()).toBe(false);
    expect(bus.getPending()).toBeNull();
  });

  it('resolves need-approval reply from user_dm with verbatim multi-word text', async () => {
    const bus = new InteractionBus({ ownerUserId: OWNER_ID, defaultTimeoutMs: 10_000 });

    const waitPromise = bus.waitForOwnerReply({
      taskId: 2,
      mode: 'need-approval',
      prompt: 'خطة الإغلاق...',
    });

    const res = bus.handleOwnerMessage({
      senderId: OWNER_ID,
      text: 'cancel only the second one and close the rest',
      source: 'user_dm',
    });

    expect(res).toEqual({ handled: true, outcome: 'replied', taskId: 2 });
    const outcome = await waitPromise;
    expect(outcome.status).toBe('replied');
    if (outcome.status === 'replied') {
      expect(outcome.replyText).toBe('cancel only the second one and close the rest');
      expect(outcome.source).toBe('user_dm');
    }
  });

  it('ignores unauthorized senders, empty messages, and idle messages', async () => {
    const bus = new InteractionBus({ ownerUserId: OWNER_ID, defaultTimeoutMs: 10_000 });

    expect(
      bus.handleOwnerMessage({ senderId: OWNER_ID, text: 'hello', source: 'bot_dm' }),
    ).toEqual({ handled: false, reason: 'no_pending_interaction' });

    const waitPromise = bus.waitForOwnerReply({
      taskId: 3,
      mode: 'ask_owner',
      prompt: 'Question?',
    });

    expect(
      bus.handleOwnerMessage({ senderId: OTHER_USER_ID, text: 'approve', source: 'bot_dm' }),
    ).toEqual({ handled: false, reason: 'unauthorized_sender' });

    expect(
      bus.handleOwnerMessage({ senderId: OWNER_ID, text: '   \n\t  ', source: 'user_dm' }),
    ).toEqual({ handled: false, reason: 'empty_message' });

    expect(bus.hasPending()).toBe(true);

    bus.handleOwnerMessage({ senderId: OWNER_ID, text: 'ok', source: 'user_dm' });
    const outcome = await waitPromise;
    expect(outcome.status).toBe('replied');
  });

  it('cancels on exact trimmed Arabic "الغ" and case-insensitive "cancel" keywords', async () => {
    const bus = new InteractionBus({ ownerUserId: OWNER_ID, defaultTimeoutMs: 10_000 });

    const p1 = bus.waitForOwnerReply({ taskId: 10, mode: 'need-approval', prompt: 'Plan 1' });
    const r1 = bus.handleOwnerMessage({ senderId: OWNER_ID, text: '  الغ  ', source: 'user_dm' });
    expect(r1).toEqual({ handled: true, outcome: 'cancelled', taskId: 10 });
    const o1 = await p1;
    expect(o1.status).toBe('cancelled');
    if (o1.status === 'cancelled') {
      expect(o1.reason).toBe('owner_keyword');
      expect(o1.source).toBe('user_dm');
    }

    const p2 = bus.waitForOwnerReply({ taskId: 11, mode: 'ask_owner', prompt: 'Plan 2' });
    const r2 = bus.handleOwnerMessage({ senderId: OWNER_ID, text: ' CaNcEl ', source: 'bot_dm' });
    expect(r2).toEqual({ handled: true, outcome: 'cancelled', taskId: 11 });
    const o2 = await p2;
    expect(o2.status).toBe('cancelled');
    if (o2.status === 'cancelled') {
      expect(o2.reason).toBe('owner_keyword');
      expect(o2.source).toBe('bot_dm');
    }
  });

  it('rejects concurrent pending waits with InteractionAlreadyPendingError', async () => {
    const bus = new InteractionBus({ ownerUserId: OWNER_ID, defaultTimeoutMs: 10_000 });
    const p1 = bus.waitForOwnerReply({ taskId: 20, mode: 'ask_owner', prompt: 'First' });

    expect(() =>
      bus.waitForOwnerReply({ taskId: 21, mode: 'ask_owner', prompt: 'Second' }),
    ).toThrow(InteractionAlreadyPendingError);

    bus.cancelPending();
    await p1;
  });

  it('times out cleanly and clears pending state', async () => {
    vi.useFakeTimers();
    const bus = new InteractionBus({ ownerUserId: OWNER_ID, defaultTimeoutMs: 5_000 });

    const waitPromise = bus.waitForOwnerReply({
      taskId: 30,
      mode: 'need-approval',
      prompt: 'Approve?',
    });

    await vi.advanceTimersByTimeAsync(5_000);
    const outcome = await waitPromise;
    expect(outcome.status).toBe('timed_out');
    if (outcome.status === 'timed_out') {
      expect(outcome.timeoutMs).toBe(5_000);
    }
    expect(bus.hasPending()).toBe(false);
  });

  it('supports cancelPending with taskId guard and AbortSignal cancellation', async () => {
    const bus = new InteractionBus({ ownerUserId: OWNER_ID, defaultTimeoutMs: 10_000 });
    const controller = new AbortController();

    const p1 = bus.waitForOwnerReply({
      taskId: 40,
      mode: 'ask_owner',
      prompt: 'Wait',
      signal: controller.signal,
    });

    expect(bus.cancelPending({ taskId: 999 })).toBe(false);
    expect(bus.hasPending()).toBe(true);

    expect(bus.cancelPending({ taskId: 40, reason: 'shutdown' })).toBe(true);
    const o1 = await p1;
    expect(o1.status).toBe('cancelled');
    if (o1.status === 'cancelled') {
      expect(o1.reason).toBe('shutdown');
    }

    const controller2 = new AbortController();
    const p2 = bus.waitForOwnerReply({
      taskId: 41,
      mode: 'ask_owner',
      prompt: 'Wait 2',
      signal: controller2.signal,
    });
    controller2.abort();
    const o2 = await p2;
    expect(o2.status).toBe('cancelled');
    expect(bus.hasPending()).toBe(false);
  });
});
