import type Database from 'better-sqlite3';
import {
  MEMORY_CATEGORIES,
  ValidationError,
  type ListMemoriesOptions,
  type MemoryCategory,
  type MemoryRecord,
  type SaveMemoryInput,
} from '../types/phase1.js';

export interface MemoryRepositoryOptions {
  now?: () => Date;
}

interface MemoryRow {
  id: number;
  key: string;
  category: MemoryCategory;
  content: string;
  created_at: string;
  updated_at: string;
}

function isMemoryCategory(value: unknown): value is MemoryCategory {
  return typeof value === 'string' && MEMORY_CATEGORIES.includes(value as MemoryCategory);
}

function validateLimit(limit: number | undefined): void {
  if (limit !== undefined && (!Number.isSafeInteger(limit) || limit <= 0)) {
    throw new ValidationError('limit must be a positive safe integer.');
  }
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

function toRecord(row: MemoryRow): MemoryRecord {
  return {
    id: row.id,
    key: row.key,
    category: row.category,
    content: row.content,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class MemoryRepository {
  private readonly now: () => Date;

  constructor(private readonly db: Database.Database, options: MemoryRepositoryOptions = {}) {
    this.now = options.now ?? (() => new Date());
  }

  save(input: SaveMemoryInput): MemoryRecord {
    if (typeof input.key !== 'string' || input.key.trim().length === 0) {
      throw new ValidationError('key must be a non-empty string.');
    }
    if (!isMemoryCategory(input.category)) {
      throw new ValidationError('category is invalid.');
    }
    if (typeof input.content !== 'string' || input.content.trim().length === 0) {
      throw new ValidationError('content must be a non-empty string.');
    }

    const key = input.key.trim();
    const content = input.content.trim();
    const timestamp = this.now().toISOString();
    this.db.prepare(`
      INSERT INTO memories (key, category, content, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET
        category = excluded.category,
        content = excluded.content,
        updated_at = excluded.updated_at
    `).run(key, input.category, content, timestamp, timestamp);

    return this.getByKey(key)!;
  }

  getById(id: number): MemoryRecord | null {
    const row = this.db.prepare('SELECT * FROM memories WHERE id = ?').get(id) as MemoryRow | undefined;
    return row ? toRecord(row) : null;
  }

  getByKey(key: string): MemoryRecord | null {
    const row = this.db.prepare('SELECT * FROM memories WHERE key = ?').get(key) as MemoryRow | undefined;
    return row ? toRecord(row) : null;
  }

  list(options: ListMemoriesOptions = {}): MemoryRecord[] {
    validateLimit(options.limit);
    if (options.category !== undefined && !isMemoryCategory(options.category)) {
      throw new ValidationError('category is invalid.');
    }

    const conditions: string[] = [];
    const params: (string | number)[] = [];
    if (options.category !== undefined) {
      conditions.push('category = ?');
      params.push(options.category);
    }
    let sql = 'SELECT * FROM memories';
    if (conditions.length > 0) sql += ` WHERE ${conditions.join(' AND ')}`;
    sql += ' ORDER BY updated_at DESC, id DESC';
    if (options.limit !== undefined) {
      sql += ' LIMIT ?';
      params.push(options.limit);
    }

    return (this.db.prepare(sql).all(...params) as MemoryRow[]).map(toRecord);
  }

  search(query: string, options: ListMemoriesOptions = {}): MemoryRecord[] {
    validateLimit(options.limit);
    if (options.category !== undefined && !isMemoryCategory(options.category)) {
      throw new ValidationError('category is invalid.');
    }
    const trimmedQuery = query.trim();
    if (trimmedQuery.length === 0) return [];

    const conditions = ['(key LIKE ? ESCAPE \'\\\' OR content LIKE ? ESCAPE \'\\\')'];
    const pattern = `%${escapeLike(trimmedQuery)}%`;
    const params: (string | number)[] = [pattern, pattern];
    if (options.category !== undefined) {
      conditions.push('category = ?');
      params.push(options.category);
    }
    let sql = `SELECT * FROM memories WHERE ${conditions.join(' AND ')} ORDER BY updated_at DESC, id DESC`;
    if (options.limit !== undefined) {
      sql += ' LIMIT ?';
      params.push(options.limit);
    }
    return (this.db.prepare(sql).all(...params) as MemoryRow[]).map(toRecord);
  }

  deleteById(id: number): boolean {
    return this.db.prepare('DELETE FROM memories WHERE id = ?').run(id).changes > 0;
  }

  deleteByKey(key: string): boolean {
    return this.db.prepare('DELETE FROM memories WHERE key = ?').run(key).changes > 0;
  }
}
