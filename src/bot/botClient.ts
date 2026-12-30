import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  Client,
  GatewayIntentBits,
  MessageFlags,
  Partials,
  type Interaction,
  type Message,
} from 'discord.js';
import type { SingleGuildGuard } from '../account/guildGuard.js';
import type { InteractionBus } from '../core/interactionBus.js';
import type { TaskQueue } from '../core/taskQueue.js';
import type { MemoryRepository } from '../db/memoryRepository.js';
import type { WatcherRepository } from '../db/watcherRepository.js';
import {
  DISCORD_SNOWFLAKE_REGEX,
  QueueShutdownError,
  ValidationError,
} from '../types/phase1.js';
import type { UserAccountReadinessSnapshot } from '../types/phase2.js';
import {
  redactSecrets,
  sanitizeErrorWithSecrets,
} from '../types/phase3.js';
import {
  BotLifecycleError,
  WATCH_BUTTON_CUSTOM_ID_PREFIX,
  type BotActionRowDescriptor,
  type BotButtonInteraction,
  type BotClientReadinessSnapshot,
  type BotClientReadinessState,
  type BotCommandContext,
  type BotDiagnosticEvent,
  type BotDirectMessageEvent,
  type BotDmRoutingDecision,
  type BotEphemeralReplyPayload,
  type BotSlashCommandInteraction,
  type BotTransportClient,
} from '../types/phase4.js';
import { handleAgentCommand } from './commands/agentCommand.js';
import { handleCancelCommand } from './commands/cancelCommand.js';
import { handleMemoryCommand } from './commands/memoryCommand.js';
import { handleStatusCommand } from './commands/statusCommand.js';
import {
  handleWatchButtonInteraction,
  handleWatchCommand,
} from './commands/watchCommand.js';

export interface BotClientOptions {
  readonly botToken: string;
  readonly ownerUserId: string;
  readonly targetGuildId: string;
  readonly guildGuard: SingleGuildGuard;
  readonly taskQueue: TaskQueue;
  readonly interactionBus: InteractionBus;
  readonly memoryRepository: MemoryRepository;
  readonly watcherRepository: WatcherRepository;
  readonly getUserAccountReadiness: () => UserAccountReadinessSnapshot;
  readonly isRuntimeShuttingDown?: () => boolean;
  readonly secretsToRedact?: readonly string[];
  readonly onDiagnostic?: (event: BotDiagnosticEvent) => void;
  readonly clientFactory?: () => BotTransportClient;
}

const UNAUTHORIZED_ARABIC_REPLY = 'عذراً، هذا البوت مخصص للمالك فقط.';

function isCancelKeyword(trimmed: string): boolean {
  return trimmed === 'الغ' || trimmed.toLowerCase() === 'cancel';
}

function toDiscordButtonStyle(
  style: BotActionRowDescriptor['buttons'][number]['style'],
): ButtonStyle {
  switch (style) {
    case 'primary':
      return ButtonStyle.Primary;
    case 'success':
      return ButtonStyle.Success;
    case 'danger':
      return ButtonStyle.Danger;
    default:
      return ButtonStyle.Secondary;
  }
}

function toDiscordActionRows(
  rows?: readonly BotActionRowDescriptor[],
): ActionRowBuilder<ButtonBuilder>[] | undefined {
  if (!rows) return undefined;
  return rows.map((row) =>
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      row.buttons.map((b) => {
        const builder = new ButtonBuilder()
          .setCustomId(b.customId)
          .setLabel(b.label)
          .setStyle(toDiscordButtonStyle(b.style));
        if (b.disabled) {
          builder.setDisabled(true);
        }
        return builder;
      }),
    ),
  );
}

export function createDefaultBotTransportClient(): BotTransportClient {
  const client = new Client({
    intents: [GatewayIntentBits.DirectMessages],
    partials: [Partials.Channel],
  });

  return {
    get userId(): string | null {
      return client.user?.id ?? null;
    },
    async login(token: string): Promise<void> {
      await client.login(token);
    },
    destroy(): void {
      client.destroy();
    },
    onReady(listener: () => void): () => void {
      client.on('ready', listener);
      return () => client.off('ready', listener);
    },
    onSlashCommand(
      listener: (interaction: BotSlashCommandInteraction) => void,
    ): () => void {
      const wrapped = (interaction: Interaction) => {
        if (!interaction.isChatInputCommand()) return;
        listener({
          commandName: interaction.commandName,
          userId: interaction.user.id,
          guildId: interaction.guildId,
          channelId: interaction.channelId,
          getSubcommand(required = false) {
            return interaction.options.getSubcommand(required) ?? null;
          },
          getStringOption(name: string, required = false) {
            return interaction.options.getString(name, required) ?? null;
          },
          getBooleanOption(name: string, required = false) {
            return interaction.options.getBoolean(name, required) ?? null;
          },
          getIntegerOption(name: string, required = false) {
            return interaction.options.getInteger(name, required) ?? null;
          },
          async replyEphemeral(payload: BotEphemeralReplyPayload) {
            const components = toDiscordActionRows(payload.components);
            await interaction.reply({
              content: payload.content,
              components,
              flags: MessageFlags.Ephemeral,
            });
          },
        });
      };
      client.on('interactionCreate', wrapped);
      return () => client.off('interactionCreate', wrapped);
    },
    onButtonInteraction(
      listener: (interaction: BotButtonInteraction) => void,
    ): () => void {
      const wrapped = (interaction: Interaction) => {
        if (!interaction.isButton()) return;
        listener({
          customId: interaction.customId,
          userId: interaction.user.id,
          guildId: interaction.guildId,
          channelId: interaction.channelId,
          async replyEphemeral(payload: BotEphemeralReplyPayload) {
            const components = toDiscordActionRows(payload.components);
            await interaction.reply({
              content: payload.content,
              components,
              flags: MessageFlags.Ephemeral,
            });
          },
          async updateEphemeral(payload: BotEphemeralReplyPayload) {
            const components = toDiscordActionRows(payload.components);
            await interaction.update({
              content: payload.content,
              components,
            });
          },
        });
      };
      client.on('interactionCreate', wrapped);
      return () => client.off('interactionCreate', wrapped);
    },
    onDirectMessage(
      listener: (event: BotDirectMessageEvent) => void,
    ): () => void {
      const wrapped = (msg: Message) => {
        const isDm = msg.guildId === null;
        listener({
          id: msg.id,
          channelId: msg.channelId,
          isDm,
          authorId: msg.author.id,
          authorIsBot: msg.author.bot,
          content: msg.content ?? '',
          async replyPlainText(content: string) {
            if ('send' in msg.channel && typeof msg.channel.send === 'function') {
              await msg.channel.send({ content });
            }
          },
        });
      };
      client.on('messageCreate', wrapped);
      return () => client.off('messageCreate', wrapped);
    },
    onDisconnect(listener: (reason: string) => void): () => void {
      const wrapped = () => listener('shardDisconnect');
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

export class BotClient {
  private readonly botToken: string;
  private readonly ownerUserId: string;
  private readonly targetGuildId: string;
  private readonly guildGuard: SingleGuildGuard;
  private readonly taskQueue: TaskQueue;
  private readonly interactionBus: InteractionBus;
  private readonly memoryRepository: MemoryRepository;
  private readonly watcherRepository: WatcherRepository;
  private readonly getUserAccountReadiness: () => UserAccountReadinessSnapshot;
  private readonly isRuntimeShuttingDown?: () => boolean;
  private readonly secretsToRedact: readonly string[];
  private readonly onDiagnostic?: (event: BotDiagnosticEvent) => void;
  private readonly clientFactory: () => BotTransportClient;

  private state: BotClientReadinessState = 'disconnected';
  private botUserId: string | null = null;
  private transportClient: BotTransportClient | null = null;
  private unsubscribers: Array<() => void> = [];
  private activeStartPromise: Promise<void> | null = null;
  private activeShutdownPromise: Promise<void> | null = null;

  constructor(options: BotClientOptions) {
    const trimmedToken = options.botToken.trim();
    if (trimmedToken.length === 0) {
      throw new ValidationError('BotClient botToken must be a non-empty string.');
    }
    const trimmedOwner = options.ownerUserId.trim();
    if (!DISCORD_SNOWFLAKE_REGEX.test(trimmedOwner)) {
      throw new ValidationError(
        'BotClient ownerUserId must be a valid 17-20 digit Discord snowflake.',
      );
    }
    const trimmedGuild = options.targetGuildId.trim();
    if (!DISCORD_SNOWFLAKE_REGEX.test(trimmedGuild)) {
      throw new ValidationError(
        'BotClient targetGuildId must be a valid 17-20 digit Discord snowflake.',
      );
    }

    this.botToken = trimmedToken;
    this.ownerUserId = trimmedOwner;
    this.targetGuildId = trimmedGuild;
    this.guildGuard = options.guildGuard;
    this.taskQueue = options.taskQueue;
    this.interactionBus = options.interactionBus;
    this.memoryRepository = options.memoryRepository;
    this.watcherRepository = options.watcherRepository;
    this.getUserAccountReadiness = options.getUserAccountReadiness;
    this.isRuntimeShuttingDown = options.isRuntimeShuttingDown;
    this.secretsToRedact = Array.from(
      new Set([trimmedToken, ...(options.secretsToRedact ?? [])]),
    );
    this.onDiagnostic = options.onDiagnostic;
    this.clientFactory =
      options.clientFactory ?? createDefaultBotTransportClient;
  }

  toJSON(): BotClientReadinessSnapshot {
    return this.getReadinessStatus();
  }

  [Symbol.for('nodejs.util.inspect.custom')](): BotClientReadinessSnapshot {
    return this.getReadinessStatus();
  }

  getReadinessStatus(): BotClientReadinessSnapshot {
    return Object.freeze({
      state: this.state,
      isReady: this.state === 'ready',
      botUserId: this.botUserId,
      ownerUserId: this.ownerUserId,
      targetGuildId: this.targetGuildId,
    });
  }

  async start(): Promise<void> {
    if (this.state === 'ready') {
      return;
    }
    if (this.state === 'shutting_down') {
      throw new BotLifecycleError('shutting_down', 'start');
    }
    if (this.state === 'connecting' && this.activeStartPromise) {
      return this.activeStartPromise;
    }

    this.state = 'connecting';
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

  async handleSlashCommand(
    interaction: BotSlashCommandInteraction,
  ): Promise<void> {
    if (interaction.userId !== this.ownerUserId) {
      await interaction.replyEphemeral({ content: UNAUTHORIZED_ARABIC_REPLY });
      return;
    }

    const ctx = this.buildCommandContext();
    try {
      switch (interaction.commandName) {
        case 'agent':
          await handleAgentCommand(interaction, ctx);
          return;
        case 'watch':
          await handleWatchCommand(interaction, ctx);
          return;
        case 'status':
          await handleStatusCommand(interaction, ctx);
          return;
        case 'cancel':
          await handleCancelCommand(interaction, ctx);
          return;
        case 'memory':
          await handleMemoryCommand(interaction, ctx);
          return;
        default:
          await interaction.replyEphemeral({
            content: 'عذراً، هذا الأمر غير مدعوم.',
          });
      }
    } catch (error) {
      const clean = sanitizeErrorWithSecrets(error, this.secretsToRedact);
      this.emitDiagnostic('error', 'interaction_error', clean.message);
      try {
        await interaction.replyEphemeral({
          content: `حدث خطأ غير متوقع أثناء تنفيذ الأمر: ${clean.message}`,
        });
      } catch {
        // ignore if already replied
      }
    }
  }

  async handleButtonInteraction(
    interaction: BotButtonInteraction,
  ): Promise<void> {
    if (interaction.userId !== this.ownerUserId) {
      await interaction.replyEphemeral({ content: UNAUTHORIZED_ARABIC_REPLY });
      return;
    }

    const ctx = this.buildCommandContext();
    try {
      if (interaction.customId.startsWith(WATCH_BUTTON_CUSTOM_ID_PREFIX)) {
        await handleWatchButtonInteraction(interaction, ctx);
        return;
      }
      await interaction.replyEphemeral({
        content: 'عذراً، هذا الإجراء غير معروف.',
      });
    } catch (error) {
      const clean = sanitizeErrorWithSecrets(error, this.secretsToRedact);
      this.emitDiagnostic('error', 'interaction_error', clean.message);
      try {
        await interaction.replyEphemeral({
          content: `حدث خطأ أثناء معالجة الزر: ${clean.message}`,
        });
      } catch {
        // ignore if already replied
      }
    }
  }

  async handleIncomingDirectMessage(
    event: BotDirectMessageEvent,
  ): Promise<BotDmRoutingDecision> {
    if (!event.isDm) {
      return { decision: 'ignored_non_dm' };
    }
    if (
      event.authorIsBot ||
      (this.botUserId !== null && event.authorId === this.botUserId)
    ) {
      return { decision: 'ignored_self' };
    }
    if (event.authorId !== this.ownerUserId) {
      return { decision: 'ignored_unauthorized' };
    }

    const trimmed = event.content.trim();
    if (trimmed.length === 0) {
      return { decision: 'ignored_empty' };
    }

    if (this.isShuttingDown()) {
      await this.safeReplyDm(event, 'المساعد قيد الإيقاف حالياً ولا يمكن استقبال مهام جديدة.');
      return { decision: 'rejected_shutting_down' };
    }

    const busResult = this.interactionBus.handleOwnerMessage({
      senderId: event.authorId,
      text: event.content,
      source: 'bot_dm',
    });

    if (busResult.handled) {
      const ack =
        busResult.outcome === 'cancelled'
          ? `تم إلغاء المهمة #${busResult.taskId} بناءً على ردك.`
          : `تم استلام ردك للمهمة #${busResult.taskId} وجاري المتابعة.`;
      await this.safeReplyDm(event, ack);
      return {
        decision: 'routed_to_interaction',
        taskId: busResult.taskId,
        interactionOutcome: busResult.outcome,
      };
    }

    if (isCancelKeyword(trimmed)) {
      const cancelRes = await this.taskQueue.cancelActive(
        'تم إلغاء المهمة بواسطة المالك عبر خاص البوت.',
      );
      if (cancelRes.cancelled) {
        await this.safeReplyDm(
          event,
          `تم إلغاء المهمة النشطة #${cancelRes.task.id}.`,
        );
        return {
          decision: 'triggered_cancel',
          cancelledTaskId: cancelRes.task.id,
        };
      }
      await this.safeReplyDm(event, 'لا توجد مهمة نشطة لإلغائها حالياً.');
      return { decision: 'triggered_cancel', cancelledTaskId: null };
    }

    try {
      const task = this.taskQueue.enqueue({
        prompt: trimmed,
        needApproval: false,
        sourceChannelId: null,
      });
      await this.safeReplyDm(
        event,
        `تم استلام المهمة #${task.id} وإضافتها للطابور، التفاصيل بتوصلك في الخاص.`,
      );
      return { decision: 'enqueued_task', taskId: task.id };
    } catch (error) {
      if (error instanceof QueueShutdownError) {
        await this.safeReplyDm(
          event,
          'المساعد قيد الإيقاف حالياً ولا يمكن استقبال مهام جديدة.',
        );
        return { decision: 'rejected_shutting_down' };
      }
      const clean = sanitizeErrorWithSecrets(error, this.secretsToRedact);
      this.emitDiagnostic('error', 'dm_error', clean.message);
      await this.safeReplyDm(event, `تعذر إضافة المهمة: ${clean.message}`);
      return { decision: 'rejected_shutting_down' };
    }
  }

  private isShuttingDown(): boolean {
    return (
      this.state === 'shutting_down' ||
      Boolean(this.isRuntimeShuttingDown?.())
    );
  }

  private buildCommandContext(): BotCommandContext {
    return {
      ownerUserId: this.ownerUserId,
      targetGuildId: this.targetGuildId,
      guildGuard: this.guildGuard,
      taskQueue: this.taskQueue,
      interactionBus: this.interactionBus,
      memoryRepository: this.memoryRepository,
      watcherRepository: this.watcherRepository,
      getUserAccountReadiness: this.getUserAccountReadiness,
      isShuttingDown: () => this.isShuttingDown(),
    };
  }

  private async safeReplyDm(
    event: BotDirectMessageEvent,
    content: string,
  ): Promise<void> {
    try {
      await event.replyPlainText(redactSecrets(content, this.secretsToRedact));
    } catch (error) {
      const clean = sanitizeErrorWithSecrets(error, this.secretsToRedact);
      this.emitDiagnostic('error', 'dm_error', clean.message);
    }
  }

  private async performStart(): Promise<void> {
    let client: BotTransportClient | null = null;
    try {
      client = this.clientFactory();
      this.transportClient = client;

      let resolveReady!: () => void;
      const readyPromise = new Promise<void>((resolve) => {
        resolveReady = resolve;
      });

      const unsubReady = client.onReady(() => {
        this.botUserId = client?.userId ?? null;
        if (this.state === 'connecting') {
          this.state = 'ready';
        }
        resolveReady();
      });

      const unsubSlash = client.onSlashCommand((interaction) => {
        void this.handleSlashCommand(interaction);
      });

      const unsubButton = client.onButtonInteraction((interaction) => {
        void this.handleButtonInteraction(interaction);
      });

      const unsubDm = client.onDirectMessage((event) => {
        void this.handleIncomingDirectMessage(event);
      });

      const unsubDisconnect = client.onDisconnect((reason) => {
        if (this.state === 'shutting_down' || this.state === 'disconnected') {
          return;
        }
        this.state = 'disconnected';
        this.botUserId = null;
        this.emitDiagnostic(
          'warn',
          'unexpected_disconnect',
          `Bot disconnected: ${reason}`,
        );
      });

      const unsubError = client.onError((error) => {
        const clean = sanitizeErrorWithSecrets(error, this.secretsToRedact);
        this.emitDiagnostic('error', 'client_error', clean.message);
      });

      this.unsubscribers = [
        unsubReady,
        unsubSlash,
        unsubButton,
        unsubDm,
        unsubDisconnect,
        unsubError,
      ];

      await client.login(this.botToken);

      if (this.state === 'connecting') {
        await readyPromise;
      }
    } catch (error) {
      const clean = sanitizeErrorWithSecrets(error, this.secretsToRedact);
      this.detachListeners();
      if (client) {
        try {
          await client.destroy();
        } catch {
          // ignore
        }
      }
      if (this.transportClient === client) {
        this.transportClient = null;
      }
      this.botUserId = null;
      if (this.state !== 'shutting_down') {
        this.state = 'disconnected';
      }
      this.emitDiagnostic('error', 'startup_failed', clean.message);
      throw clean;
    }
  }

  private async performShutdown(): Promise<void> {
    this.state = 'shutting_down';
    this.detachListeners();

    const client = this.transportClient;
    this.transportClient = null;
    if (client) {
      try {
        await client.destroy();
      } catch {
        // ignore
      }
    }
    this.botUserId = null;
    this.state = 'disconnected';
  }

  private detachListeners(): void {
    const subs = this.unsubscribers.splice(0, this.unsubscribers.length);
    for (const unsub of subs) {
      try {
        unsub();
      } catch {
        // ignore
      }
    }
  }

  private emitDiagnostic(
    level: 'warn' | 'error',
    event: BotDiagnosticEvent['event'],
    rawMessage: string,
  ): void {
    this.onDiagnostic?.({
      level,
      event,
      message: redactSecrets(rawMessage, this.secretsToRedact),
    });
  }
}
