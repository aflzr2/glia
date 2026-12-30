import { formatOutboundMessage } from '../core/messageFormatter.js';
import {
  DISCORD_SNOWFLAKE_REGEX,
  ValidationError,
} from '../types/phase1.js';
import {
  OwnerDmDeliveryError,
  OwnerLockError,
  type OutboundMessageInput,
  type OwnerDmChannelHandle,
  type OwnerDmSendResult,
  type OwnerDmTransport,
  type SanitizedPlainTextPayload,
  type SendOwnerDmOptions,
} from '../types/phase2.js';
import type { PacingMiddleware } from './pacingMiddleware.js';
import type { PlainTextGuard } from './plainTextGuard.js';

export interface OwnerDmSenderOptions {
  readonly ownerUserId: string;
  readonly pacingMiddleware: PacingMiddleware;
  readonly plainTextGuard: PlainTextGuard;
  readonly transport: OwnerDmTransport;
}

export class OwnerDmSender {
  readonly ownerUserId: string;
  private readonly pacingMiddleware: PacingMiddleware;
  private readonly plainTextGuard: PlainTextGuard;
  private readonly transport: OwnerDmTransport;
  private cachedDmChannel: OwnerDmChannelHandle | null = null;

  constructor(options: OwnerDmSenderOptions) {
    const trimmed = options.ownerUserId.trim();
    if (!DISCORD_SNOWFLAKE_REGEX.test(trimmed)) {
      throw new ValidationError(
        'OwnerDmSender ownerUserId must be a valid 17-20 digit Discord snowflake.',
      );
    }
    this.ownerUserId = trimmed;
    this.pacingMiddleware = options.pacingMiddleware;
    this.plainTextGuard = options.plainTextGuard;
    this.transport = options.transport;
  }

  async send(
    text: string,
    options?: SendOwnerDmOptions,
  ): Promise<OwnerDmSendResult> {
    this.assertOwnerRecipient(options?.recipientUserId);

    const formatted = formatOutboundMessage(text, options);
    const rawPayloads: OutboundMessageInput[] =
      formatted.mode === 'inline'
        ? formatted.chunks.map((chunk) => ({ content: chunk }))
        : [
            {
              content: formatted.coverText,
              attachments: [
                {
                  filename: formatted.attachment.filename,
                  content: formatted.attachment.content,
                },
              ],
            },
          ];

    const sanitizedPayloads = rawPayloads.map((p) =>
      this.plainTextGuard.validate(p),
    );

    return this.deliverPayloads(
      formatted.mode,
      sanitizedPayloads,
      options?.signal,
    );
  }

  async sendPayload(
    payload: OutboundMessageInput,
    options?: {
      readonly recipientUserId?: string;
      readonly signal?: AbortSignal;
    },
  ): Promise<OwnerDmSendResult> {
    this.assertOwnerRecipient(options?.recipientUserId);

    const sanitized = this.plainTextGuard.validate(payload);
    const mode =
      sanitized.attachments && sanitized.attachments.length > 0
        ? 'attachment'
        : 'inline';

    return this.deliverPayloads(mode, [sanitized], options?.signal);
  }

  invalidateDmChannelCache(): void {
    this.cachedDmChannel = null;
  }

  hasCachedDmChannel(): boolean {
    return this.cachedDmChannel !== null;
  }

  private assertOwnerRecipient(recipientUserId?: string): void {
    if (
      recipientUserId !== undefined &&
      recipientUserId.trim() !== this.ownerUserId
    ) {
      throw new OwnerLockError(this.ownerUserId, recipientUserId);
    }
  }

  private sanitizeCause(error: unknown): Error {
    if (this.transport.sanitizeError) {
      return this.transport.sanitizeError(error);
    }
    return error instanceof Error ? error : new Error(String(error));
  }

  private async deliverPayloads(
    mode: 'inline' | 'attachment',
    payloads: readonly SanitizedPlainTextPayload[],
    signal?: AbortSignal,
  ): Promise<OwnerDmSendResult> {
    // Pre-flight readiness check propagates UserAccountNotReadyError directly
    this.transport.assertReady();

    const totalChunks = payloads.length;
    let sentChunks = 0;
    const messageIds: string[] = [];

    try {
      let dmChannel = this.cachedDmChannel;
      if (!dmChannel) {
        dmChannel = await this.pacingMiddleware.schedule(
          (effectiveSignal) =>
            this.transport.openOwnerDmChannel(
              this.ownerUserId,
              effectiveSignal,
            ),
          { signal },
        );
        this.cachedDmChannel = dmChannel;
      }

      for (const payload of payloads) {
        const sent = await this.pacingMiddleware.schedule(
          (effectiveSignal) => dmChannel.send(payload, effectiveSignal),
          { signal },
        );
        messageIds.push(sent.id);
        sentChunks += 1;
      }

      return {
        mode,
        messageIds: Object.freeze(messageIds),
        sentChunks,
        totalChunks,
      };
    } catch (error) {
      this.invalidateDmChannelCache();
      const sanitizedCause = this.sanitizeCause(error);
      throw new OwnerDmDeliveryError(
        `Failed to deliver owner DM (${sentChunks}/${totalChunks} chunk(s) sent): ${sanitizedCause.message}`,
        sentChunks,
        totalChunks,
        sanitizedCause,
      );
    }
  }
}
