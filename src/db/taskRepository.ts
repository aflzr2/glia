import type Database from 'better-sqlite3';
import { z } from 'zod';
import {
  DISCORD_SNOWFLAKE_REGEX,
  InvalidTaskTransitionError,
  TaskNotFoundError,
  ValidationError,
  type CompactTaskPointer,
  type CreateTaskInput,
  type ReconcileStaleTasksResult,
  type SearchTaskHistoryOptions,
  type TaskEntityRef,
  type TaskRecord,
  type TaskStatus,
  type TerminalTaskStatus,
  type TransitionTaskOptions,
} from '../types/phase1.js';

export interface TaskRepositoryOptions {
  now?: () => Date;
}

interface TaskRow {
  id: number;
  prompt: string;
  need_approval: number;
  source_channel_id: string | null;
  status: TaskStatus;
  summary: string | null;
  entity_refs_json: string | null;
  created_at: string;
  completed_at: string | null;
}

const entityRefSchema = z.object({
  type: z.enum(['channel', 'message', 'user', 'role']),
  id: z.string().regex(DISCORD_SNOWFLAKE_REGEX),
  label: z.string().trim().min(1).max(120),
  channelId: z.string().regex(DISCORD_SNOWFLAKE_REGEX).optional(),
}).strict().superRefine((ref, context) => {
  if (ref.channelId !== undefined && ref.type !== 'message') {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'channelId is only allowed for message references.',
      path: ['channelId'],
    });
  }
});

const entityRefsSchema = z.array(entityRefSchema).max(50);
const terminalStatuses: readonly TerminalTaskStatus[] = ['completed', 'cancelled', 'failed'];
const allowedTransitions: Readonly<Record<TaskStatus, readonly TaskStatus[]>> = {
  queued: ['running', 'cancelled'],
  running: ['waiting_owner', 'completed', 'cancelled', 'failed'],
  waiting_owner: ['running', 'cancelled', 'failed'],
  completed: [],
  cancelled: [],
  failed: [],
};

function validateLimit(limit: number | undefined): void {
  if (limit !== undefined && (!Number.isSafeInteger(limit) || limit <= 0)) {
    throw new ValidationError('limit must be a positive safe integer.');
  }
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

function parseEntityRefs(value: string | null): readonly TaskEntityRef[] {
  if (value === null) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    const result = entityRefsSchema.safeParse(parsed);
    return result.success ? result.data : [];
  } catch {
    return [];
  }
}

function toRecord(row: TaskRow): TaskRecord {
  return {
    id: row.id,
    prompt: row.prompt,
    needApproval: row.need_approval === 1,
    sourceChannelId: row.source_channel_id,
    status: row.status,
    summary: row.summary,
    entityRefs: parseEntityRefs(row.entity_refs_json),
    createdAt: row.created_at,
    completedAt: row.completed_at,
  };
}

function parseEntityRefsForWrite(value: readonly TaskEntityRef[] | undefined): string | undefined {
  if (value === undefined) return undefined;
  const result = entityRefsSchema.safeParse(value);
  if (!result.success) throw new ValidationError(`entityRefs are invalid: ${result.error.message}`);
  return JSON.stringify(result.data);
}

function validateSummary(summary: string | null | undefined): void {
  if (summary !== undefined && summary !== null && (typeof summary !== 'string' || summary.length > 1000)) {
    throw new ValidationError('summary must be at most 1000 characters.');
  }
}

export class TaskRepository {
  private readonly now: () => Date;

  constructor(private readonly db: Database.Database, options: TaskRepositoryOptions = {}) {
    this.now = options.now ?? (() => new Date());
  }

  create(input: CreateTaskInput): TaskRecord {
    if (typeof input.prompt !== 'string' || input.prompt.trim().length === 0) {
      throw new ValidationError('prompt must be a non-empty string.');
    }
    const sourceChannelId = input.sourceChannelId ?? null;
    if (sourceChannelId !== null && !DISCORD_SNOWFLAKE_REGEX.test(sourceChannelId)) {
      throw new ValidationError('sourceChannelId must be a 17–20 digit snowflake.');
    }
    if (input.needApproval !== undefined && typeof input.needApproval !== 'boolean') {
      throw new ValidationError('needApproval must be a boolean.');
    }

    const result = this.db.prepare(`
      INSERT INTO tasks (prompt, need_approval, source_channel_id, status, summary, entity_refs_json, created_at, completed_at)
      VALUES (?, ?, ?, 'queued', NULL, '[]', ?, NULL)
    `).run(input.prompt.trim(), input.needApproval ? 1 : 0, sourceChannelId, this.now().toISOString());
    return this.getById(Number(result.lastInsertRowid))!;
  }

  getById(id: number): TaskRecord | null {
    const row = this.db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as TaskRow | undefined;
    return row ? toRecord(row) : null;
  }

  transitionStatus(id: number, nextStatus: TaskStatus, options: TransitionTaskOptions = {}): TaskRecord {
    validateSummary(options.summary);
    const entityRefsJson = parseEntityRefsForWrite(options.entityRefs);
    const validStatuses: readonly string[] = ['queued', 'running', 'waiting_owner', 'completed', 'cancelled', 'failed'];
    if (!validStatuses.includes(nextStatus)) throw new ValidationError('nextStatus is invalid.');

    return this.db.transaction(() => {
      const current = this.db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as TaskRow | undefined;
      if (!current) throw new TaskNotFoundError(id);
      if (!allowedTransitions[current.status].includes(nextStatus)) {
        throw new InvalidTaskTransitionError(id, current.status, nextStatus);
      }

      const summary = options.summary === undefined ? current.summary : options.summary;
      const refs = entityRefsJson === undefined ? current.entity_refs_json : entityRefsJson;
      const completedAt = terminalStatuses.includes(nextStatus as TerminalTaskStatus)
        ? this.now().toISOString()
        : null;
      this.db.prepare(`
        UPDATE tasks SET status = ?, summary = ?, entity_refs_json = ?, completed_at = ?
        WHERE id = ?
      `).run(nextStatus, summary, refs, completedAt, id);
      return this.getById(id)!;
    })();
  }

  reconcileStaleTasks(summary = 'Task interrupted by unexpected process restart.'): ReconcileStaleTasksResult {
    validateSummary(summary);
    const reconciledAt = this.now().toISOString();
    return this.db.transaction(() => {
      const rows = this.db.prepare(`
        SELECT id FROM tasks WHERE status IN ('queued', 'running', 'waiting_owner') ORDER BY id ASC
      `).all() as Array<{ id: number }>;
      this.db.prepare(`
        UPDATE tasks SET status = 'failed', summary = ?, completed_at = ?
        WHERE status IN ('queued', 'running', 'waiting_owner')
      `).run(summary, reconciledAt);
      return {
        reconciledCount: rows.length,
        taskIds: rows.map((row) => row.id),
      };
    })();
  }

  getLatestTaskPointer(options: { excludeTaskId?: number } = {}): CompactTaskPointer | null {
    const row = options.excludeTaskId === undefined
      ? this.db.prepare(`
        SELECT * FROM tasks WHERE status IN ('completed', 'cancelled', 'failed')
        ORDER BY completed_at DESC, id DESC LIMIT 1
      `).get() as TaskRow | undefined
      : this.db.prepare(`
        SELECT * FROM tasks WHERE status IN ('completed', 'cancelled', 'failed') AND id != ?
        ORDER BY completed_at DESC, id DESC LIMIT 1
      `).get(options.excludeTaskId) as TaskRow | undefined;
    if (!row) return null;
    return {
      taskId: row.id,
      status: row.status as TerminalTaskStatus,
      summary: row.summary,
      entityRefs: parseEntityRefs(row.entity_refs_json),
    };
  }

  searchHistory(query: string, options: SearchTaskHistoryOptions = {}): TaskRecord[] {
    const limit = options.limit ?? 10;
    validateLimit(limit);
    const trimmedQuery = query.trim();
    if (trimmedQuery.length === 0) return [];
    const pattern = `%${escapeLike(trimmedQuery)}%`;
    const rows = this.db.prepare(`
      SELECT * FROM tasks
      WHERE prompt LIKE ? ESCAPE '\\'
        OR summary LIKE ? ESCAPE '\\'
        OR entity_refs_json LIKE ? ESCAPE '\\'
      ORDER BY created_at DESC, id DESC
      LIMIT ?
    `).all(pattern, pattern, pattern, limit) as TaskRow[];
    return rows.map(toRecord);
  }
}
