import dotenv from 'dotenv';
import {
  DISCORD_SNOWFLAKE_REGEX,
  ENV_DEFAULTS,
  EnvValidationError,
  type EnvValidationIssue,
  type GliaConfig,
} from '../types/phase1.js';

export {
  DISCORD_SNOWFLAKE_REGEX,
  ENV_DEFAULTS,
  EnvValidationError,
};
export type {
  EnvValidationIssue,
  GliaConfig,
};

const REQUIRED_KEYS = [
  'BOT_TOKEN',
  'BOT_CLIENT_ID',
  'USER_TOKEN',
  'OWNER_USER_ID',
  'TARGET_GUILD_ID',
] as const;

function positiveSafeTimeout(
  rawValue: string,
  key: string,
  issues: EnvValidationIssue[],
): number | null {
  if (!/^\d+$/.test(rawValue)) {
    issues.push({
      key,
      message: 'must contain only digits and represent a positive safe integer',
    });
    return null;
  }

  const parsed = Number(rawValue);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    issues.push({
      key,
      message: 'must contain only digits and represent a positive safe integer',
    });
    return null;
  }

  return parsed;
}

export function parseEnv(rawEnv: Record<string, string | undefined>): GliaConfig {
  const issues: EnvValidationIssue[] = [];

  const values: Record<string, string> = {};
  for (const key of Object.keys(rawEnv)) {
    const value = rawEnv[key];
    values[key] = typeof value === 'string' ? value.trim() : '';
  }

  for (const key of REQUIRED_KEYS) {
    if (values[key] === undefined || values[key] === '') {
      issues.push({ key, message: 'is required' });
    }
  }

  const botClientId = values.BOT_CLIENT_ID ?? '';
  if (botClientId !== '' && !DISCORD_SNOWFLAKE_REGEX.test(botClientId)) {
    issues.push({
      key: 'BOT_CLIENT_ID',
      message: 'must be a 17-20 digit Discord snowflake',
    });
  }

  const ownerUserId = values.OWNER_USER_ID ?? '';
  if (ownerUserId !== '' && !DISCORD_SNOWFLAKE_REGEX.test(ownerUserId)) {
    issues.push({
      key: 'OWNER_USER_ID',
      message: 'must be a 17-20 digit Discord snowflake',
    });
  }

  const targetGuildId = values.TARGET_GUILD_ID ?? '';
  if (targetGuildId !== '' && !DISCORD_SNOWFLAKE_REGEX.test(targetGuildId)) {
    issues.push({
      key: 'TARGET_GUILD_ID',
      message: 'must be a 17-20 digit Discord snowflake',
    });
  }

  const sqliteDbPath =
    (values.SQLITE_DB_PATH ?? '').trim() || ENV_DEFAULTS.SQLITE_DB_PATH;

  const copilotCliPath =
    (values.COPILOT_CLI_PATH ?? '').trim() || ENV_DEFAULTS.COPILOT_CLI_PATH;

  const interactionRaw = values.INTERACTION_TIMEOUT_MS ?? '';
  let interactionTimeoutMs: number = ENV_DEFAULTS.INTERACTION_TIMEOUT_MS;
  if (interactionRaw !== '') {
    interactionTimeoutMs =
      positiveSafeTimeout(
        interactionRaw,
        'INTERACTION_TIMEOUT_MS',
        issues,
      ) ?? ENV_DEFAULTS.INTERACTION_TIMEOUT_MS;
  }

  const copilotRaw = values.COPILOT_CLI_TIMEOUT_MS ?? '';
  let copilotCliTimeoutMs: number = ENV_DEFAULTS.COPILOT_CLI_TIMEOUT_MS;
  if (copilotRaw !== '') {
    copilotCliTimeoutMs =
      positiveSafeTimeout(
        copilotRaw,
        'COPILOT_CLI_TIMEOUT_MS',
        issues,
      ) ?? ENV_DEFAULTS.COPILOT_CLI_TIMEOUT_MS;
  }

  if (issues.length > 0) {
    throw new EnvValidationError(issues);
  }

  const config: GliaConfig = {
    botToken: values.BOT_TOKEN ?? '',
    botClientId,
    userToken: values.USER_TOKEN ?? '',
    ownerUserId,
    targetGuildId,
    sqliteDbPath,
    interactionTimeoutMs,
    copilotCliPath,
    copilotCliTimeoutMs,
    toJSON(): Record<string, string | number> {
      return redactSecretConfig(this);
    },
    [Symbol.for('nodejs.util.inspect.custom')](): Record<string, string | number> {
      return redactSecretConfig(this);
    },
  };

  return Object.freeze(config);
}

export function loadEnv(
  options?: { dotenvPath?: string; override?: boolean },
): GliaConfig {
  dotenv.config({
    path: options?.dotenvPath,
    override: options?.override ?? false,
  });

  return parseEnv(process.env);
}

export function redactSecretConfig(
  config: GliaConfig,
): Record<string, string | number> {
  return {
    botToken: '[REDACTED]',
    botClientId: config.botClientId,
    userToken: '[REDACTED]',
    ownerUserId: config.ownerUserId,
    targetGuildId: config.targetGuildId,
    sqliteDbPath: config.sqliteDbPath,
    interactionTimeoutMs: config.interactionTimeoutMs,
    copilotCliPath: config.copilotCliPath,
    copilotCliTimeoutMs: config.copilotCliTimeoutMs,
  };
}
