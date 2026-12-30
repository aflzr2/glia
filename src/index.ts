import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SelfbotClient } from './account/selfbotClient.js';
import {
  ServerActions,
  createSelfbotServerActionsTransport,
  type ServerActionsTransport,
} from './account/serverActions.js';
import {
  WatcherListener,
  createSelfbotWatcherEventSource,
} from './account/watcherListener.js';
import {
  CopilotRunner,
  type CopilotProcessSpawner,
} from './agent/copilotRunner.js';
import { BotClient } from './bot/botClient.js';
import { registerGlobalCommands } from './bot/registerCommands.js';
import { loadEnv } from './config/env.js';
import { InteractionBus } from './core/interactionBus.js';
import { TaskQueue } from './core/taskQueue.js';
import { MemoryRepository } from './db/memoryRepository.js';
import { openDatabase, type SqliteDatabase } from './db/sqlite.js';
import { TaskRepository } from './db/taskRepository.js';
import { WatcherRepository } from './db/watcherRepository.js';
import { GliaMcpServer } from './mcp/mcpServer.js';
import {
  QueueShutdownError,
  type GliaConfig,
  type ReconcileStaleTasksResult,
} from './types/phase1.js';
import type {
  PacingMiddlewareOptions,
  SelfbotTransportClient,
} from './types/phase2.js';
import {
  redactSecrets,
  sanitizeErrorWithSecrets,
} from './types/phase3.js';
import {
  GliaRuntimeLifecycleError,
  type BotTransportClient,
  type GliaRuntimeState,
  type RegisterCommandsTransport,
  type RuntimeDiagnosticEvent,
  type WatcherEventSource,
} from './types/phase4.js';

export const GLIA_VERSION = '0.5.0';

export function getAppInfo(): { name: string; version: string } {
  return {
    name: 'Glia',
    version: GLIA_VERSION,
  };
}

export * from './types/phase1.js';
export * from './types/phase2.js';
export * from './types/phase3.js';
export * from './types/phase4.js';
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
export * from './account/watcherListener.js';
export * from './mcp/mcpServer.js';
export * from './agent/copilotRunner.js';
export * from './bot/registerCommands.js';
export * from './bot/commands/agentCommand.js';
export * from './bot/commands/watchCommand.js';
export * from './bot/commands/statusCommand.js';
export * from './bot/commands/cancelCommand.js';
export * from './bot/commands/memoryCommand.js';
export * from './bot/botClient.js';

export interface CreateGliaRuntimeOptions {
  readonly config?: GliaConfig;
  readonly skipCommandRegistration?: boolean;
  readonly pacingOptions?: PacingMiddlewareOptions;
  readonly selfbotClientFactory?: () => SelfbotTransportClient;
  readonly serverActionsTransportFactory?: (
    selfbotClient: SelfbotClient,
  ) => ServerActionsTransport;
  readonly watcherEventSourceFactory?: (
    selfbotClient: SelfbotClient,
  ) => WatcherEventSource;
  readonly botClientFactory?: () => BotTransportClient;
  readonly registerCommandsTransport?: RegisterCommandsTransport;
  readonly processSpawner?: CopilotProcessSpawner;
  readonly onDiagnostic?: (event: RuntimeDiagnosticEvent) => void;
}

export interface StartGliaOptions extends CreateGliaRuntimeOptions {
  readonly registerSignalHandlers?: boolean;
  readonly signalTarget?: Pick<NodeJS.Process, 'on' | 'off'>;
}

export interface GliaRuntime {
  readonly config: GliaConfig;
  readonly database: SqliteDatabase;
  readonly memoryRepository: MemoryRepository;
  readonly taskRepository: TaskRepository;
  readonly watcherRepository: WatcherRepository;
  readonly interactionBus: InteractionBus;
  readonly taskQueue: TaskQueue;
  readonly selfbotClient: SelfbotClient;
  readonly serverActions: ServerActions;
  readonly mcpServer: GliaMcpServer;
  readonly copilotRunner: CopilotRunner;
  readonly watcherListener: WatcherListener;
  readonly botClient: BotClient;
  getState(): GliaRuntimeState;
  getReconciledStaleTasks(): ReconcileStaleTasksResult;
  start(): Promise<void>;
  shutdown(): Promise<void>;
}

function formatFallbackCompletion(taskId: number, summary: string): string {
  return `تم إكمال المهمة #${taskId}.\nالملخص: ${summary}`;
}

function formatFallbackTimeout(taskId: number, summary: string): string {
  return `انتهى وقت تنفيذ المهمة #${taskId}.\nالتفاصيل: ${summary}`;
}

function formatFallbackFailure(taskId: number, summary: string): string {
  return `تعذر إكمال المهمة #${taskId}.\nالسبب: ${summary}`;
}

export function createGliaRuntime(
  options: CreateGliaRuntimeOptions = {},
): GliaRuntime {
  // Step 1: Load & validate config
  const config = options.config ?? loadEnv();
  const secrets = [config.botToken, config.userToken];

  // Step 2: Open SQLite & reconcile stale tasks
  const database = openDatabase(config.sqliteDbPath);
  let state: GliaRuntimeState = 'idle';
  let activeShutdownPromise: Promise<void> | null = null;
  let detachSignalHandlers: (() => void) | null = null;

  const emitDiagnostic = (
    level: 'warn' | 'error',
    event: RuntimeDiagnosticEvent['event'],
    raw: unknown,
  ) => {
    const message =
      typeof raw === 'string'
        ? redactSecrets(raw, secrets)
        : sanitizeErrorWithSecrets(raw, secrets).message;
    options.onDiagnostic?.({ level, event, message });
  };

  try {
    const memoryRepository = new MemoryRepository(database.db);
    const taskRepository = new TaskRepository(database.db);
    const watcherRepository = new WatcherRepository(database.db);
    const reconciledStaleTasks = taskRepository.reconcileStaleTasks();

    // Step 3: Construct core runtime, MCP server, runner, queue, watcher, and bot
    const interactionBus = new InteractionBus({
      ownerUserId: config.ownerUserId,
      defaultTimeoutMs: config.interactionTimeoutMs,
    });

    const taskQueueRef: { current: TaskQueue | null } = { current: null };

    const sendUserDmAck = async (text: string) => {
      try {
        await selfbotClient.sendOwnerDm(redactSecrets(text, secrets));
      } catch (error) {
        emitDiagnostic('warn', 'user_dm_ack_failed', error);
      }
    };

    const selfbotClient = new SelfbotClient({
      userToken: config.userToken,
      ownerUserId: config.ownerUserId,
      targetGuildId: config.targetGuildId,
      interactionBus,
      pacingOptions: options.pacingOptions,
      clientFactory: options.selfbotClientFactory,
      onCancelTask: async () => {
        if (state === 'shutting_down' || state === 'stopped') {
          await sendUserDmAck(
            'المساعد قيد الإيقاف حالياً ولا يمكن تنفيذ هذا الطلب.',
          );
          return;
        }
        const cancelRes = await taskQueueRef.current!.cancelActive(
          'تم إلغاء المهمة بواسطة المالك عبر الخاص.',
        );
        if (cancelRes.cancelled) {
          await sendUserDmAck(`تم إلغاء المهمة النشطة #${cancelRes.task.id}.`);
        } else {
          await sendUserDmAck('لا توجد مهمة نشطة لإلغائها حالياً.');
        }
      },
      onEnqueueTask: async (event) => {
        if (state === 'shutting_down' || state === 'stopped') {
          await sendUserDmAck(
            'المساعد قيد الإيقاف حالياً ولا يمكن استقبال مهام جديدة.',
          );
          return;
        }
        try {
          const task = taskQueueRef.current!.enqueue({
            prompt: event.text,
            needApproval: false,
            sourceChannelId: null,
          });
          await sendUserDmAck(
            `تم استلام المهمة #${task.id} وإضافتها للطابور، التفاصيل بتوصلك هنا في الخاص.`,
          );
        } catch (error) {
          if (error instanceof QueueShutdownError) {
            await sendUserDmAck(
              'المساعد قيد الإيقاف حالياً ولا يمكن استقبال مهام جديدة.',
            );
            return;
          }
          emitDiagnostic('error', 'user_dm_ack_failed', error);
        }
      },
    });

    const serverActionsTransport = options.serverActionsTransportFactory
      ? options.serverActionsTransportFactory(selfbotClient)
      : createSelfbotServerActionsTransport({
          getRawClient: () => selfbotClient.getRawClient(),
          pacingMiddleware: selfbotClient.pacingMiddleware,
        });

    const serverActions = new ServerActions({
      guildGuard: selfbotClient.guildGuard,
      pacingMiddleware: selfbotClient.pacingMiddleware,
      plainTextGuard: selfbotClient.plainTextGuard,
      transport: serverActionsTransport,
      assertReady: () => selfbotClient.assertReady(),
      getSelfUserId: () => selfbotClient.getReadinessStatus().selfUserId,
      secretsToRedact: secrets,
    });

    const mcpServer = new GliaMcpServer({
      targetGuildId: config.targetGuildId,
      ownerUserId: config.ownerUserId,
      serverActions,
      ownerDmSender: selfbotClient.ownerDmSender,
      memoryRepository,
      taskRepository,
      secretsToRedact: secrets,
    });

    const copilotRunner = new CopilotRunner({
      copilotCliPath: config.copilotCliPath,
      copilotCliTimeoutMs: config.copilotCliTimeoutMs,
      ownerUserId: config.ownerUserId,
      targetGuildId: config.targetGuildId,
      mcpServer,
      taskRepository,
      secretsToRedact: secrets,
      processSpawner: options.processSpawner,
    });

    const taskQueue = new TaskQueue({
      taskRepository,
      interactionBus,
      executor: async (context) => {
        try {
          const outcome = await copilotRunner.run(context);
          if (
            !outcome.ownerNotified &&
            outcome.status !== 'cancelled' &&
            !context.signal.aborted
          ) {
            const fallbackText =
              outcome.status === 'completed'
                ? formatFallbackCompletion(context.task.id, outcome.summary)
                : outcome.timedOut
                  ? formatFallbackTimeout(context.task.id, outcome.summary)
                  : formatFallbackFailure(context.task.id, outcome.summary);
            try {
              await selfbotClient.sendOwnerDm(
                redactSecrets(fallbackText, secrets),
              );
            } catch (dmError) {
              emitDiagnostic('warn', 'fallback_dm_failed', dmError);
            }
          }
          return {
            status: outcome.status,
            summary: outcome.summary,
            entityRefs: outcome.entityRefs,
          };
        } catch (error) {
          const clean = sanitizeErrorWithSecrets(error, secrets);
          if (!context.signal.aborted) {
            const text = formatFallbackFailure(context.task.id, clean.message);
            try {
              await selfbotClient.sendOwnerDm(redactSecrets(text, secrets));
            } catch (dmError) {
              emitDiagnostic('warn', 'fallback_dm_failed', dmError);
            }
          }
          return {
            status: context.signal.aborted ? 'cancelled' : 'failed',
            summary: clean.message,
          };
        }
      },
    });
    taskQueueRef.current = taskQueue;

    const watcherEventSource = options.watcherEventSourceFactory
      ? options.watcherEventSourceFactory(selfbotClient)
      : createSelfbotWatcherEventSource(selfbotClient);

    const watcherListener = new WatcherListener({
      targetGuildId: config.targetGuildId,
      guildGuard: selfbotClient.guildGuard,
      watcherRepository,
      ownerDmSender: selfbotClient.ownerDmSender,
      eventSource: watcherEventSource,
      getSelfUserId: () => selfbotClient.getReadinessStatus().selfUserId,
      secretsToRedact: secrets,
    });

    const botClient = new BotClient({
      botToken: config.botToken,
      ownerUserId: config.ownerUserId,
      targetGuildId: config.targetGuildId,
      guildGuard: selfbotClient.guildGuard,
      taskQueue,
      interactionBus,
      memoryRepository,
      watcherRepository,
      getUserAccountReadiness: () => selfbotClient.getReadinessStatus(),
      isRuntimeShuttingDown: () =>
        state === 'shutting_down' || state === 'stopped',
      secretsToRedact: secrets,
      clientFactory: options.botClientFactory,
    });

    const shutdownInternal = async (): Promise<void> => {
      if (state === 'stopped') {
        return;
      }
      if (activeShutdownPromise) {
        return activeShutdownPromise;
      }

      const runTeardown = async () => {
        state = 'shutting_down';

        const safeStep = async (fn: () => Promise<void> | void) => {
          try {
            await fn();
          } catch (error) {
            emitDiagnostic('warn', 'shutdown_step_error', error);
          }
        };

        await safeStep(() => watcherListener.detach());
        await safeStep(() =>
          taskQueue.shutdown('تم إيقاف المساعد بشكل منظم.'),
        );
        await safeStep(() => botClient.shutdown());
        await safeStep(() => selfbotClient.shutdown());
        await safeStep(() => mcpServer.close());
        await safeStep(() => database.close());
        await safeStep(() => {
          detachSignalHandlers?.();
          detachSignalHandlers = null;
        });

        state = 'stopped';
      };

      activeShutdownPromise = runTeardown();
      try {
        await activeShutdownPromise;
      } finally {
        activeShutdownPromise = null;
      }
    };

    const runtime: GliaRuntime & {
      _setSignalDetacher?: (fn: () => void) => void;
    } = {
      config,
      database,
      memoryRepository,
      taskRepository,
      watcherRepository,
      interactionBus,
      taskQueue,
      selfbotClient,
      serverActions,
      mcpServer,
      copilotRunner,
      watcherListener,
      botClient,
      getState: () => state,
      getReconciledStaleTasks: () => reconciledStaleTasks,
      start: async () => {
        if (state === 'running') {
          return;
        }
        if (state === 'shutting_down' || state === 'stopped' || state === 'starting') {
          throw new GliaRuntimeLifecycleError(state, 'start');
        }

        state = 'starting';
        try {
          // Step 4: Start User Account & attach passive /watch listener
          await selfbotClient.start();
          watcherListener.attach();

          // Step 5: Register global User-Install slash commands
          if (!options.skipCommandRegistration) {
            await registerGlobalCommands({
              botToken: config.botToken,
              botClientId: config.botClientId,
              secretsToRedact: secrets,
              transport: options.registerCommandsTransport,
            });
          }

          // Step 6: Start official User-Install Bot client
          await botClient.start();

          state = 'running';
        } catch (error) {
          const clean = sanitizeErrorWithSecrets(error, secrets);
          emitDiagnostic('error', 'startup_rollback', clean.message);
          await shutdownInternal();
          throw clean;
        }
      },
      shutdown: shutdownInternal,
      _setSignalDetacher: (fn: () => void) => {
        detachSignalHandlers = fn;
      },
    };

    return runtime;
  } catch (error) {
    try {
      database.close();
    } catch {
      // ignore close error on Step 3 failure
    }
    throw sanitizeErrorWithSecrets(error, secrets);
  }
}

export async function startGlia(
  options: StartGliaOptions = {},
): Promise<GliaRuntime> {
  const runtime = createGliaRuntime(options) as GliaRuntime & {
    _setSignalDetacher?: (fn: () => void) => void;
  };

  let detachSignals: (() => void) | null = null;
  if (options.registerSignalHandlers) {
    const target = options.signalTarget ?? process;
    const onSignal = () => {
      void runtime.shutdown();
    };
    target.on('SIGINT', onSignal);
    target.on('SIGTERM', onSignal);
    detachSignals = () => {
      target.off('SIGINT', onSignal);
      target.off('SIGTERM', onSignal);
    };
    runtime._setSignalDetacher?.(detachSignals);
  }

  try {
    await runtime.start();
    return runtime;
  } catch (error) {
    detachSignals?.();
    throw error;
  }
}

export function isDirectExecution(
  metaUrl: string = import.meta.url,
  argvEntry: string | undefined = process.argv[1],
): boolean {
  if (!argvEntry) {
    return false;
  }
  try {
    const modulePath = path.resolve(fileURLToPath(metaUrl));
    const entryPath = path.resolve(argvEntry);
    return modulePath === entryPath;
  } catch {
    return false;
  }
}

if (isDirectExecution()) {
  void startGlia({ registerSignalHandlers: true }).catch((error: unknown) => {
    const msg = error instanceof Error ? error.message : String(error);
    process.stderr.write(`Glia failed to start: ${msg}\n`);
    process.exitCode = 1;
  });
}
