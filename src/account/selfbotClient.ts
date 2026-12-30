import type { InteractionBus } from '../core/interactionBus.js';
import {
  DISCORD_SNOWFLAKE_REGEX,
  ValidationError,
} from '../types/phase1.js';
import {
  UserAccountLifecycleError,
  UserAccountNotReadyError,
  sanitizeError,
  sanitizeUserToken,
  type IncomingSelfbotMessageEvent,
  type MetadataCacheOptions,
  type OwnerDmChannelHandle,
  type OwnerDmCommandEvent,
  type OwnerDmRoutingDecision,
  type OwnerDmSendResult,
  type PacingMiddlewareOptions,
  type PacingScheduleOptions,
  type SanitizedPlainTextPayload,
  type SelfbotDiagnosticEvent,
  type SelfbotTransportClient,
  type SendOwnerDmOptions,
  type UserAccountReadinessSnapshot,
  type UserAccountReadinessState,
} from '../types/phase2.js';
import { SingleGuildGuard } from './guildGuard.js';
import { OwnerDmSender } from './ownerDmSender.js';
import { PacingMiddleware } from './pacingMiddleware.js';
import { PlainTextGuard, toSelfbotSendOptions } from './plainTextGuard.js';

export { sanitizeUserToken, sanitizeError } from '../types/phase2.js';

export interface SelfbotClientOptions {
  readonly userToken: string;
  readonly ownerUserId: string;
  readonly targetGuildId: string;
  readonly interactionBus: InteractionBus;
  readonly onCancelTask?: (event: OwnerDmCommandEvent) => Promise<void> | void;
  readonly onEnqueueTask?: (event: OwnerDmCommandEvent) => Promise<void> | void;
  readonly onDiagnostic?: (event: SelfbotDiagnosticEvent) => void;
  readonly pacingOptions?: PacingMiddlewareOptions;
  readonly clientFactory?: () => SelfbotTransportClient;
}

function isOneOnOneDmChannel(channelType: string | number): boolean {
  if (typeof channelType === 'number') {
    return channelType === 1;
  }
  return channelType.toUpperCase() === 'DM';
}

function isCancelKeyword(trimmed: string): boolean {
  return trimmed === 'الغ' || trimmed.toLowerCase() === 'cancel';
}

async function createDefaultSelfbotTransportClient(): Promise<SelfbotTransportClient> {
  const mod = (await import('discord.js-selfbot-v13')) as unknown as {
    Client?: new () => unknown;
    default?: { Client?: new () => unknown };
  };
  const ClientCtor = mod.Client ?? mod.default?.Client;
  if (!ClientCtor) {
    throw new Error('Failed to load discord.js-selfbot-v13 Client constructor.');
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const client = new ClientCtor() as any;

  return {
    get userId(): string | null {
      return typeof client.user?.id === 'string' ? client.user.id : null;
    },
    getRawClient(): unknown {
      return client;
    },
    async login(token: string): Promise<void> {
      await client.login(token);
    },
    destroy(): void {
      client.destroy();
    },
    async openDmChannel(userId: string): Promise<OwnerDmChannelHandle> {
      const user = await client.users.fetch(userId);
      const dmChannel = await user.createDM();
      return {
        id: String(dmChannel.id),
        async send(
          payload: SanitizedPlainTextPayload,
        ): Promise<{ readonly id: string }> {
          const sendOpts = toSelfbotSendOptions(payload);
          const sent = await dmChannel.send(sendOpts);
          return { id: String(sent.id) };
        },
      };
    },
    onReady(listener: () => void): () => void {
      client.on('ready', listener);
      return () => client.off('ready', listener);
    },
    onMessageCreate(
      listener: (event: IncomingSelfbotMessageEvent) => void,
    ): () => void {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const wrapped = (msg: any) => {
        listener({
          id: String(msg.id ?? ''),
          channelId: String(msg.channelId ?? msg.channel?.id ?? ''),
          channelType: msg.channel?.type ?? 'UNKNOWN',
          authorId: String(msg.author?.id ?? ''),
          content: typeof msg.content === 'string' ? msg.content : '',
          hasAttachments:
            typeof msg.attachments?.size === 'number'
              ? msg.attachments.size > 0
              : false,
        });
      };
      client.on('messageCreate', wrapped);
      return () => client.off('messageCreate', wrapped);
    },
    onDisconnect(listener: (reason: string) => void): () => void {
      const wrapped = (event?: unknown) => {
        listener(typeof event === 'string' ? event : 'shardDisconnect');
      };
      client.on('shardDisconnect', wrapped);
      client.on('invalidated', wrapped);
      return () => {
        client.off('shardDisconnect', wrapped);
        client.off('invalidated', wrapped);
      };
    },
    onError(listener: (error: unknown) => void): () => void {
      client.on('error', listener);
      return () => client.off('error', listener);
    },
  };
}

export class SelfbotClient {
  readonly guildGuard: SingleGuildGuard;
  readonly plainTextGuard: PlainTextGuard;
  readonly pacingMiddleware: PacingMiddleware;
  readonly ownerDmSender: OwnerDmSender;

  private readonly userToken: string;
  private readonly ownerUserId: string;
  private readonly targetGuildId: string;
  private readonly interactionBus: InteractionBus;
  private readonly onCancelTask?: (
    event: OwnerDmCommandEvent,
  ) => Promise<void> | void;
  private readonly onEnqueueTask?: (
    event: OwnerDmCommandEvent,
  ) => Promise<void> | void;
  private readonly onDiagnostic?: (event: SelfbotDiagnosticEvent) => void;
  private readonly clientFactory?: () => SelfbotTransportClient;

  private state: UserAccountReadinessState = 'disconnected';
  private selfUserId: string | null = null;
  private transportClient: SelfbotTransportClient | null = null;
  private unsubscribers: Array<() => void> = [];
  private activeStartPromise: Promise<void> | null = null;
  private activeShutdownPromise: Promise<void> | null = null;

  constructor(options: SelfbotClientOptions) {
    const trimmedToken =
      typeof options.userToken === 'string' ? options.userToken.trim() : '';
    if (trimmedToken.length === 0) {
      throw new ValidationError('SelfbotClient userToken must be a non-empty string.');
    }

    const trimmedOwner =
      typeof options.ownerUserId === 'string' ? options.ownerUserId.trim() : '';
    if (!DISCORD_SNOWFLAKE_REGEX.test(trimmedOwner)) {
      throw new ValidationError(
        'SelfbotClient ownerUserId must be a valid 17-20 digit Discord snowflake.',
      );
    }

    const trimmedGuild =
      typeof options.targetGuildId === 'string'
        ? options.targetGuildId.trim()
        : '';
    if (!DISCORD_SNOWFLAKE_REGEX.test(trimmedGuild)) {
      throw new ValidationError(
        'SelfbotClient targetGuildId must be a valid 17-20 digit Discord snowflake.',
      );
    }

    this.userToken = trimmedToken;
    this.ownerUserId = trimmedOwner;
    this.targetGuildId = trimmedGuild;
    this.interactionBus = options.interactionBus;
    this.onCancelTask = options.onCancelTask;
    this.onEnqueueTask = options.onEnqueueTask;
    this.onDiagnostic = options.onDiagnostic;
    this.clientFactory = options.clientFactory;

    this.guildGuard = new SingleGuildGuard(this.targetGuildId);
    this.plainTextGuard = new PlainTextGuard();
    this.pacingMiddleware = new PacingMiddleware(options.pacingOptions);
    this.ownerDmSender = new OwnerDmSender({
      ownerUserId: this.ownerUserId,
      pacingMiddleware: this.pacingMiddleware,
      plainTextGuard: this.plainTextGuard,
      transport: {
        assertReady: () => this.assertReady(),
        openOwnerDmChannel: async (ownerId: string) => {
          this.assertReady();
          if (!this.transportClient) {
            throw new UserAccountNotReadyError(this.state);
          }
          return this.transportClient.openDmChannel(ownerId);
        },
        sanitizeError: (err: unknown) => sanitizeError(err, this.userToken),
      },
    });
  }

  toJSON(): UserAccountReadinessSnapshot {
    return this.getReadinessStatus();
  }

  [Symbol.for('nodejs.util.inspect.custom')](): UserAccountReadinessSnapshot {
    return this.getReadinessStatus();
  }

  getReadinessStatus(): UserAccountReadinessSnapshot {
    return Object.freeze({
      state: this.state,
      isReady: this.state === 'ready',
      selfUserId: this.selfUserId,
      targetGuildId: this.targetGuildId,
      ownerUserId: this.ownerUserId,
    });
  }

  assertReady(): void {
    if (this.state !== 'ready') {
      throw new UserAccountNotReadyError(this.state);
    }
  }

  getRawClient(): unknown {
    return this.transportClient?.getRawClient?.() ?? null;
  }

  async start(): Promise<void> {
    if (this.state === 'ready') {
      return;
    }
    if (this.state === 'shutting_down') {
      throw new UserAccountLifecycleError('shutting_down', 'start');
    }
    if (this.state === 'connecting' && this.activeStartPromise) {
      return this.activeStartPromise;
    }

    this.state = 'connecting';
    if (this.pacingMiddleware.isShutdown()) {
      this.pacingMiddleware.reopen();
    }

    const startPromise = this.performStart();
    this.activeStartPromise = startPromise;
    try {
      await startPromise;
    } finally {
      if (this.activeStartPromise === startPromise) {
        this.activeStartPromise = null;
      }
    }
  }

  async shutdown(): Promise<void> {
    if (this.state === 'disconnected' && !this.transportClient) {
      return;
    }
    if (this.activeShutdownPromise) {
      return this.activeShutdownPromise;
    }

    const shutdownPromise = this.performShutdown();
    this.activeShutdownPromise = shutdownPromise;
    try {
      await shutdownPromise;
    } finally {
      if (this.activeShutdownPromise === shutdownPromise) {
        this.activeShutdownPromise = null;
      }
    }
  }

  async sendOwnerDm(
    text: string,
    options?: SendOwnerDmOptions,
  ): Promise<OwnerDmSendResult> {
    return this.ownerDmSender.send(text, options);
  }

  async executeGuardedServerCall<T>(
    guildId: string | null | undefined,
    operation: string,
    fn: (signal: AbortSignal) => Promise<T>,
    options?: PacingScheduleOptions,
  ): Promise<T> {
    this.guildGuard.assertGuildId(guildId, operation);
    this.assertReady();
    return this.pacingMiddleware.schedule(fn, options);
  }

  async getGuardedServerMetadata<T>(
    guildId: string | null | undefined,
    cacheKey: string,
    fetcher: (signal: AbortSignal) => Promise<T>,
    options?: MetadataCacheOptions,
  ): Promise<T> {
    const validatedGuildId = this.guildGuard.assertGuildId(
      guildId,
      `metadata:${cacheKey}`,
    );
    this.assertReady();
    return this.pacingMiddleware.getCachedOrFetch(
      `${validatedGuildId}:${cacheKey}`,
      fetcher,
      options,
    );
  }

  async handleIncomingMessage(
    event: IncomingSelfbotMessageEvent,
  ): Promise<OwnerDmRoutingDecision> {
    if (!isOneOnOneDmChannel(event.channelType)) {
      return { decision: 'ignored_non_dm' };
    }

    if (this.selfUserId !== null && event.authorId === this.selfUserId) {
      return { decision: 'ignored_self' };
    }

    if (event.authorId !== this.ownerUserId) {
      return { decision: 'ignored_unauthorized' };
    }

    const trimmed = event.content.trim();
    if (trimmed.length === 0) {
      return { decision: 'ignored_empty' };
    }

    const busResult = this.interactionBus.handleOwnerMessage({
      senderId: event.authorId,
      text: event.content,
      source: 'user_dm',
    });

    if (busResult.handled) {
      return {
        decision: 'routed_to_interaction',
        taskId: busResult.taskId,
        interactionOutcome: busResult.outcome,
      };
    }

    const commandEvent: OwnerDmCommandEvent = {
      senderId: event.authorId,
      text: trimmed,
      source: 'user_dm',
    };

    if (isCancelKeyword(trimmed)) {
      if (this.onCancelTask) {
        try {
          await this.onCancelTask(commandEvent);
        } catch (error) {
          this.emitDiagnostic('error', 'dm_callback_error', error);
        }
      }
      return { decision: 'triggered_cancel' };
    }

    if (this.onEnqueueTask) {
      try {
        await this.onEnqueueTask(commandEvent);
      } catch (error) {
        this.emitDiagnostic('error', 'dm_callback_error', error);
      }
    }
    return { decision: 'enqueued_task' };
  }

  private async performStart(): Promise<void> {
    let client: SelfbotTransportClient | null = null;
    try {
      client = this.clientFactory
        ? this.clientFactory()
        : await createDefaultSelfbotTransportClient();
      this.transportClient = client;

      let resolveReady!: () => void;
      const readyPromise = new Promise<void>((resolve) => {
        resolveReady = resolve;
      });

      const unsubReady = client.onReady(() => {
        this.selfUserId = client?.userId ?? null;
        if (this.state === 'connecting') {
          this.state = 'ready';
        }
        resolveReady();
      });

      const unsubMessage = client.onMessageCreate((event) => {
        void this.handleIncomingMessage(event);
      });

      const unsubDisconnect = client.onDisconnect((reason) => {
        if (this.state === 'shutting_down' || this.state === 'disconnected') {
          return;
        }
        this.state = 'disconnected';
        this.selfUserId = null;
        this.ownerDmSender.invalidateDmChannelCache();
        this.pacingMiddleware.invalidateCache();
        this.emitDiagnostic(
          'warn',
          'unexpected_disconnect',
          `User account disconnected: ${reason}`,
        );
      });

      const unsubError = client.onError((error) => {
        this.emitDiagnostic('error', 'client_error', error);
      });

      this.unsubscribers = [
        unsubReady,
        unsubMessage,
        unsubDisconnect,
        unsubError,
      ];

      await client.login(this.userToken);

      if (this.state === 'connecting') {
        await readyPromise;
      }

      if (this.state !== 'ready') {
        throw new UserAccountNotReadyError(this.state);
      }
    } catch (error) {
      const sanitized = sanitizeError(error, this.userToken);
      this.detachListeners();
      if (client) {
        try {
          await client.destroy();
        } catch {
          // best-effort cleanup
        }
      }
      if (this.transportClient === client) {
        this.transportClient = null;
      }
      this.selfUserId = null;
      this.ownerDmSender.invalidateDmChannelCache();
      this.pacingMiddleware.invalidateCache();
      if (this.state !== 'shutting_down') {
        this.state = 'disconnected';
      }
      this.emitDiagnostic('error', 'startup_failed', sanitized);
      throw sanitized;
    }
  }

  private async performShutdown(): Promise<void> {
    this.state = 'shutting_down';
    this.detachListeners();
    this.pacingMiddleware.shutdown();
    this.ownerDmSender.invalidateDmChannelCache();

    const client = this.transportClient;
    this.transportClient = null;
    if (client) {
      try {
        await client.destroy();
      } catch {
        // best-effort cleanup
      }
    }

    this.selfUserId = null;
    this.state = 'disconnected';
  }

  private detachListeners(): void {
    const subs = this.unsubscribers.splice(0, this.unsubscribers.length);
    for (const unsub of subs) {
      try {
        unsub();
      } catch {
        // ignore cleanup error
      }
    }
  }

  private emitDiagnostic(
    level: 'warn' | 'error',
    event: SelfbotDiagnosticEvent['event'],
    raw: unknown,
  ): void {
    if (!this.onDiagnostic) {
      return;
    }
    const message =
      typeof raw === 'string'
        ? sanitizeUserToken(raw, this.userToken)
        : sanitizeError(raw, this.userToken).message;
    this.onDiagnostic({ level, event, message });
  }
}
