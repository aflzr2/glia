import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { InvalidTaskTransitionError, TaskNotFoundError, ValidationError } from '../../src/types/phase1.js';
import { MemoryRepository } from '../../src/db/memoryRepository.js';
import { openDatabase } from '../../src/db/sqlite.js';
import { TaskRepository } from '../../src/db/taskRepository.js';
import { WatcherRepository } from '../../src/db/watcherRepository.js';

const tempDirectories: string[] = [];
const handles: Array<ReturnType<typeof openDatabase>> = [];

function temporaryPath(): string {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'glia-db-test-'));
  tempDirectories.push(directory);
  return directory;
}

function memoryDatabase(): ReturnType<typeof openDatabase> {
  const handle = openDatabase(':memory:');
  handles.push(handle);
  return handle;
}

afterEach(() => {
  for (const handle of handles.splice(0)) handle.close();
  for (const directory of tempDirectories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe('SQLite database', () => {
  it('enables WAL and required pragmas; reopen is idempotent and preserves data', () => {
    const directory = temporaryPath();
    const dbPath = path.join(directory, 'db', 'glia.sqlite');
    const first = openDatabase(dbPath);
    handles.push(first);
    first.db.prepare(`
      INSERT INTO memories (key, category, content, created_at, updated_at)
      VALUES ('persist', 'fact', 'stored', 'a', 'a')
    `).run();
    expect(first.db.pragma('journal_mode', { simple: true })).toBe('wal');
    expect(first.db.pragma('synchronous', { simple: true })).toBe(1);
    expect(first.db.pragma('busy_timeout', { simple: true })).toBe(5000);
    expect(first.db.pragma('foreign_keys', { simple: true })).toBe(1);
    expect(first.schemaVersion).toBe(1);
    first.close();
    first.close();
    expect(first.isOpen()).toBe(false);

    const second = openDatabase(dbPath);
    handles.push(second);
    expect(second.db.prepare('SELECT content FROM memories WHERE key = ?').get('persist')).toEqual({ content: 'stored' });
    expect(second.db.pragma('user_version', { simple: true })).toBe(1);
  });

  it('creates nested parent directories', () => {
    const root = temporaryPath();
    const db = openDatabase(path.join(root, 'nested', 'deeper', 'state.db'));
    handles.push(db);
    expect(db.isOpen()).toBe(true);
  });
});

describe('MemoryRepository', () => {
  it('supports CRUD, validates writes, and upserts without replacing identity or creation time', () => {
    const { db } = memoryDatabase();
    let now = new Date('2026-01-01T00:00:00.000Z');
    const repository = new MemoryRepository(db, { now: () => now });
    expect(() => repository.save({ key: ' ', category: 'fact', content: 'value' })).toThrow(ValidationError);
    expect(() => repository.save({ key: 'key', category: 'fact', content: ' ' })).toThrow(ValidationError);
    expect(() => repository.save({ key: 'key', category: 'invalid' as 'fact', content: 'value' })).toThrow(ValidationError);

    const first = repository.save({ key: '  alpha ', category: 'fact', content: ' first ' });
    now = new Date('2026-01-02T00:00:00.000Z');
    const updated = repository.save({ key: 'alpha', category: 'preference', content: ' second ' });
    expect(updated).toMatchObject({
      id: first.id,
      key: 'alpha',
      category: 'preference',
      content: 'second',
      createdAt: first.createdAt,
      updatedAt: now.toISOString(),
    });
    expect(repository.getById(first.id)).toEqual(updated);
    expect(repository.getByKey('alpha')).toEqual(updated);
    expect(repository.list({ category: 'preference' })).toEqual([updated]);
    expect(repository.deleteById(first.id)).toBe(true);
    expect(repository.deleteById(first.id)).toBe(false);
    expect(repository.deleteByKey('missing')).toBe(false);
  });

  it('searches UTF-8 text with literal LIKE metacharacters and deterministic ordering', () => {
    const { db } = memoryDatabase();
    const repository = new MemoryRepository(db, { now: () => new Date('2026-01-01T00:00:00.000Z') });
    const wildcard = repository.save({ key: 'wild', category: 'fact', content: 'literal 50%_\\ value' });
    repository.save({ key: 'percent', category: 'fact', content: 'literal 50abc value' });
    const arabic = repository.save({ key: 'عربي', category: 'fact', content: 'مرحبا بالعالم' });
    expect(repository.search('%')).toEqual([wildcard]);
    expect(repository.search('_')).toEqual([wildcard]);
    expect(repository.search('\\')).toEqual([wildcard]);
    expect(repository.search('مرحبا')).toEqual([arabic]);
    expect(repository.search('   ')).toEqual([]);
    expect(repository.list().map((record) => record.id)).toEqual([arabic.id, wildcard.id + 1, wildcard.id]);
    expect(repository.list({ limit: 1 })[0]?.id).toBe(arabic.id);
    expect(() => repository.list({ limit: 0 })).toThrow(ValidationError);
  });
});

describe('TaskRepository', () => {
  it('creates tasks, enforces transitions, and keeps terminal states immutable', () => {
    const { db } = memoryDatabase();
    let now = new Date('2026-01-01T00:00:00.000Z');
    const repository = new TaskRepository(db, { now: () => now });
    expect(() => repository.create({ prompt: ' ' })).toThrow(ValidationError);
    expect(() => repository.create({ prompt: 'task', sourceChannelId: '123' })).toThrow(ValidationError);
    const task = repository.create({ prompt: ' run this ', needApproval: true, sourceChannelId: '12345678901234567' });
    expect(task).toMatchObject({
      prompt: 'run this', needApproval: true, sourceChannelId: '12345678901234567',
      status: 'queued', completedAt: null, entityRefs: [],
    });
    expect(() => repository.transitionStatus(task.id, 'failed')).toThrow(InvalidTaskTransitionError);
    expect(() => repository.transitionStatus(999, 'running')).toThrow(TaskNotFoundError);
    expect(repository.transitionStatus(task.id, 'running').status).toBe('running');
    now = new Date('2026-01-02T00:00:00.000Z');
    const complete = repository.transitionStatus(task.id, 'completed', { summary: 'done' });
    expect(complete).toMatchObject({ status: 'completed', summary: 'done', completedAt: now.toISOString() });
    expect(() => repository.transitionStatus(task.id, 'running')).toThrow(InvalidTaskTransitionError);
    expect(() => repository.transitionStatus(task.id, 'completed', { summary: 'x'.repeat(1001) })).toThrow(ValidationError);
  });

  it('strictly validates entity references and safely degrades corrupt persisted JSON', () => {
    const { db } = memoryDatabase();
    const repository = new TaskRepository(db);
    const task = repository.create({ prompt: 'refs' });
    const validRef = { type: 'message' as const, id: '12345678901234567', label: '  message  ', channelId: '12345678901234567' };
    expect(repository.transitionStatus(task.id, 'running', { entityRefs: [validRef] }).entityRefs).toEqual([
      { ...validRef, label: 'message' },
    ]);
    const second = repository.create({ prompt: 'strict' });
    expect(() => repository.transitionStatus(second.id, 'running', {
      entityRefs: [{ type: 'user', id: '12345678901234567', label: 'user', guildId: '12345678901234567' } as never],
    })).toThrow(ValidationError);
    expect(() => repository.transitionStatus(second.id, 'running', {
      entityRefs: [{ type: 'user', id: '12345678901234567', label: 'user', channelId: '12345678901234567' }],
    })).toThrow(ValidationError);
    expect(() => repository.transitionStatus(second.id, 'running', {
      entityRefs: Array.from({ length: 51 }, () => ({ type: 'user' as const, id: '12345678901234567', label: 'user' })),
    })).toThrow(ValidationError);
    expect(() => repository.transitionStatus(second.id, 'running', { summary: 'x'.repeat(1001) })).toThrow(ValidationError);
    db.prepare('UPDATE tasks SET entity_refs_json = ? WHERE id = ?').run('{bad json', task.id);
    expect(repository.getById(task.id)?.entityRefs).toEqual([]);
    repository.transitionStatus(task.id, 'completed');
    expect(repository.getLatestTaskPointer()).toMatchObject({ entityRefs: [] });
  });

  it('reconciles all stale tasks and returns only terminal task pointers', () => {
    const { db } = memoryDatabase();
    let now = new Date('2026-01-01T00:00:00.000Z');
    const repository = new TaskRepository(db, { now: () => now });
    const queued = repository.create({ prompt: 'queued' });
    const running = repository.create({ prompt: 'running' });
    repository.transitionStatus(running.id, 'running');
    const waiting = repository.create({ prompt: 'waiting' });
    repository.transitionStatus(waiting.id, 'running');
    repository.transitionStatus(waiting.id, 'waiting_owner');
    now = new Date('2026-01-02T00:00:00.000Z');
    expect(repository.reconcileStaleTasks()).toEqual({
      reconciledCount: 3,
      taskIds: [queued.id, running.id, waiting.id],
    });
    expect(repository.getById(queued.id)?.summary).toBe('Task interrupted by unexpected process restart.');
    expect(repository.getLatestTaskPointer()).toMatchObject({ taskId: waiting.id, status: 'failed' });
    expect(repository.getLatestTaskPointer({ excludeTaskId: waiting.id })?.taskId).toBe(running.id);
    const onlyNonterminal = repository.create({ prompt: 'new queued' });
    expect(repository.getLatestTaskPointer({ excludeTaskId: waiting.id })).not.toMatchObject({ taskId: onlyNonterminal.id });
  });

  it('searches history with escaped LIKE and validates limits, remaining fast beyond 1,000 rows', () => {
    const { db } = memoryDatabase();
    const repository = new TaskRepository(db, { now: () => new Date('2026-01-01T00:00:00.000Z') });
    const insert = db.prepare(`
      INSERT INTO tasks (prompt, need_approval, status, summary, entity_refs_json, created_at)
      VALUES (?, 0, 'queued', NULL, '[]', ?)
    `);
    const insertMany = db.transaction(() => {
      for (let index = 0; index < 1100; index += 1) {
        insert.run(`row ${index}`, '2026-01-01T00:00:00.000Z');
      }
      insert.run('contains literal 50%_\\ sequence', '2026-01-01T00:00:00.000Z');
    });
    insertMany();
    expect(repository.searchHistory('%')).toHaveLength(1);
    expect(repository.searchHistory('_')).toHaveLength(1);
    expect(repository.searchHistory('\\')).toHaveLength(1);
    expect(repository.searchHistory('  ')).toEqual([]);
    expect(() => repository.searchHistory('row', { limit: 0 })).toThrow(ValidationError);
    const started = performance.now();
    expect(repository.searchHistory('row 10', { limit: 10 })).toHaveLength(10);
    expect(performance.now() - started).toBeLessThan(50);
  });
});

describe('WatcherRepository', () => {
  it('creates, lists deterministically, toggles, sets active state, and deletes', () => {
    const { db } = memoryDatabase();
    let now = new Date('2026-01-01T00:00:00.000Z');
    const repository = new WatcherRepository(db, { now: () => now });
    expect(() => repository.create('  ')).toThrow(ValidationError);
    const first = repository.create(' first ');
    const second = repository.create('second');
    expect(first.ruleText).toBe('first');
    expect(repository.listAll().map((record) => record.id)).toEqual([first.id, second.id]);
    now = new Date('2026-01-02T00:00:00.000Z');
    expect(repository.toggleActive(first.id)?.isActive).toBe(false);
    expect(repository.getById(first.id)?.updatedAt).toBe(now.toISOString());
    expect(repository.listActive().map((record) => record.id)).toEqual([second.id]);
    expect(repository.setActive(first.id, true)?.isActive).toBe(true);
    expect(repository.listActive().map((record) => record.id)).toEqual([first.id, second.id]);
    expect(repository.toggleActive(999)).toBeNull();
    expect(repository.deleteById(second.id)).toBe(true);
    expect(repository.deleteById(second.id)).toBe(false);
  });
});
