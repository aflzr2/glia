# Contract: Atomic Server Actions (`src/account/serverActions.ts`)

**Feature Branch**: `003-mcp-server-and-copilot-bridge`  
**Related Requirements**: FR-001 through FR-011, FR-028, FR-029  
**Dependencies**: `SingleGuildGuard`, `PacingMiddleware`, `PlainTextGuard`, `buildChannelLink`, `buildMessageLink`, `src/types/phase1.ts`, `src/types/phase2.ts`, `src/types/phase3.ts`

---

## 1. Injectable Transport Adapter (`ServerActionsTransport`)

All Discord I/O executes behind `ServerActionsTransport` so `ServerActions` can be tested deterministically without live Discord tokens while production binds directly to the live `discord.js-selfbot-v13` client via `createSelfbotServerActionsTransport()`.

```ts
export interface ResolvedChannelGuild {
  readonly id: string;
  readonly guildId: string | null; // null for DM / unknown channels
  readonly type: string;
}

export interface ServerActionsTransport {
  resolveChannelGuild(channelId: string, signal?: AbortSignal): Promise<ResolvedChannelGuild | null>;
  listChannels(guildId: string, options: { includeArchivedThreads: boolean }, signal?: AbortSignal): Promise<readonly ChannelSummary[]>;
  readMessages(
    guildId: string,
    channelId: string,
    options: { limit: number; before?: string; after?: string; around?: string },
    signal?: AbortSignal,
  ): Promise<readonly MessageSnapshot[]>;
  searchMessages(
    guildId: string,
    options: { query: string; channelId?: string; authorId?: string; limit: number },
    signal?: AbortSignal,
  ): Promise<{ readonly totalMatched: number; readonly messages: readonly MessageSnapshot[] }>;
  getChannelInfo(guildId: string, channelId: string, signal?: AbortSignal): Promise<ChannelInfo | null>;
  getMemberInfo(guildId: string, userId: string, signal?: AbortSignal): Promise<MemberInfo | null>;
  sendMessage(guildId: string, channelId: string, payload: SanitizedPlainTextPayload, signal?: AbortSignal): Promise<{ readonly id: string }>;
  replyMessage(guildId: string, channelId: string, payload: SanitizedPlainTextPayload, signal?: AbortSignal): Promise<{ readonly id: string }>;
  getMessageAuthorId?(guildId: string, channelId: string, messageId: string, signal?: AbortSignal): Promise<string | null>;
  editMessage(guildId: string, channelId: string, messageId: string, payload: SanitizedPlainTextPayload, signal?: AbortSignal): Promise<{ readonly id: string; readonly editedAt: string | null }>;
  deleteMessage(guildId: string, channelId: string, messageId: string, signal?: AbortSignal): Promise<void>;
  addReaction(guildId: string, channelId: string, messageId: string, emoji: string, signal?: AbortSignal): Promise<void>;
  getMessageComponents(guildId: string, channelId: string, messageId: string, signal?: AbortSignal): Promise<readonly MessageComponentMetadata[] | null>;
  clickButton(guildId: string, channelId: string, messageId: string, button: ButtonComponentMetadata, signal?: AbortSignal): Promise<void>;
  selectMenu(guildId: string, channelId: string, messageId: string, menu: SelectMenuComponentMetadata, values: readonly string[], signal?: AbortSignal): Promise<void>;
  sendSlashCommand(
    guildId: string,
    channelId: string,
    botUserId: string,
    commandName: string,
    args: readonly (string | number | boolean)[],
    signal?: AbortSignal,
  ): Promise<void>;
  manageChannel(guildId: string, input: ServerManageChannelTransportInput, signal?: AbortSignal): Promise<ServerManageChannelResult>;
  manageRoles(
    guildId: string,
    input: { action: 'add' | 'remove'; userId: string; roleId: string; reason?: string },
    signal?: AbortSignal,
  ): Promise<void>;
}
```

### Production Adapter (`createSelfbotServerActionsTransport`)
- Wraps the single live `discord.js-selfbot-v13` `Client` instance exposed by `SelfbotClient` (optional non-breaking `getRawClient?()` on `SelfbotTransportClient` / `SelfbotClient`) and accepts `PacingMiddleware` for any cold-cache channel resolution fallback.
- Never opens a second Discord login/session.
- `resolveChannelGuild(channelId, signal)` checks `client.channels.cache.get(channelId)` synchronously first (zero remote API calls for cached guild channels); if a cold remote `client.channels.fetch(channelId)` fallback is needed, it MUST route through `pacingMiddleware.getCachedOrFetch(\`channel-guild:\${channelId}\`, ...)` so 100% of remote Discord API calls comply with Constitutional Principle VII.
- Extracts text-only `MessageSnapshot` fields (never downloads attachments or runs vision).
- Sends outbound text exclusively using `toSelfbotSendOptions(sanitizedPayload)`.

---

## 2. `ServerActions` Constructor & Shared Invariants

```ts
export interface ServerActionsOptions {
  readonly guildGuard: SingleGuildGuard;
  readonly pacingMiddleware: PacingMiddleware;
  readonly plainTextGuard: PlainTextGuard;
  readonly transport: ServerActionsTransport;
  readonly assertReady: () => void;
  readonly getSelfUserId?: () => string | null;
  readonly secretsToRedact?: readonly string[];
}
```

### Universal Guard & Execution Pipeline (All 15 Methods)
1. **Input & Explicit Guild Validation (Synchronous)**:
   - If caller supplies optional `guildId`, assert `guildGuard.assertGuildId(guildId, op)` immediately (throws `SingleGuildGuardError` with 0 remote calls).
   - Validate all snowflake inputs (`channelId`, `messageId`, `userId`, `roleId`, `parentId`, `botUserId`, pagination anchors) via `DISCORD_SNOWFLAKE_REGEX` (throws `ValidationError`).
   - For text write methods (`sendMessage`, `replyMessage`, `editMessage`): strip ONLY routing keys (`channelId`, `guildId`, plus `messageId` for `replyMessage`/`editMessage`), explicitly reject any `attachments` property (even `.txt`/`.md`, since `PlainTextGuard` permits `.txt`/`.md` attachments for Owner DM fallback) with `PlainTextGuardError('rich_field_forbidden', ['attachments'])`, validate the remaining payload via `plainTextGuard.validate(...)` (rejecting embeds, components, stickers, polls, unknown fields, empty text, or >2,000 chars with `PlainTextGuardError` before touching Discord), and assert `sanitized.content` is present.
2. **Readiness Check**:
   - Call `assertReady()` (throws `UserAccountNotReadyError` when User Account is not `'ready'`).
3. **Channel / Parent Category Ownership Validation** (for channel-scoped operations):
   - Resolve channel metadata via `transport.resolveChannelGuild(channelId, signal)` (cache-first in production; any cold remote lookup MUST be paced via `PacingMiddleware`).
   - If `null` -> throw `ServerActionError('channel_not_found', op)`.
   - Validate `guildGuard.assertChannelInTargetGuild(resolved, op)` -> rejects any foreign guild channel or DM channel (`guildId === null`) with `SingleGuildGuardError` before executing the target operation.
   - For `manageChannel` with `parentId` (`create` or `move_category`), resolve `parentId` and assert `guildGuard.assertChannelInTargetGuild(parentResolved, op)` before contacting Discord.
4. **Pacing & Secret Sanitization**:
   - Execute EVERY remote Discord operation—including auxiliary reads such as `getMessageAuthorId` (in `editMessage`) and `getMessageComponents` (in `clickButton` / `selectMenu`)—through `pacingMiddleware.schedule()` (or `getCachedOrFetch()` for `listChannels`).
   - Wrap unexpected transport errors via `sanitizeErrorWithSecrets(error, secretsToRedact)` so `USER_TOKEN` / `BOT_TOKEN` never leak.

---

## 3. All 15 Method Signatures & Contracts

### Read-Only Operations (5)

| Method | Input DTO | Return DTO | Key Rules |
| --- | --- | --- | --- |
| `listChannels(input?, opts?)` | `{ includeArchivedThreads?: boolean; guildId?: string }` | `{ guildId, channels: ChannelSummary[] }` | Uses `PacingMiddleware.getCachedOrFetch()` with cache key `${targetGuildId}:channels:list` (when `!includeArchivedThreads`) or `${targetGuildId}:channels:list:archived` (when `includeArchivedThreads`). Zero remote fetches on TTL hit. |
| `readMessages(input, opts?)` | `{ channelId, limit?: 1..100 (default 25), before?, after?, around?, guildId? }` | `{ guildId, channelId, channelUrl, messages: MessageSnapshot[] }` | At most one of `before`/`after`/`around`. Empty channel returns `messages: []`. Strictly text-only; attachment count & filenames only; zero downloads/vision; zero cursor/watermark state. |
| `searchMessages(input, opts?)` | `{ query: non-empty string (<=200), channelId?, authorId?, limit?: 1..100 (default 25), guildId? }` | `{ guildId, query, totalMatched, messages: MessageSnapshot[] }` | Validates optional `channelId` belongs to `TARGET_GUILD_ID`. Empty result returns `messages: []`. Text-only snapshots. |
| `getChannelInfo(input, opts?)` | `{ channelId, guildId? }` | `ChannelInfo` | Validates channel belongs to `TARGET_GUILD_ID`. Throws `ServerActionError('channel_not_found')` if missing. |
| `getMemberInfo(input, opts?)` | `{ userId, guildId? }` | `MemberInfo` | Fetches member in `TARGET_GUILD_ID`. Throws `ServerActionError('member_not_found')` if missing. |

### Mutating / Interactive Operations (10)

| Method | Input DTO | Return DTO | Key Rules |
| --- | --- | --- | --- |
| `sendMessage(input, opts?)` | `{ channelId, content, guildId?, ...extraRejected }` | `{ guildId, channelId, messageId, url }` | Explicitly rejects `attachments` (even `.txt`/`.md`) with `PlainTextGuardError('rich_field_forbidden', ['attachments'])` and validates remaining fields via `PlainTextGuard` (rejecting embeds/components/stickers/polls/unknown fields; 1..2,000 chars plain text only). |
| `replyMessage(input, opts?)` | `{ channelId, messageId, content, guildId?, ...extraRejected }` | `{ guildId, channelId, messageId, repliedToMessageId, url }` | Explicitly rejects `attachments` and validates `{ content, replyToMessageId: messageId, ...extraRejected }` via `PlainTextGuard`. |
| `editMessage(input, opts?)` | `{ channelId, messageId, content, guildId?, ...extraRejected }` | `{ guildId, channelId, messageId, url, editedAt }` | Explicitly rejects `attachments` and validates `{ content, ...extraRejected }` via `PlainTextGuard`. If `getMessageAuthorId` & `getSelfUserId` are available (paced via `PacingMiddleware`) and differ, throws `ServerActionError('not_message_author')`. |
| `deleteMessages(input, opts?)` | `{ channelId, messageIds: string[] (1..50 unique snowflakes), guildId? }` | `{ guildId, channelId, deletedMessageIds, deletedCount }` | Rejects empty, malformed, duplicate, or `>50` IDs up front. Paces **each** individual `transport.deleteMessage()` call through `PacingMiddleware.schedule()`. |
| `addReaction(input, opts?)` | `{ channelId, messageId, emoji: non-empty string, guildId? }` | `{ guildId, channelId, messageId, emoji, url }` | Validates snowflakes & non-empty emoji; executes via `PacingMiddleware`. |
| `clickButton(input, opts?)` | `{ channelId, messageId, customId?, label?, rowIndex?, buttonIndex?, guildId? }` | `{ guildId, channelId, messageId, customId, label, url, submitted: true }` | Requires selector (`customId`, `label`, or `rowIndex`+`buttonIndex`). Verifies button exists (`component_not_found`) and `!disabled` (`component_disabled`). Strictly atomic—returns immediately upon submission without waiting for bot follow-ups. |
| `selectMenu(input, opts?)` | `{ channelId, messageId, customId?, rowIndex?, values: string[] (non-empty), guildId? }` | `{ guildId, channelId, messageId, customId, selectedValues, url, submitted: true }` | Verifies menu exists (`component_not_found`), `!disabled` (`component_disabled`), `values.length` within `[minValues, maxValues]`, and option membership for string selects (`invalid_select_values`). Strictly atomic—returns immediately upon submission. |
| `sendSlashCommand(input, opts?)` | `{ channelId, botUserId, commandName, args?: (string\|number\|boolean)[], guildId? }` | `{ guildId, channelId, botUserId, commandName, args, channelUrl, submitted: true }` | Validates `botUserId` snowflake and non-empty `commandName` (normalizes leading `/`). Strictly atomic—returns immediately upon submission without waiting for bot follow-ups. Wraps failures as `ServerActionError('slash_command_failed')`. |
| `manageChannel(input, opts?)` | `ServerManageChannelInput` (discriminated union below) | `{ action, guildId, channelId, name, parentId, archived, locked, deleted, url }` | Validates both target `channelId` (non-`create`) AND non-null `parentId` (`create`, `move_category`) against `SingleGuildGuard`. Immediately invalidates `${targetGuildId}:channels:list`, `${targetGuildId}:channels:list:archived`, and (on `delete`) `channel-guild:${channelId}` in `PacingMiddleware` on every successful mutation. |
| `manageRoles(input, opts?)` | `{ action: 'add' \| 'remove', userId, roleId, reason?, guildId? }` | `{ action, guildId, userId, roleId, applied: true }` | Validates `userId` and `roleId` snowflakes; executes through `SingleGuildGuard` and `PacingMiddleware`. |

### Exact `ServerManageChannelInput` & `ServerManageChannelTransportInput` Schemas

```ts
export type ServerManageChannelType =
  | 'text'
  | 'category'
  | 'voice'
  | 'announcement'
  | 'forum'
  | 'public_thread'
  | 'private_thread';

export type ServerManageChannelTransportInput =
  | { readonly action: 'create'; readonly name: string; readonly channelType?: ServerManageChannelType; readonly parentId?: string | null; readonly topic?: string; readonly reason?: string }
  | { readonly action: 'rename'; readonly channelId: string; readonly name: string; readonly reason?: string }
  | { readonly action: 'archive'; readonly channelId: string; readonly reason?: string }
  | { readonly action: 'unarchive'; readonly channelId: string; readonly reason?: string }
  | { readonly action: 'lock'; readonly channelId: string; readonly reason?: string }
  | { readonly action: 'unlock'; readonly channelId: string; readonly reason?: string }
  | { readonly action: 'move_category'; readonly channelId: string; readonly parentId: string | null; readonly reason?: string }
  | { readonly action: 'delete'; readonly channelId: string; readonly reason?: string };

export type ServerManageChannelInput = ServerManageChannelTransportInput & {
  readonly guildId?: string;
};
```
