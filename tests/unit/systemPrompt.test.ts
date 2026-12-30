import { describe, expect, it } from 'vitest';
import {
  buildSystemPromptWrapper,
  type SystemPromptInput,
} from '../../src/core/systemPrompt.js';
import { buildChannelLink } from '../../src/core/messageFormatter.js';
import { ValidationError } from '../../src/types/phase1.js';

const OWNER_ID = '123456789012345678';
const GUILD_ID = '234567890123456789';
const CHANNEL_ID = '345678901234567890';

function buildInput(
  overrides: Partial<SystemPromptInput> = {},
): SystemPromptInput {
  return {
    ownerUserId: OWNER_ID,
    targetGuildId: GUILD_ID,
    taskPrompt: 'Post a greeting',
    needApproval: false,
    ...overrides,
  };
}

describe('systemPrompt', () => {
  it('injects every mandatory identity and language directive', () => {
    const payload = buildSystemPromptWrapper(buildInput());
    const prompt = payload.combinedPrompt;

    expect(prompt).toContain('Dual-Language Rule');
    expect(prompt).toContain(`TARGET_GUILD_ID ${GUILD_ID}`);
    expect(prompt).toContain('natural casual English');
    expect(prompt).toContain('قولهم يوما سعيدا');
    expect(prompt).toContain('Have a great day!');
    expect(prompt).toContain('dm_owner');
    expect(prompt).toContain('ask_owner');
    expect(prompt).toContain('Arabic plain text');
    expect(prompt).toContain('https://discord.com/channels/');

    expect(prompt).toContain('Strict Stealth & DM-Only Feedback');
    expect(prompt).toContain('NEVER post AI summaries');
    expect(prompt).toContain('plain text only');
    expect(prompt).toContain('zero embeds and zero buttons');

    expect(prompt).toContain(`Owner User ID: ${OWNER_ID}`);
    expect(prompt).toContain(`<@${OWNER_ID}>`);
    expect(prompt).toContain(`TARGET_GUILD_ID: ${GUILD_ID}`);
  });

  it('uses approval-gating instructions when needApproval is true', () => {
    const payload = buildSystemPromptWrapper(
      buildInput({ needApproval: true, sourceChannelId: CHANNEL_ID }),
    );

    expect(payload.metadata.needApproval).toBe(true);
    expect(payload.systemInstructions).toContain('read-only discovery');
    expect(payload.systemInstructions).toContain('server_list_channels');
    expect(payload.systemInstructions).toContain('server_read_messages');
    expect(payload.systemInstructions).toContain('mode: "need-approval"');
    expect(payload.systemInstructions).toContain('exact planned actions');
    expect(payload.systemInstructions).toContain('Wait for');
    expect(payload.systemInstructions).toContain('الغ');
    expect(payload.systemInstructions).toContain('cancel');
    expect(payload.systemInstructions).toContain('mutating server_* tool');
  });

  it('uses direct-execution instructions when needApproval is false', () => {
    const payload = buildSystemPromptWrapper(buildInput({ needApproval: false }));

    expect(payload.metadata.needApproval).toBe(false);
    expect(payload.systemInstructions).toContain(
      'needApproval is false: execute the owner',
    );
    expect(payload.systemInstructions).toContain(
      'final summary to the owner in Arabic via dm_owner',
    );
  });

  it('injects memory and task-history directives', () => {
    const payload = buildSystemPromptWrapper(buildInput());
    expect(payload.systemInstructions).toContain('memory_search');
    expect(payload.systemInstructions).toContain('memory_list');
    expect(payload.systemInstructions).toContain('ask_owner');
    expect(payload.systemInstructions).toContain('memory_save');
  });

  it('injects only latest task id and status from a pointer', () => {
    const payload = buildSystemPromptWrapper(
      buildInput({
        latestTaskPointer: {
          taskId: 42,
          status: 'completed',
          summary: 'TOP_SECRET_SUMMARY',
          entityRefs: [
            { type: 'channel', id: CHANNEL_ID, label: 'TOP_SECRET_CHANNEL' },
          ],
        },
      }),
    );

    expect(payload.combinedPrompt).toContain(
      'Latest completed task pointer: #42 (status: completed)',
    );
    expect(payload.combinedPrompt).toContain('get_recent_task_context');
    expect(payload.combinedPrompt).toContain('search_task_history');
    expect(payload.combinedPrompt).not.toContain('TOP_SECRET_SUMMARY');
    expect(payload.combinedPrompt).not.toContain('TOP_SECRET_CHANNEL');
    expect(payload.metadata).toEqual({
      needApproval: false,
      hasLatestTaskPointer: true,
      latestTaskId: 42,
      sourceChannelId: null,
    });
  });

  it('states when no prior terminal task exists', () => {
    const payload = buildSystemPromptWrapper(
      buildInput({ latestTaskPointer: null }),
    );
    expect(payload.systemInstructions).toContain('No prior terminal task exists');
    expect(payload.systemInstructions).toContain('search_task_history');
    expect(payload.metadata.hasLatestTaskPointer).toBe(false);
    expect(payload.metadata.latestTaskId).toBeNull();
  });

  it('includes source channel context and link when provided', () => {
    const payload = buildSystemPromptWrapper(
      buildInput({ sourceChannelId: CHANNEL_ID }),
    );
    expect(payload.systemInstructions).toContain(
      `sourceChannelId: ${CHANNEL_ID}`,
    );
    expect(payload.systemInstructions).toContain(
      buildChannelLink(GUILD_ID, CHANNEL_ID),
    );
    expect(payload.systemInstructions).toContain('"here"');
    expect(payload.systemInstructions).toContain('"هنا"');
    expect(payload.metadata.sourceChannelId).toBe(CHANNEL_ID);
  });

  it('omits source channel section for null or undefined', () => {
    const fromNull = buildSystemPromptWrapper(
      buildInput({ sourceChannelId: null }),
    );
    const fromUndefined = buildSystemPromptWrapper(
      buildInput({ sourceChannelId: undefined }),
    );

    expect(fromNull.systemInstructions).not.toContain(
      'Current Source Channel Context',
    );
    expect(fromUndefined.systemInstructions).not.toContain(
      'Current Source Channel Context',
    );
  });

  it('rejects invalid owner, guild, and source channel snowflakes', () => {
    expect(() =>
      buildSystemPromptWrapper(buildInput({ ownerUserId: '123' })),
    ).toThrow(ValidationError);
    expect(() =>
      buildSystemPromptWrapper(buildInput({ targetGuildId: 'not-a-snowflake' })),
    ).toThrow(ValidationError);
    expect(() =>
      buildSystemPromptWrapper(buildInput({ sourceChannelId: '123x' })),
    ).toThrow(ValidationError);
  });

  it('rejects empty or whitespace-only task prompts', () => {
    expect(() =>
      buildSystemPromptWrapper(buildInput({ taskPrompt: '' })),
    ).toThrow(ValidationError);
    expect(() =>
      buildSystemPromptWrapper(buildInput({ taskPrompt: '   ' })),
    ).toThrow(ValidationError);
  });

  it('preserves the task prompt in userPrompt and combinedPrompt', () => {
    const payload = buildSystemPromptWrapper(
      buildInput({ taskPrompt: '  archive this channel  ' }),
    );
    expect(payload.userPrompt).toBe('  archive this channel  ');
    expect(payload.combinedPrompt).toContain(
      'USER TASK:\n  archive this channel  ',
    );
  });
});
