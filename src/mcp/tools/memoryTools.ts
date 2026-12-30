import { z } from 'zod';
import type { MemoryRepository } from '../../db/memoryRepository.js';
import type { MemoryCategory } from '../../types/phase1.js';
import type { McpToolRegistrar } from '../mcpServer.js';

const MEMORY_CATEGORY_SCHEMA = z.enum(['entity_id', 'playbook', 'preference', 'fact']);

export function registerMemoryTools(
  registrar: McpToolRegistrar,
  memoryRepository: MemoryRepository,
): void {
  registrar.register({
    name: 'memory_save',
    category: 'memory',
    description:
      'Save or update (upsert by key) a persistent fact, server/category entity ID, learned playbook, or owner preference in SQLite memory.',
    inputSchema: {
      key: z.string().trim().min(1),
      category: MEMORY_CATEGORY_SCHEMA,
      content: z.string().trim().min(1),
    },
    handler: async (args) => {
      const record = memoryRepository.save({
        key: args.key as string,
        category: args.category as MemoryCategory,
        content: args.content as string,
      });
      return { data: record };
    },
  });

  registrar.register({
    name: 'memory_search',
    category: 'memory',
    description:
      'Search persistent SQLite memories by keyword across key and content, optionally filtered by category.',
    inputSchema: {
      query: z.string().trim().min(1),
      category: MEMORY_CATEGORY_SCHEMA.optional(),
      limit: z.number().int().min(1).max(100).optional(),
    },
    handler: async (args) => {
      const records = memoryRepository.search(args.query as string, {
        category: args.category as MemoryCategory | undefined,
        limit: (args.limit as number | undefined) ?? 20,
      });
      return { data: { count: records.length, memories: records } };
    },
  });

  registrar.register({
    name: 'memory_list',
    category: 'memory',
    description:
      'List stored persistent SQLite memories ordered by most recently updated, optionally filtered by category.',
    inputSchema: {
      category: MEMORY_CATEGORY_SCHEMA.optional(),
      limit: z.number().int().min(1).max(100).optional(),
    },
    handler: async (args) => {
      const records = memoryRepository.list({
        category: args.category as MemoryCategory | undefined,
        limit: (args.limit as number | undefined) ?? 20,
      });
      return { data: { count: records.length, memories: records } };
    },
  });

  registrar.register({
    name: 'memory_delete',
    category: 'memory',
    description:
      'Delete a persistent memory by exact numeric id OR exact key (provide exactly one of id or key).',
    inputSchema: {
      id: z.number().int().positive().optional(),
      key: z.string().trim().min(1).optional(),
    },
    handler: async (args) => {
      const hasId = args.id !== undefined;
      const hasKey = args.key !== undefined;
      if (hasId === hasKey) {
        throw new Error('memory_delete requires exactly one of "id" or "key".');
      }
      const deleted = hasId
        ? memoryRepository.deleteById(args.id as number)
        : memoryRepository.deleteByKey(args.key as string);
      return { data: { deleted } };
    },
  });
}
