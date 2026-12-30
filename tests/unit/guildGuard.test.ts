import { describe, expect, it, vi } from 'vitest';
import { SingleGuildGuard } from '../../src/account/guildGuard.js';
import { ValidationError } from '../../src/types/phase1.js';
import { SingleGuildGuardError } from '../../src/types/phase2.js';

const TARGET_GUILD_ID = '1424000843795136645';
const FOREIGN_GUILD_ID = '222222222222222222';

describe('SingleGuildGuard', () => {
  const guard = new SingleGuildGuard(TARGET_GUILD_ID);

  it('accepts only the configured target guild', () => {
    expect(guard.isTargetGuild(TARGET_GUILD_ID)).toBe(true);
    expect(guard.assertGuildId(TARGET_GUILD_ID)).toBe(TARGET_GUILD_ID);
    expect(guard.assertGuildId(` ${TARGET_GUILD_ID} `)).toBe(TARGET_GUILD_ID);
    expect(guard.isTargetGuild(FOREIGN_GUILD_ID)).toBe(false);

    expect(() => guard.assertGuildId(FOREIGN_GUILD_ID, 'read')).toThrowError(
      expect.objectContaining({
        name: 'SingleGuildGuardError',
        expectedGuildId: TARGET_GUILD_ID,
        receivedGuildId: FOREIGN_GUILD_ID,
        operation: 'read',
      }),
    );
  });

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['empty', ''],
    ['whitespace-only', '   '],
    ['malformed', 'not-a-snowflake'],
    ['too short', '12345'],
  ])('rejects %s guild IDs', (_label, guildId) => {
    expect(() => guard.assertGuildId(guildId)).toThrow(SingleGuildGuardError);
    expect(guard.isTargetGuild(guildId)).toBe(false);
  });

  it('requires a valid target guild ID at construction', () => {
    expect(new SingleGuildGuard(` ${TARGET_GUILD_ID} `).targetGuildId).toBe(
      TARGET_GUILD_ID,
    );
    expect(() => new SingleGuildGuard('')).toThrow(ValidationError);
    expect(() => new SingleGuildGuard('malformed')).toThrow(ValidationError);
  });

  it('validates guild resources without defaulting missing IDs to the target', () => {
    expect(guard.assertResourceGuild({ guildId: TARGET_GUILD_ID })).toBe(
      TARGET_GUILD_ID,
    );
    expect(guard.assertResourceGuild({ guild: { id: TARGET_GUILD_ID } })).toBe(
      TARGET_GUILD_ID,
    );
    expect(
      guard.assertChannelInTargetGuild({ guild: { id: TARGET_GUILD_ID } }),
    ).toBe(TARGET_GUILD_ID);

    for (const resource of [
      null,
      undefined,
      {},
      { guildId: null, guild: null },
      { guildId: FOREIGN_GUILD_ID },
      { guild: { id: FOREIGN_GUILD_ID } },
    ]) {
      expect(() => guard.assertResourceGuild(resource)).toThrow(
        SingleGuildGuardError,
      );
    }
    expect(() => guard.assertChannelInTargetGuild(null)).toThrow(
      SingleGuildGuardError,
    );
  });

  it('never invokes a guarded operation when guild validation fails', async () => {
    const operation = vi.fn(async () => 'completed');

    await expect(
      guard.guardOperation(FOREIGN_GUILD_ID, 'delete', operation),
    ).rejects.toBeInstanceOf(SingleGuildGuardError);
    await expect(
      guard.guardOperation(null, 'delete', operation),
    ).rejects.toBeInstanceOf(SingleGuildGuardError);
    expect(operation).not.toHaveBeenCalled();
  });

  it('passes the validated guild ID to an allowed operation', async () => {
    const operation = vi.fn(async (guildId: string) => guildId);

    await expect(
      guard.guardOperation(TARGET_GUILD_ID, 'read', operation),
    ).resolves.toBe(TARGET_GUILD_ID);
    expect(operation).toHaveBeenCalledOnce();
    expect(operation).toHaveBeenCalledWith(TARGET_GUILD_ID);
  });
});
