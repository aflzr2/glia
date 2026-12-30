import type Database from 'better-sqlite3';
import { ValidationError, type WatcherRecord } from '../types/phase1.js';

export interface WatcherRepositoryOptions {
  now?: () => Date;
}

interface WatcherRow {
  id: number;
  rule_text: string;
  is_active: number;
  created_at: string;
  updated_at: string;
}

function toRecord(row: WatcherRow): WatcherRecord {
  return {
    id: row.id,
    ruleText: row.rule_text,
    isActive: row.is_active === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class WatcherRepository {
  private readonly now: () => Date;

  constructor(private readonly db: Database.Database, options: WatcherRepositoryOptions = {}) {
    this.now = options.now ?? (() => new Date());
  }

  create(ruleText: string): WatcherRecord {
    if (typeof ruleText !== 'string' || ruleText.trim().length === 0) {
      throw new ValidationError('ruleText must be a non-empty string.');
    }
    const timestamp = this.now().toISOString();
    const result = this.db.prepare(`
      INSERT INTO watchers (rule_text, is_active, created_at, updated_at) VALUES (?, 1, ?, ?)
    `).run(ruleText.trim(), timestamp, timestamp);
    return this.getById(Number(result.lastInsertRowid))!;
  }

  getById(id: number): WatcherRecord | null {
    const row = this.db.prepare('SELECT * FROM watchers WHERE id = ?').get(id) as WatcherRow | undefined;
    return row ? toRecord(row) : null;
  }

  listActive(): WatcherRecord[] {
    const rows = this.db.prepare('SELECT * FROM watchers WHERE is_active = 1 ORDER BY id ASC').all() as WatcherRow[];
    return rows.map(toRecord);
  }

  listAll(): WatcherRecord[] {
    const rows = this.db.prepare('SELECT * FROM watchers ORDER BY id ASC').all() as WatcherRow[];
    return rows.map(toRecord);
  }

  toggleActive(id: number): WatcherRecord | null {
    return this.db.transaction(() => {
      const current = this.getById(id);
      if (!current) return null;
      return this.setActive(id, !current.isActive);
    })();
  }

  setActive(id: number, isActive: boolean): WatcherRecord | null {
    if (typeof isActive !== 'boolean') throw new ValidationError('isActive must be a boolean.');
    const result = this.db.prepare(`
      UPDATE watchers SET is_active = ?, updated_at = ? WHERE id = ?
    `).run(isActive ? 1 : 0, this.now().toISOString(), id);
    return result.changes > 0 ? this.getById(id) : null;
  }

  deleteById(id: number): boolean {
    return this.db.prepare('DELETE FROM watchers WHERE id = ?').run(id).changes > 0;
  }
}
