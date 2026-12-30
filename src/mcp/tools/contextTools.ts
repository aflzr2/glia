import { z } from 'zod';
import type { TaskRepository } from '../../db/taskRepository.js';
import type { TaskRecord } from '../../types/phase1.js';
import type { McpToolRegistrar } from '../mcpServer.js';

function toCompactTaskView(task: TaskRecord) {
  return {
    taskId: task.id,
    prompt: task.prompt,
    status: task.status,
    summary: task.summary,
    entityRefs: task.entityRefs,
    sourceChannelId: task.sourceChannelId,
    createdAt: task.createdAt,
    completedAt: task.completedAt,
  };
}

export function registerContextTools(
  registrar: McpToolRegistrar,
  taskRepository: TaskRepository,
): void {
  registrar.register({
    name: 'get_recent_task_context',
    category: 'context',
    description:
      'On-demand lookup of the most recent completed/terminal task (or a specific taskId) including its summary and referenced channel/message/user/role IDs. Use when the owner refers to a previous task.',
    inputSchema: {
      taskId: z.number().int().positive().optional(),
    },
    handler: async (args, session) => {
      const explicitId = args.taskId as number | undefined;
      let record: TaskRecord | null = null;

      if (explicitId !== undefined) {
        record = taskRepository.getById(explicitId);
      } else {
        const pointer = taskRepository.getLatestTaskPointer({
          excludeTaskId: session.executionContext.task.id,
        });
        if (pointer) {
          record = taskRepository.getById(pointer.taskId);
        }
      }

      if (!record) {
        return { data: { found: false, task: null } };
      }

      return {
        data: {
          found: true,
          task: toCompactTaskView(record),
        },
      };
    },
  });

  registrar.register({
    name: 'search_task_history',
    category: 'context',
    description:
      'On-demand keyword search across past tasks (prompt, summary, and referenced entity IDs/labels) returning compact task records.',
    inputSchema: {
      query: z.string().trim().min(1),
      limit: z.number().int().min(1).max(50).optional(),
    },
    handler: async (args) => {
      const query = args.query as string;
      const limit = (args.limit as number | undefined) ?? 10;
      const records = taskRepository.searchHistory(query, { limit });
      return {
        data: {
          query,
          count: records.length,
          tasks: records.map(toCompactTaskView),
        },
      };
    },
  });
}
