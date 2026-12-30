import { afterEach, describe, expect, it, vi } from 'vitest';
import { InteractionBus } from '../../src/core/interactionBus.js';
import { TaskQueue } from '../../src/core/taskQueue.js';
import { openDatabase, type SqliteDatabase } from '../../src/db/sqlite.js';
import { TaskRepository } from '../../src/db/taskRepository.js';
import { QueueShutdownError } from '../../src/types/phase1.js';

const OWNER_ID = '610106151060635649';

function createDeferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('TaskQueue', () => {
  const openDbs: SqliteDatabase[] = [];

  function setupDb(): { sqlite: SqliteDatabase; repo: TaskRepository } {
    const sqlite = openDatabase(':memory:');
    openDbs.push(sqlite);
    return { sqlite, repo: new TaskRepository(sqlite.db) };
  }

  afterEach(() => {
    while (openDbs.length > 0) {
      openDbs.pop()?.close();
    }
  });

  it('executes tasks strictly sequentially in FIFO order (concurrency = 1)', async () => {
    const { repo } = setupDb();
    const bus = new InteractionBus({ ownerUserId: OWNER_ID });
    const events: string[] = [];
    let runningCount = 0;
    let maxConcurrent = 0;

    const queue = new TaskQueue({
      taskRepository: repo,
      interactionBus: bus,
      executor: async ({ task }) => {
        runningCount += 1;
        maxConcurrent = Math.max(maxConcurrent, runningCount);
        events.push(`start:${task.id}:${task.prompt}`);
        await new Promise((r) => setTimeout(r, 15));
        events.push(`end:${task.id}`);
        runningCount -= 1;
        return { summary: `Done ${task.prompt}` };
      },
    });

    const t1 = queue.enqueue({ prompt: 'first' });
    const t2 = queue.enqueue({ prompt: 'second' });
    const t3 = queue.enqueue({ prompt: 'third' });

    await queue.whenIdle();

    expect(maxConcurrent).toBe(1);
    expect(events).toEqual([
      `start:${t1.id}:first`,
      `end:${t1.id}`,
      `start:${t2.id}:second`,
      `end:${t2.id}`,
      `start:${t3.id}:third`,
      `end:${t3.id}`,
    ]);

    expect(repo.getById(t1.id)?.status).toBe('completed');
    expect(repo.getById(t2.id)?.status).toBe('completed');
    expect(repo.getById(t3.id)?.status).toBe('completed');
  });

  it('supports multiple running <-> waiting_owner cycles via waitForOwner', async () => {
    const { repo } = setupDb();
    const bus = new InteractionBus({ ownerUserId: OWNER_ID, defaultTimeoutMs: 5_000 });
    const replies: string[] = [];

    const queue = new TaskQueue({
      taskRepository: repo,
      interactionBus: bus,
      executor: async ({ waitForOwner }) => {
        const r1 = await waitForOwner({ mode: 'ask_owner', prompt: 'Q1?' });
        if (r1.status === 'replied') replies.push(r1.replyText);

        const r2 = await waitForOwner({ mode: 'need-approval', prompt: 'Approve?' });
        if (r2.status === 'replied') replies.push(r2.replyText);

        return { summary: `Replies: ${replies.join(', ')}` };
      },
    });

    const task = queue.enqueue({ prompt: 'multi-cycle', needApproval: true });

    // Wait for first pause
    await vi.waitFor(() => expect(bus.hasPending()).toBe(true));
    expect(repo.getById(task.id)?.status).toBe('waiting_owner');
    bus.handleOwnerMessage({ senderId: OWNER_ID, text: 'ans1', source: 'bot_dm' });

    // Wait for second pause
    await vi.waitFor(() => expect(bus.getPending()?.mode).toBe('need-approval'));
    expect(repo.getById(task.id)?.status).toBe('waiting_owner');
    bus.handleOwnerMessage({ senderId: OWNER_ID, text: 'اعتمد', source: 'user_dm' });

    await queue.whenIdle();

    expect(replies).toEqual(['ans1', 'اعتمد']);
    const persisted = repo.getById(task.id);
    expect(persisted?.status).toBe('completed');
    expect(persisted?.summary).toBe('Replies: ans1, اعتمد');
  });

  it('cancels active waiting task within <100ms, awaits settlement, and preserves cancelled against late return', async () => {
    const { repo } = setupDb();
    const bus = new InteractionBus({ ownerUserId: OWNER_ID, defaultTimeoutMs: 10_000 });
    const secondStarted = createDeferred<void>();
    const order: string[] = [];

    const queue = new TaskQueue({
      taskRepository: repo,
      interactionBus: bus,
      executor: async ({ task, waitForOwner }) => {
        order.push(`start:${task.id}`);
        if (task.prompt === 'first') {
          await waitForOwner({ mode: 'ask_owner', prompt: 'Hold' });
          // Simulate late return after cancel
          order.push(`settled:${task.id}`);
          return { status: 'completed', summary: 'Late completion must not overwrite cancel' };
        }
        secondStarted.resolve();
        order.push(`settled:${task.id}`);
        return { summary: 'Second done' };
      },
    });

    const t1 = queue.enqueue({ prompt: 'first' });
    const t2 = queue.enqueue({ prompt: 'second' });

    await vi.waitFor(() => expect(bus.hasPending()).toBe(true));

    const startMs = Date.now();
    const cancelResult = await queue.cancelActive('Cancelled by /cancel');
    const elapsedMs = Date.now() - startMs;

    expect(elapsedMs).toBeLessThan(100);
    expect(cancelResult.cancelled).toBe(true);
    if (cancelResult.cancelled) {
      expect(cancelResult.task.id).toBe(t1.id);
      expect(cancelResult.task.status).toBe('cancelled');
    }

    await secondStarted.promise;
    await queue.whenIdle();

    expect(order).toEqual([`start:${t1.id}`, `settled:${t1.id}`, `start:${t2.id}`, `settled:${t2.id}`]);
    expect(repo.getById(t1.id)?.status).toBe('cancelled');
    expect(repo.getById(t2.id)?.status).toBe('completed');
  });

  it('cancels queued task without interrupting active task and handles unknown/terminal IDs', async () => {
    const { repo } = setupDb();
    const bus = new InteractionBus({ ownerUserId: OWNER_ID });
    const gate = createDeferred<void>();

    const queue = new TaskQueue({
      taskRepository: repo,
      interactionBus: bus,
      executor: async ({ task }) => {
        if (task.prompt === 'active') {
          await gate.promise;
        }
        return { summary: 'ok' };
      },
    });

    const t1 = queue.enqueue({ prompt: 'active' });
    const t2 = queue.enqueue({ prompt: 'queued-to-cancel' });

    const snap = queue.getSnapshot();
    expect(snap.activeTask?.id).toBe(t1.id);
    expect(snap.queuedCount).toBe(1);

    const cancelQueued = await queue.cancelTask(t2.id);
    expect(cancelQueued.cancelled).toBe(true);
    expect(repo.getById(t2.id)?.status).toBe('cancelled');

    const cancelAgain = await queue.cancelTask(t2.id);
    expect(cancelAgain).toMatchObject({ cancelled: false, reason: 'already_terminal' });

    const cancelMissing = await queue.cancelTask(99999);
    expect(cancelMissing).toEqual({ cancelled: false, reason: 'not_found' });

    gate.resolve();
    await queue.whenIdle();
    expect(repo.getById(t1.id)?.status).toBe('completed');
  });

  it('isolates executor errors and marks interaction timeout as failed', async () => {
    const { repo } = setupDb();
    const bus = new InteractionBus({ ownerUserId: OWNER_ID, defaultTimeoutMs: 25 });

    const queue = new TaskQueue({
      taskRepository: repo,
      interactionBus: bus,
      executor: async ({ task, waitForOwner }) => {
        if (task.prompt === 'throws') {
          throw new Error('Boom failure');
        }
        if (task.prompt === 'times-out') {
          const outcome = await waitForOwner({ mode: 'ask_owner', prompt: 'Slow?' });
          expect(outcome.status).toBe('timed_out');
          return;
        }
        return { summary: 'Recovered next task' };
      },
    });

    const t1 = queue.enqueue({ prompt: 'throws' });
    const t2 = queue.enqueue({ prompt: 'times-out' });
    const t3 = queue.enqueue({ prompt: 'succeeds' });

    await queue.whenIdle();

    expect(repo.getById(t1.id)?.status).toBe('failed');
    expect(repo.getById(t1.id)?.summary).toContain('Boom failure');
    expect(repo.getById(t2.id)?.status).toBe('failed');
    expect(repo.getById(t2.id)?.summary).toContain('timed out');
    expect(repo.getById(t3.id)?.status).toBe('completed');
  });

  it('handles owner keyword cancellation during waitForOwner and graceful shutdown', async () => {
    const { repo } = setupDb();
    const bus = new InteractionBus({ ownerUserId: OWNER_ID, defaultTimeoutMs: 5_000 });

    const queue = new TaskQueue({
      taskRepository: repo,
      interactionBus: bus,
      executor: async ({ waitForOwner }) => {
        await waitForOwner({ mode: 'need-approval', prompt: 'Proceed?' });
        return { status: 'completed', summary: 'Should be ignored' };
      },
    });

    const t1 = queue.enqueue({ prompt: 'keyword-cancel' });
    await vi.waitFor(() => expect(bus.hasPending()).toBe(true));
    bus.handleOwnerMessage({ senderId: OWNER_ID, text: 'الغ', source: 'user_dm' });
    await queue.whenIdle();
    expect(repo.getById(t1.id)?.status).toBe('cancelled');

    const t2 = queue.enqueue({ prompt: 'active-at-shutdown' });
    const t3 = queue.enqueue({ prompt: 'queued-at-shutdown' });
    await vi.waitFor(() => expect(bus.hasPending()).toBe(true));

    await queue.shutdown();

    expect(repo.getById(t2.id)?.status).toBe('cancelled');
    expect(repo.getById(t3.id)?.status).toBe('cancelled');
    expect(() => queue.enqueue({ prompt: 'after-shutdown' })).toThrow(QueueShutdownError);
  });
});
