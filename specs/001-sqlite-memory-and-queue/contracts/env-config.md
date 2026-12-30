# Contract: Startup Environment Configuration (`src/config/env.ts`)

**Feature**: `001-sqlite-memory-and-queue` | **Spec Requirements**: FR-001, FR-002, FR-003, FR-004, FR-035

## Exported Types & Constants

```ts
export const DISCORD_SNOWFLAKE_REGEX = /^\d{17,20}$/;

export const ENV_DEFAULTS = {
  SQLITE_DB_PATH: './data/glia.db',
  INTERACTION_TIMEOUT_MS: 1_200_000,
  COPILOT_CLI_PATH: 'copilot',
  COPILOT_CLI_TIMEOUT_MS: 300_000,
} as const;

export interface GliaConfig {
  readonly botToken: string;
  readonly botClientId: string;
  readonly userToken: string;
  readonly ownerUserId: string;
  readonly targetGuildId: string;
  readonly sqliteDbPath: string;
  readonly interactionTimeoutMs: number;
  readonly copilotCliPath: string;
  readonly copilotCliTimeoutMs: number;
  toJSON(): Record<string, string | number>;
}

export interface EnvValidationIssue {
  readonly key: string;
  readonly message: string;
}

export class EnvValidationError extends Error {
  readonly invalidKeys: readonly string[];
  readonly issues: readonly EnvValidationIssue[];
  constructor(issues: EnvValidationIssue[]);
}
```

## Exported Functions

### `parseEnv(rawEnv: Record<string, string | undefined>): GliaConfig`
- **Behavior**:
  1. Trims all provided string values before validation.
  2. Treats missing, `undefined`, or blank/whitespace-only values for optional keys (`SQLITE_DB_PATH`, `INTERACTION_TIMEOUT_MS`, `COPILOT_CLI_PATH`, `COPILOT_CLI_TIMEOUT_MS`) as omitted and applies `ENV_DEFAULTS`.
  3. Validates all 5 required keys (`BOT_TOKEN`, `BOT_CLIENT_ID`, `USER_TOKEN`, `OWNER_USER_ID`, `TARGET_GUILD_ID`) and all supplied optional timeout keys in a single pass.
  4. Validates `BOT_CLIENT_ID`, `OWNER_USER_ID`, and `TARGET_GUILD_ID` against `DISCORD_SNOWFLAKE_REGEX` (`/^\d{17,20}$/`).
  5. Validates non-blank `INTERACTION_TIMEOUT_MS` and `COPILOT_CLI_TIMEOUT_MS` against `/^\d+$/` and `Number.isSafeInteger(parsed) && parsed > 0`.
  6. If one or more keys fail validation, throws a single `EnvValidationError` listing **every** missing or invalid setting name.
  7. Returns a frozen `GliaConfig` whose `toJSON()` and `[Symbol.for('nodejs.util.inspect.custom')]()` replace `botToken` and `userToken` with `"[REDACTED]"`.
- **Secret Hygiene Invariant (FR-004)**:
  - Raw values of `BOT_TOKEN` and `USER_TOKEN` MUST NEVER appear in `EnvValidationError.message`, `EnvValidationError.issues`, `JSON.stringify(config)`, or `util.inspect(config)`.

### `loadEnv(options?: { dotenvPath?: string; override?: boolean }): GliaConfig`
- **Behavior**:
  1. Loads `.env` using `dotenv.config({ path: options?.dotenvPath, override: options?.override ?? false })`.
  2. Delegates to `parseEnv(process.env)`.

### `redactSecretConfig(config: GliaConfig): Record<string, string | number>`
- Returns a plain object copy of `config` with `botToken: '[REDACTED]'` and `userToken: '[REDACTED]'` for safe diagnostic logging.
