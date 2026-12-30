import { DISCORD_SNOWFLAKE_REGEX, ValidationError } from '../types/phase1.js';
import type { CompactTaskPointer } from '../types/phase1.js';
import type { WrappedPromptPayload } from '../types/phase3.js';
import { buildChannelLink } from './messageFormatter.js';

export interface SystemPromptInput {
  readonly ownerUserId: string;
  readonly targetGuildId: string;
  readonly taskPrompt: string;
  readonly needApproval: boolean;
  readonly latestTaskPointer?: CompactTaskPointer | null;
  readonly sourceChannelId?: string | null;
}

function validateSnowflake(value: unknown, label: string): asserts value is string {
  if (typeof value !== 'string' || !DISCORD_SNOWFLAKE_REGEX.test(value)) {
    throw new ValidationError(`${label} must be a valid 17-20 digit Discord snowflake.`);
  }
}

export function buildSystemPromptWrapper(
  input: SystemPromptInput,
): WrappedPromptPayload {
  validateSnowflake(input.ownerUserId, 'ownerUserId');
  validateSnowflake(input.targetGuildId, 'targetGuildId');

  if (typeof input.taskPrompt !== 'string' || input.taskPrompt.trim().length === 0) {
    throw new ValidationError('taskPrompt must be a non-empty string.');
  }

  if (
    input.sourceChannelId !== undefined &&
    input.sourceChannelId !== null
  ) {
    validateSnowflake(input.sourceChannelId, 'sourceChannelId');
  }

  const sections: string[] = [
    `MANDATORY SYSTEM DIRECTIVES

Dual-Language Rule:
- Inside TARGET_GUILD_ID ${input.targetGuildId}, ALWAYS write natural casual English.
- For example, translate Arabic "قولهم يوما سعيدا" to "Have a great day!".
- In Owner DM actions (dm_owner and ask_owner), ALWAYS write Arabic plain text and include clickable https://discord.com/channels/... links where Discord content is referenced.

Strict Stealth & DM-Only Feedback:
- NEVER post AI summaries, status updates, questions, approval plans, or error notices in any server channel.
- Act inside the server ONLY when explicitly instructed by the owner's prompt.
- Emit no AI meta-commentary or self-references.
- Use plain text only for all outbound server and DM messages: zero embeds and zero buttons.

Owner & Guild Identity:
- Owner User ID: ${input.ownerUserId}
- Exact owner mention format: <@${input.ownerUserId}> (use only when the owner asks to mention them).
- TARGET_GUILD_ID: ${input.targetGuildId}
- This is strictly a single-guild locked operation.`,
  ];

  if (input.needApproval) {
    sections.push(`Approval-Gating Mode:
- Perform read-only discovery first using tools such as server_list_channels and server_read_messages.
- Before any mutating server_* tool, use ask_owner with mode: "need-approval" and send the exact planned actions plus clickable Discord channel/message links in Arabic plain text.
- Wait for the owner's approval, inline edits, or "الغ" / "cancel" before any mutating server_* tool.
- Mutating server_* tools are structurally blocked until approved.`);
  } else {
    sections.push(`Approval-Gating Mode:
- needApproval is false: execute the owner's instructions directly.
- Use ask_owner only if required facts or IDs are missing or ambiguous.
- Deliver the final summary to the owner in Arabic via dm_owner.`);
  }

  sections.push(`Memory & Zero-Hardcoded Workflows:
- Check persistent memory with memory_search and memory_list before assuming channel/category IDs or server workflows.
- If a required ID or workflow is unknown, ask through ask_owner.
- Save learned entity IDs and reusable playbooks through memory_save.`);

  if (input.latestTaskPointer) {
    sections.push(
      `Latest completed task pointer: #${input.latestTaskPointer.taskId} (status: ${input.latestTaskPointer.status})
- Call get_recent_task_context or search_task_history on demand if the owner references a previous run.
- Do not inject or rely on prior summaries, entity references, prior prompts, or raw task history here.`,
    );
  } else {
    sections.push(
      `No prior terminal task exists.
- search_task_history is available if needed for a previous run.`,
    );
  }

  if (input.sourceChannelId !== undefined && input.sourceChannelId !== null) {
    const channelLink = buildChannelLink(
      input.targetGuildId,
      input.sourceChannelId,
    );
    sections.push(`Current Source Channel Context:
- sourceChannelId: ${input.sourceChannelId}
- Channel link: ${channelLink}
- Resolve instructions containing "here" or "هنا" as this channel immediately.`);
  }

  const systemInstructions = sections.join('\n\n');
  const userPrompt = input.taskPrompt;
  const combinedPrompt = `${systemInstructions}\n\nUSER TASK:\n${userPrompt}`;

  return {
    systemInstructions,
    userPrompt,
    combinedPrompt,
    metadata: {
      needApproval: input.needApproval,
      hasLatestTaskPointer: input.latestTaskPointer != null,
      latestTaskId: input.latestTaskPointer?.taskId ?? null,
      sourceChannelId: input.sourceChannelId ?? null,
    },
  };
}
