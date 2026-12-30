export const DISCORD_MAX_MESSAGE_LENGTH = 2_000;
export const DEFAULT_INLINE_CHUNK_CAP = 4;
export const MAX_PLAIN_TEXT_ATTACHMENT_BYTES = 8 * 1024 * 1024; // 8 MiB
export const PACING_MIN_DELAY_MS = 1_000;
export const PACING_MAX_DELAY_MS = 2_000;
export const DEFAULT_RATE_LIMIT_FALLBACK_MS = 1_000;
export const DEFAULT_MAX_RATE_LIMIT_RETRIES = 3;
export const DEFAULT_METADATA_CACHE_TTL_MS = 60_000;
export const DEFAULT_ARABIC_ATTACHMENT_COVER =
  'التقرير طويل وتم إرفاقه في ملف نصي كامل أدناه.';

export type UserAccountReadinessState =
  | 'disconnected'
  | 'connecting'
  | 'ready'
  | 'shutting_down';

export interface UserAccountReadinessSnapshot {
  readonly state: UserAccountReadinessState;
  readonly isReady: boolean;
  readonly selfUserId: string | null;
  readonly targetGuildId: string;
  readonly ownerUserId: string;
}

export interface GuardedGuildResource {
  readonly guildId?: string | null;
  readonly guild?: { readonly id?: string | null } | null;
}

export interface PlainTextAttachmentInput {
  readonly filename: string;
  readonly content: string | Buffer;
}

export interface SanitizedPlainTextAttachment {
  readonly filename: string;
  readonly content: Buffer;
  readonly sizeBytes: number;
}

export interface OutboundMessageInput {
  readonly content?: string | null;
  readonly attachments?: readonly PlainTextAttachmentInput[] | null;
  readonly replyToMessageId?: string | null;
  readonly [key: string]: unknown;
}

export interface SanitizedPlainTextPayload {
  readonly content?: string;
  readonly attachments?: readonly SanitizedPlainTextAttachment[];
  readonly replyToMessageId?: string;
}

export interface SelfbotPlainTextSendOptions {
  readonly content?: string;
  readonly files?: ReadonlyArray<{
    readonly attachment: Buffer;
    readonly name: string;
  }>;
  readonly reply?: {
    readonly messageReference: string;
  };
}

export type PlainTextGuardErrorReason =
  | 'invalid_payload'
  | 'embeds_forbidden'
  | 'components_forbidden'
  | 'rich_field_forbidden'
  | 'unknown_field'
  | 'invalid_content'
  | 'content_too_long'
  | 'invalid_reply_target'
  | 'invalid_attachment'
  | 'invalid_attachment_filename'
  | 'disallowed_attachment_type'
  | 'empty_attachment'
  | 'attachment_too_large'
  | 'empty_payload';

export type PacingAbortReason = 'caller_abort' | 'shutdown';

export type UserAccountLifecycleAction = 'start' | 'shutdown';

export interface PacingMiddlewareOptions {
  readonly maxRateLimitRetries?: number;
  readonly defaultCacheTtlMs?: number;
  readonly now?: () => number;
  readonly random?: () => number;
  readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

export interface PacingScheduleOptions {
  readonly signal?: AbortSignal;
}

export interface MetadataCacheOptions {
  readonly ttlMs?: number;
  readonly signal?: AbortSignal;
}

export interface RateLimitDetectionResult {
  readonly isRateLimit: boolean;
  readonly retryAfterMs: number;
}

export type AttachmentFormat = 'md' | 'txt';

export interface FormatMessageOptions {
  readonly maxChunkLength?: number;
  readonly maxInlineChunks?: number;
  readonly forceAttachment?: boolean;
  readonly attachmentFormat?: AttachmentFormat;
  readonly attachmentFilename?: string;
  readonly coverMessage?: string;
}

export type FormattedMessageOutput =
  | {
      readonly mode: 'inline';
      readonly chunks: readonly string[];
    }
  | {
      readonly mode: 'attachment';
      readonly coverText: string;
      readonly attachment: {
        readonly filename: string;
        readonly content: string;
      };
    };

export interface SendOwnerDmOptions extends FormatMessageOptions {
  readonly recipientUserId?: string;
  readonly signal?: AbortSignal;
}

export interface OwnerDmSendResult {
  readonly mode: 'inline' | 'attachment';
  readonly messageIds: readonly string[];
  readonly sentChunks: number;
  readonly totalChunks: number;
}

export interface OwnerDmChannelHandle {
  readonly id: string;
  send(
    payload: SanitizedPlainTextPayload,
    signal?: AbortSignal,
  ): Promise<{ readonly id: string }>;
}

export interface OwnerDmTransport {
  assertReady(): void;
  openOwnerDmChannel(
    ownerUserId: string,
    signal?: AbortSignal,
  ): Promise<OwnerDmChannelHandle>;
  sanitizeError?(error: unknown): Error;
}

export interface IncomingSelfbotMessageEvent {
  readonly id: string;
  readonly channelId: string;
  readonly channelType: string | number;
  readonly authorId: string;
  readonly content: string;
  readonly hasAttachments?: boolean;
}

export interface SelfbotTransportClient {
  readonly userId: string | null;
  getRawClient?(): unknown;
  login(token: string): Promise<void>;
  destroy(): Promise<void> | void;
  openDmChannel(userId: string): Promise<OwnerDmChannelHandle>;
  onReady(listener: () => void): () => void;
  onMessageCreate(
    listener: (event: IncomingSelfbotMessageEvent) => void,
  ): () => void;
  onDisconnect(listener: (reason: string) => void): () => void;
  onError(listener: (error: unknown) => void): () => void;
}

export interface OwnerDmCommandEvent {
  readonly senderId: string;
  readonly text: string;
  readonly source: 'user_dm';
}

export interface SelfbotDiagnosticEvent {
  readonly level: 'warn' | 'error';
  readonly event:
    | 'startup_failed'
    | 'unexpected_disconnect'
    | 'client_error'
    | 'dm_callback_error';
  readonly message: string;
}

export type OwnerDmRoutingDecision =
  | { readonly decision: 'ignored_non_dm' }
  | { readonly decision: 'ignored_self' }
  | { readonly decision: 'ignored_unauthorized' }
  | { readonly decision: 'ignored_empty' }
  | {
      readonly decision: 'routed_to_interaction';
      readonly taskId: number;
      readonly interactionOutcome: 'replied' | 'cancelled';
    }
  | { readonly decision: 'triggered_cancel' }
  | { readonly decision: 'enqueued_task' };

export class SingleGuildGuardError extends Error {
  readonly expectedGuildId: string;
  readonly receivedGuildId: string | null;
  readonly operation: string;

  constructor(
    expectedGuildId: string,
    receivedGuildId: string | null,
    operation = 'guild_operation',
  ) {
    super(
      `SingleGuildGuard blocked "${operation}": expected guild ${expectedGuildId}, received ${receivedGuildId ?? 'none'}.`,
    );
    this.name = 'SingleGuildGuardError';
    this.expectedGuildId = expectedGuildId;
    this.receivedGuildId = receivedGuildId;
    this.operation = operation;
  }
}

export class PlainTextGuardError extends Error {
  readonly reason: PlainTextGuardErrorReason;
  readonly offendingFields: readonly string[];

  constructor(
    reason: PlainTextGuardErrorReason,
    offendingFields: readonly string[] = [],
    message?: string,
  ) {
    const fieldSuffix =
      offendingFields.length > 0 ? ` (${offendingFields.join(', ')})` : '';
    super(
      message ?? `PlainTextGuard rejected payload: ${reason}${fieldSuffix}.`,
    );
    this.name = 'PlainTextGuardError';
    this.reason = reason;
    this.offendingFields = Object.freeze([...offendingFields]);
  }
}

export class PacingAbortedError extends Error {
  readonly reason: PacingAbortReason;

  constructor(reason: PacingAbortReason) {
    super(`PacingMiddleware aborted operation (${reason}).`);
    this.name = 'PacingAbortedError';
    this.reason = reason;
  }
}

export class PacingRateLimitError extends Error {
  readonly attempts: number;
  readonly lastRetryAfterMs: number;

  constructor(attempts: number, lastRetryAfterMs: number) {
    super(
      `PacingMiddleware exhausted HTTP 429 retries after ${attempts} attempt(s) (last Retry-After: ${lastRetryAfterMs} ms).`,
    );
    this.name = 'PacingRateLimitError';
    this.attempts = attempts;
    this.lastRetryAfterMs = lastRetryAfterMs;
  }
}

export class OwnerLockError extends Error {
  readonly expectedOwnerUserId: string;
  readonly receivedRecipientUserId: string;

  constructor(expectedOwnerUserId: string, receivedRecipientUserId: string) {
    super(
      `OwnerLockError blocked DM: expected owner ${expectedOwnerUserId}, received ${receivedRecipientUserId}.`,
    );
    this.name = 'OwnerLockError';
    this.expectedOwnerUserId = expectedOwnerUserId;
    this.receivedRecipientUserId = receivedRecipientUserId;
  }
}

export class OwnerDmDeliveryError extends Error {
  readonly sentChunks: number;
  readonly totalChunks: number;
  override readonly cause?: Error;

  constructor(
    message: string,
    sentChunks: number,
    totalChunks: number,
    cause?: Error,
  ) {
    super(message);
    this.name = 'OwnerDmDeliveryError';
    this.sentChunks = sentChunks;
    this.totalChunks = totalChunks;
    if (cause !== undefined) {
      this.cause = cause;
    }
  }
}

export class UserAccountNotReadyError extends Error {
  readonly currentState: UserAccountReadinessState;

  constructor(currentState: UserAccountReadinessState) {
    super(
      `User account runtime is not ready (current state: ${currentState}).`,
    );
    this.name = 'UserAccountNotReadyError';
    this.currentState = currentState;
  }
}

export class UserAccountLifecycleError extends Error {
  readonly currentState: UserAccountReadinessState;
  readonly action: UserAccountLifecycleAction;

  constructor(
    currentState: UserAccountReadinessState,
    action: UserAccountLifecycleAction,
  ) {
    super(
      `Cannot perform "${action}" while user account is in state "${currentState}".`,
    );
    this.name = 'UserAccountLifecycleError';
    this.currentState = currentState;
    this.action = action;
  }
}

export function sanitizeUserToken(text: string, userToken: string): string {
  const trimmedToken = userToken.trim();
  if (trimmedToken.length === 0) {
    return text;
  }
  return text.split(trimmedToken).join('[REDACTED]');
}

export function sanitizeError(error: unknown, userToken: string): Error {
  if (error instanceof Error) {
    const cleanMessage = sanitizeUserToken(error.message, userToken);
    if (cleanMessage === error.message) {
      return error;
    }
    const sanitized = new Error(cleanMessage);
    sanitized.name = error.name;
    if (typeof error.stack === 'string') {
      sanitized.stack = sanitizeUserToken(error.stack, userToken);
    }
    return sanitized;
  }
  const raw = typeof error === 'string' ? error : String(error);
  return new Error(sanitizeUserToken(raw, userToken));
}
