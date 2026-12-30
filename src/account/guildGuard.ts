import {
  DISCORD_SNOWFLAKE_REGEX,
  ValidationError,
} from '../types/phase1.js';
import {
  SingleGuildGuardError,
  type GuardedGuildResource,
} from '../types/phase2.js';

export class SingleGuildGuard {
  readonly targetGuildId: string;

  constructor(targetGuildId: string) {
    const trimmed =
      typeof targetGuildId === 'string' ? targetGuildId.trim() : '';
    if (!DISCORD_SNOWFLAKE_REGEX.test(trimmed)) {
      throw new ValidationError(
        'SingleGuildGuard targetGuildId must be a valid 17-20 digit Discord snowflake.',
      );
    }
    this.targetGuildId = trimmed;
  }

  isTargetGuild(guildId: string | null | undefined): boolean {
    if (typeof guildId !== 'string') {
      return false;
    }
    const trimmed = guildId.trim();
    return (
      DISCORD_SNOWFLAKE_REGEX.test(trimmed) && trimmed === this.targetGuildId
    );
  }

  assertGuildId(
    guildId: string | null | undefined,
    operation = 'guild_operation',
  ): string {
    if (typeof guildId !== 'string') {
      throw new SingleGuildGuardError(this.targetGuildId, null, operation);
    }
    const trimmed = guildId.trim();
    if (
      trimmed.length === 0 ||
      !DISCORD_SNOWFLAKE_REGEX.test(trimmed) ||
      trimmed !== this.targetGuildId
    ) {
      throw new SingleGuildGuardError(
        this.targetGuildId,
        trimmed.length > 0 ? trimmed : null,
        operation,
      );
    }
    return this.targetGuildId;
  }

  assertResourceGuild(
    resource: GuardedGuildResource | null | undefined,
    operation = 'resource_guild_operation',
  ): string {
    const rawGuildId = resource?.guildId ?? resource?.guild?.id ?? null;
    return this.assertGuildId(rawGuildId, operation);
  }

  assertChannelInTargetGuild(
    channel: GuardedGuildResource | null | undefined,
    operation = 'channel_guild_operation',
  ): string {
    return this.assertResourceGuild(channel, operation);
  }

  async guardOperation<T>(
    guildId: string | null | undefined,
    operation: string,
    fn: (validatedGuildId: string) => Promise<T> | T,
  ): Promise<T> {
    const validatedGuildId = this.assertGuildId(guildId, operation);
    return await fn(validatedGuildId);
  }
}
