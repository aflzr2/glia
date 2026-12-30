import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspect } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ENV_DEFAULTS,
  EnvValidationError,
  loadEnv,
  parseEnv,
  redactSecretConfig,
} from '../../src/config/env.js';

const SNOWFLAKE = '123456789012345678';
const BOT_TOKEN = 'bot-secret-value';
const USER_TOKEN = 'user-secret-value';

const validEnv = {
  BOT_TOKEN,
  BOT_CLIENT_ID: SNOWFLAKE,
  USER_TOKEN,
  OWNER_USER_ID: SNOWFLAKE,
  TARGET_GUILD_ID: SNOWFLAKE,
};

describe('environment configuration', () => {
  const originalEnv = { ...process.env };
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const key of Object.keys(process.env)) {
      if (!(key in originalEnv)) {
        delete process.env[key];
      }
    }
    Object.assign(process.env, originalEnv);
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('returns a valid config with all defaults applied', () => {
    const config = parseEnv(validEnv);

    expect(config).toMatchObject({
      botToken: BOT_TOKEN,
      botClientId: SNOWFLAKE,
      userToken: USER_TOKEN,
      ownerUserId: SNOWFLAKE,
      targetGuildId: SNOWFLAKE,
      sqliteDbPath: ENV_DEFAULTS.SQLITE_DB_PATH,
      interactionTimeoutMs: ENV_DEFAULTS.INTERACTION_TIMEOUT_MS,
      copilotCliPath: ENV_DEFAULTS.COPILOT_CLI_PATH,
      copilotCliTimeoutMs: ENV_DEFAULTS.COPILOT_CLI_TIMEOUT_MS,
    });
    expect(Object.isFrozen(config)).toBe(true);
  });

  it('trims values and applies defaults for blank optional keys', () => {
    const config = parseEnv({
      ...validEnv,
      BOT_TOKEN: `  ${BOT_TOKEN}  `,
      SQLITE_DB_PATH: '   ',
      INTERACTION_TIMEOUT_MS: ' ',
      COPILOT_CLI_PATH: '\t',
      COPILOT_CLI_TIMEOUT_MS: '\n',
    });

    expect(config.botToken).toBe(BOT_TOKEN);
    expect(config.sqliteDbPath).toBe(ENV_DEFAULTS.SQLITE_DB_PATH);
    expect(config.interactionTimeoutMs).toBe(ENV_DEFAULTS.INTERACTION_TIMEOUT_MS);
    expect(config.copilotCliPath).toBe(ENV_DEFAULTS.COPILOT_CLI_PATH);
    expect(config.copilotCliTimeoutMs).toBe(ENV_DEFAULTS.COPILOT_CLI_TIMEOUT_MS);
  });

  it('accepts custom optional overrides', () => {
    const config = parseEnv({
      ...validEnv,
      SQLITE_DB_PATH: '  ./custom/glia.db  ',
      INTERACTION_TIMEOUT_MS: ' 9000 ',
      COPILOT_CLI_PATH: '  ./bin/copilot  ',
      COPILOT_CLI_TIMEOUT_MS: ' 45000 ',
    });

    expect(config).toMatchObject({
      sqliteDbPath: './custom/glia.db',
      interactionTimeoutMs: 9000,
      copilotCliPath: './bin/copilot',
      copilotCliTimeoutMs: 45000,
    });
  });

  it('aggregates multiple missing and invalid required and optional keys', () => {
    try {
      parseEnv({
        BOT_TOKEN: ' ',
        BOT_CLIENT_ID: 'abc',
        INTERACTION_TIMEOUT_MS: '-1',
        COPILOT_CLI_TIMEOUT_MS: 'nope',
      });
      throw new Error('Expected parseEnv to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(EnvValidationError);
      const validation = error as EnvValidationError;
      expect([...validation.invalidKeys].sort()).toEqual([
        'BOT_CLIENT_ID',
        'BOT_TOKEN',
        'COPILOT_CLI_TIMEOUT_MS',
        'INTERACTION_TIMEOUT_MS',
        'OWNER_USER_ID',
        'TARGET_GUILD_ID',
        'USER_TOKEN',
      ].sort());
      expect(validation.issues.length).toBe(validation.invalidKeys.length);
      expect(validation.message).not.toContain(BOT_TOKEN);
      expect(validation.message).not.toContain(USER_TOKEN);
    }
  });

  it.each([
    ['BOT_CLIENT_ID', '123'],
    ['BOT_CLIENT_ID', '123456789012345678901'],
    ['OWNER_USER_ID', 'owner'],
    ['TARGET_GUILD_ID', '999x99999999999999'],
  ])('rejects invalid snowflake %s=%s', (key, value) => {
    expect(() =>
      parseEnv({
        ...validEnv,
        [key]: value,
      }),
    ).toThrow(EnvValidationError);
  });

  it.each([
    ['INTERACTION_TIMEOUT_MS', 'abc'],
    ['INTERACTION_TIMEOUT_MS', '0'],
    ['INTERACTION_TIMEOUT_MS', '-10'],
    ['INTERACTION_TIMEOUT_MS', '9007199254740992'],
    ['COPILOT_CLI_TIMEOUT_MS', '1.5'],
    ['COPILOT_CLI_TIMEOUT_MS', '+100'],
  ])('rejects invalid timeout %s=%s', (key, value) => {
    expect(() =>
      parseEnv({
        ...validEnv,
        [key]: value,
      }),
    ).toThrow(EnvValidationError);
  });

  it('redacts secrets in errors, JSON, inspect, and redactSecretConfig', () => {
    let error: unknown;
    try {
      parseEnv({
        ...validEnv,
        BOT_TOKEN: ' ',
        USER_TOKEN: ' ',
        OWNER_USER_ID: 'invalid',
      });
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(EnvValidationError);
    const validation = error as EnvValidationError;
    expect(validation.message).not.toContain(BOT_TOKEN);
    expect(validation.message).not.toContain(USER_TOKEN);
    for (const issue of validation.issues) {
      expect(issue.message).not.toContain(BOT_TOKEN);
      expect(issue.message).not.toContain(USER_TOKEN);
    }

    const config = parseEnv(validEnv);
    expect(JSON.stringify(config)).not.toContain(BOT_TOKEN);
    expect(JSON.stringify(config)).not.toContain(USER_TOKEN);
    expect(JSON.stringify(config)).toContain('[REDACTED]');

    expect(inspect(config)).not.toContain(BOT_TOKEN);
    expect(inspect(config)).not.toContain(USER_TOKEN);
    expect(inspect(config)).toContain('[REDACTED]');

    expect(redactSecretConfig(config)).toMatchObject({
      botToken: '[REDACTED]',
      userToken: '[REDACTED]',
    });
  });

  it('loadEnv loads values from a temporary .env file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'glia-env-'));
    tempDirs.push(dir);
    const dotenvPath = join(dir, '.env');
    writeFileSync(
      dotenvPath,
      [
        `BOT_TOKEN=${BOT_TOKEN}`,
        `BOT_CLIENT_ID=${SNOWFLAKE}`,
        `USER_TOKEN=${USER_TOKEN}`,
        `OWNER_USER_ID=${SNOWFLAKE}`,
        `TARGET_GUILD_ID=${SNOWFLAKE}`,
        'SQLITE_DB_PATH=./tmp/glia.db',
        'INTERACTION_TIMEOUT_MS=6000',
      ].join('\n'),
    );

    const config = loadEnv({ dotenvPath, override: true });
    expect(config.botToken).toBe(BOT_TOKEN);
    expect(config.sqliteDbPath).toBe('./tmp/glia.db');
    expect(config.interactionTimeoutMs).toBe(6000);
  });
});
