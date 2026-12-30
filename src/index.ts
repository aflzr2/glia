export const GLIA_VERSION = '0.2.0';

export function getAppInfo(): { name: string; version: string } {
  return {
    name: 'Glia',
    version: GLIA_VERSION,
  };
}

export * from './types/phase1.js';
export * from './config/env.js';
export * from './db/sqlite.js';
export * from './db/memoryRepository.js';
export * from './db/taskRepository.js';
export * from './db/watcherRepository.js';
export * from './core/interactionBus.js';
export * from './core/taskQueue.js';
