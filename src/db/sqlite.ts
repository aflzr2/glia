import { mkdirSync } from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

export interface SqliteDatabase {
  readonly db: Database.Database;
  readonly dbPath: string;
  readonly schemaVersion: number;
  isOpen(): boolean;
  close(): void;
}

const SCHEMA_VERSION = 1;

const MIGRATION = `
  CREATE TABLE IF NOT EXISTS memories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    key TEXT NOT NULL UNIQUE,
    category TEXT NOT NULL CHECK (category IN ('entity_id', 'playbook', 'preference', 'fact')),
    content TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_memories_updated_id
    ON memories (updated_at DESC, id DESC);
  CREATE INDEX IF NOT EXISTS idx_memories_category_updated_id
    ON memories (category, updated_at DESC, id DESC);

  CREATE TABLE IF NOT EXISTS tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    prompt TEXT NOT NULL,
    need_approval INTEGER NOT NULL DEFAULT 0 CHECK (need_approval IN (0, 1)),
    source_channel_id TEXT,
    status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'waiting_owner', 'completed', 'cancelled', 'failed')),
    summary TEXT,
    entity_refs_json TEXT,
    created_at TEXT NOT NULL,
    completed_at TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_tasks_status_completed_id
    ON tasks (status, completed_at DESC, id DESC);
  CREATE INDEX IF NOT EXISTS idx_tasks_created_id
    ON tasks (created_at DESC, id DESC);

  CREATE TABLE IF NOT EXISTS watchers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    rule_text TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_watchers_active_id
    ON watchers (is_active, id ASC);
`;

export function openDatabase(dbPath: string): SqliteDatabase {
  if (dbPath !== ':memory:' && !dbPath.startsWith('file::memory:')) {
    mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('busy_timeout = 5000');
  db.pragma('foreign_keys = ON');
  db.transaction(() => {
    db.exec(MIGRATION);
    db.pragma(`user_version = ${SCHEMA_VERSION}`);
  })();

  return {
    db,
    dbPath,
    schemaVersion: SCHEMA_VERSION,
    isOpen: () => db.open,
    close: () => {
      if (db.open) db.close();
    },
  };
}
