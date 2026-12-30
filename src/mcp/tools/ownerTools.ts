import { z } from 'zod';
import type { OwnerDmSender } from '../../account/ownerDmSender.js';
import type { InteractionMode } from '../../types/phase1.js';
import type { AttachmentFormat } from '../../types/phase2.js';
import { ApprovalRequiredError } from '../../types/phase3.js';
import type { McpToolRegistrar } from '../mcpServer.js';

export function registerOwnerTools(
  registrar: McpToolRegistrar,
  ownerDmSender: OwnerDmSender,
  ownerUserId: string,
): void {
  registrar.register({
    name: 'dm_owner',
    category: 'owner_dm',
    description: `Send a PLAIN-TEXT ARABIC direct message to the owner (${ownerUserId}) via the User Account DM. ALWAYS write in Arabic. Never send embeds or buttons. Include clickable https://discord.com/channels/... links when referencing channels or messages.`,
    inputSchema: {
      message: z.string().trim().min(1),
      attachmentFormat: z.enum(['md', 'txt']).optional(),
      forceAttachment: z.boolean().optional(),
      attachmentFilename: z.string().trim().min(1).optional(),
      coverMessage: z.string().trim().min(1).max(2000).optional(),
    },
    handler: async (args, session) => {
      const result = await ownerDmSender.send(args.message as string, {
        attachmentFormat: args.attachmentFormat as AttachmentFormat | undefined,
        forceAttachment: args.forceAttachment as boolean | undefined,
        attachmentFilename: args.attachmentFilename as string | undefined,
        coverMessage: args.coverMessage as string | undefined,
        signal: session.executionContext.signal,
      });
      session.markOwnerNotified();
      return { data: result };
    },
  });

  registrar.register({
    name: 'ask_owner',
    category: 'owner_dm',
    description: `Pause the active task, send a PLAIN-TEXT ARABIC question or approval plan to the owner (${ownerUserId}) via the User Account DM, and wait for the owner's plain-text reply from EITHER Bot DM or User Account DM. Use mode="need-approval" when requesting approval for planned write actions on approval-gated tasks.`,
    inputSchema: {
      question: z.string().trim().min(1),
      mode: z.enum(['ask_owner', 'need-approval']).optional(),
      timeoutMs: z.number().int().positive().optional(),
    },
    handler: async (args, session) => {
      const mode: InteractionMode =
        (args.mode as InteractionMode | undefined) ?? 'ask_owner';

      if (mode === 'need-approval' && session.approvalGate.state === 'blocked') {
        throw new ApprovalRequiredError('ask_owner', 'blocked');
      }

      const question = args.question as string;
      const timeoutMs = args.timeoutMs as number | undefined;

      await ownerDmSender.send(question, {
        signal: session.executionContext.signal,
      });
      session.markOwnerNotified();

      session.onOwnerWaitStart?.();
      let outcome;
      try {
        outcome = await session.executionContext.waitForOwner({
          mode,
          prompt: question,
          timeoutMs,
        });
      } finally {
        session.onOwnerWaitEnd?.();
      }

      let approvalUnlocked = false;
      if (mode === 'need-approval') {
        if (outcome.status === 'replied') {
          session.approvalGate.recordApprovalGranted();
          approvalUnlocked = true;
        } else {
          session.approvalGate.recordApprovalBlocked();
        }
      }

      return {
        data: {
          mode,
          outcome,
          approvalUnlocked,
          approvalState: session.approvalGate.state,
        },
      };
    },
  });
}
