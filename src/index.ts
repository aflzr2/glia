export const GLIA_VERSION = '0.4.0';

export function getAppInfo(): { name: string; version: string } {
  return {
    name: 'Glia',
    version: GLIA_VERSION,
  };
}

export * from './types/phase1.js';
export * from './types/phase2.js';
export * from './types/phase3.js';
export * from './config/env.js';
export * from './db/sqlite.js';
export * from './db/memoryRepository.js';
export * from './db/taskRepository.js';
export * from './db/watcherRepository.js';
export * from './core/interactionBus.js';
export * from './core/taskQueue.js';
export * from './core/messageFormatter.js';
export * from './core/systemPrompt.js';
export * from './account/guildGuard.js';
export * from './account/plainTextGuard.js';
export * from './account/pacingMiddleware.js';
export * from './account/ownerDmSender.js';
export * from './account/selfbotClient.js';
export * from './account/serverActions.js';
export * from './mcp/mcpServer.js';
export * from './agent/copilotRunner.js';
