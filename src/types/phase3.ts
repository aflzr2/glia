import type { TaskEntityRef } from './phase1.js';

export const GLIA_MCP_SERVER_NAME = 'glia';
export const MAX_COLLECTED_ENTITY_REFS = 25;
export const DEFAULT_READ_MESSAGES_LIMIT = 25;
export const MAX_READ_MESSAGES_LIMIT = 100;
export const MAX_DELETE_MESSAGES_BATCH = 50;
export const MAX_SEARCH_QUERY_LENGTH = 200;
export const DEFAULT_COPILOT_KILL_GRACE_MS = 3_000;

export type TaskApprovalGateState = 'not_required' | 'required' | 'approved' | 'blocked';

export type McpToolGateCategory =
  | 'server_read'
  | 'server_mutating'
  | 'owner_dm'
  | 'memory'
  | 'context';

export type ServerManageChannelType =
  | 'text'
  | 'category'
  | 'voice'
  | 'announcement'
  | 'forum'
  | 'public_thread'
  | 'private_thread';

export interface ChannelSummary {
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly parentId: string | null;
  readonly parentName: string | null;
  readonly archived: boolean;
  readonly locked: boolean;
  readonly url: string;
}

export interface ChannelInfo extends ChannelSummary {
  readonly topic: string | null;
  readonly position: number | null;
  readonly memberCount: number | null;
  readonly createdAt: string | null;
}

export interface MessageAuthorSnapshot {
  readonly id: string;
  readonly username: string;
  readonly displayName: string;
  readonly bot: boolean;
}

export interface EmbedSummary {
  readonly title: string | null;
  readonly description: string | null;
  readonly fieldsCount: number;
  readonly footerText: string | null;
}

export interface ButtonComponentMetadata {
  readonly kind: 'button';
  readonly rowIndex: number;
  readonly componentIndex: number;
  readonly customId: string | null;
  readonly label: string | null;
  readonly style: string;
  readonly disabled: boolean;
  readonly url: string | null;
}

export interface SelectMenuOptionMetadata {
  readonly label: string;
  readonly value: string;
  readonly description: string | null;
  readonly default: boolean;
}

export interface SelectMenuComponentMetadata {
  readonly kind: 'select_menu';
  readonly rowIndex: number;
  readonly componentIndex: number;
  readonly customId: string;
  readonly menuType: string;
  readonly placeholder: string | null;
  readonly minValues: number;
  readonly maxValues: number;
  readonly disabled: boolean;
  readonly options: readonly SelectMenuOptionMetadata[];
}

export type MessageComponentMetadata =
  | ButtonComponentMetadata
  | SelectMenuComponentMetadata;

export interface AttachmentMetadata {
  readonly filename: string;
  readonly contentType: string | null;
  readonly sizeBytes: number | null;
}

export interface MessageSnapshot {
  readonly id: string;
  readonly channelId: string;
  readonly guildId: string;
  readonly url: string;
  readonly createdAt: string;
  readonly editedAt: string | null;
  readonly author: MessageAuthorSnapshot;
  readonly content: string;
  readonly embeds: readonly EmbedSummary[];
  readonly components: readonly MessageComponentMetadata[];
  readonly attachmentCount: number;
  readonly attachments: readonly AttachmentMetadata[];
}

export interface MemberInfo {
  readonly id: string;
  readonly username: string;
  readonly displayName: string;
  readonly nickname: string | null;
  readonly bot: boolean;
  readonly joinedAt: string | null;
  readonly roleIds: readonly string[];
  readonly roleNames: readonly string[];
}

export interface ResolvedChannelGuild {
  readonly id: string;
  readonly guildId: string | null;
  readonly type: string;
}

export type ServerManageChannelTransportInput =
  | {
      readonly action: 'create';
      readonly name: string;
      readonly channelType?: ServerManageChannelType;
      readonly parentId?: string | null;
      readonly topic?: string;
      readonly reason?: string;
    }
  | {
      readonly action: 'rename';
      readonly channelId: string;
      readonly name: string;
      readonly reason?: string;
    }
  | {
      readonly action: 'archive';
      readonly channelId: string;
      readonly reason?: string;
    }
  | {
      readonly action: 'unarchive';
      readonly channelId: string;
      readonly reason?: string;
    }
  | {
      readonly action: 'lock';
      readonly channelId: string;
      readonly reason?: string;
    }
  | {
      readonly action: 'unlock';
      readonly channelId: string;
      readonly reason?: string;
    }
  | {
      readonly action: 'move_category';
      readonly channelId: string;
      readonly parentId: string | null;
      readonly reason?: string;
    }
  | {
      readonly action: 'delete';
      readonly channelId: string;
      readonly reason?: string;
    };

export type ServerManageChannelInput = ServerManageChannelTransportInput & {
  readonly guildId?: string;
};

export interface ServerManageChannelResult {
  readonly action: ServerManageChannelTransportInput['action'];
  readonly guildId: string;
  readonly channelId: string;
  readonly name: string | null;
  readonly parentId: string | null;
  readonly archived: boolean | null;
  readonly locked: boolean | null;
  readonly deleted: boolean;
  readonly url: string;
}

export interface WrappedPromptPayload {
  readonly systemInstructions: string;
  readonly userPrompt: string;
  readonly combinedPrompt: string;
  readonly metadata: {
    readonly needApproval: boolean;
    readonly hasLatestTaskPointer: boolean;
    readonly latestTaskId: number | null;
    readonly sourceChannelId: string | null;
  };
}

export interface HeadlessRunOutcome {
  readonly status: 'completed' | 'failed' | 'cancelled';
  readonly summary: string;
  readonly entityRefs: readonly TaskEntityRef[];
  readonly ownerNotified: boolean;
  readonly exitCode: number | null;
  readonly timedOut: boolean;
}

export type ServerActionErrorCode =
  | 'channel_not_found'
  | 'member_not_found'
  | 'message_not_found'
  | 'not_message_author'
  | 'component_not_found'
  | 'component_disabled'
  | 'invalid_select_values'
  | 'slash_command_failed'
  | 'channel_management_failed'
  | 'role_management_failed';

export class ServerActionError extends Error {
  readonly code: ServerActionErrorCode;
  readonly operation: string;

  constructor(code: ServerActionErrorCode, operation: string, message?: string) {
    super(message ?? `ServerAction "${operation}" failed (${code}).`);
    this.name = 'ServerActionError';
    this.code = code;
    this.operation = operation;
  }
}

export type ApprovalRequiredErrorCode = 'approval_required' | 'approval_blocked';

export class ApprovalRequiredError extends Error {
  readonly toolName: string;
  readonly gateState: 'required' | 'blocked';
  readonly code: ApprovalRequiredErrorCode;

  constructor(toolName: string, gateState: 'required' | 'blocked') {
    const msg =
      gateState === 'required'
        ? `Tool "${toolName}" is blocked because this task requires owner approval (need-approval=true). Perform read-only discovery first, then call ask_owner with mode="need-approval" containing your exact plan and clickable Discord links before calling any mutating server_* tool.`
        : `Tool "${toolName}" is permanently blocked because owner approval was cancelled or timed out for this task.`;
    super(msg);
    this.name = 'ApprovalRequiredError';
    this.toolName = toolName;
    this.gateState = gateState;
    this.code = gateState === 'required' ? 'approval_required' : 'approval_blocked';
  }
}

export type McpSessionErrorCode =
  | 'no_active_session'
  | 'session_closed'
  | 'session_already_active'
  | 'task_cancelled';

export class McpSessionError extends Error {
  readonly code: McpSessionErrorCode;

  constructor(code: McpSessionErrorCode, message?: string) {
    super(message ?? `MCP session error: ${code}.`);
    this.name = 'McpSessionError';
    this.code = code;
  }
}

export type CopilotRunnerErrorCode = 'spawn_failed' | 'timeout' | 'non_zero_exit';

export class CopilotRunnerError extends Error {
  readonly code: CopilotRunnerErrorCode;
  readonly exitCode: number | null;

  constructor(code: CopilotRunnerErrorCode, message: string, exitCode: number | null = null) {
    super(message);
    this.name = 'CopilotRunnerError';
    this.code = code;
    this.exitCode = exitCode;
  }
}

export function redactSecrets(text: string, secrets: readonly string[]): string {
  let output = text;
  for (const raw of secrets) {
    const secret = raw.trim();
    if (secret.length > 0) {
      output = output.split(secret).join('[REDACTED]');
    }
  }
  return output;
}

export function sanitizeErrorWithSecrets(
  error: unknown,
  secrets: readonly string[],
): Error {
  if (error instanceof Error) {
    const cleanMsg = redactSecrets(error.message, secrets);
    if (cleanMsg === error.message) {
      return error;
    }
    const sanitized = new Error(cleanMsg);
    sanitized.name = error.name;
    if (typeof error.stack === 'string') {
      sanitized.stack = redactSecrets(error.stack, secrets);
    }
    return sanitized;
  }
  const raw = typeof error === 'string' ? error : String(error);
  return new Error(redactSecrets(raw, secrets));
}
