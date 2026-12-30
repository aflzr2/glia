# Contract: Passive `/watch` Listener & Deterministic Rule Matcher

**Feature Branch**: `004-bot-user-app-and-watchers`  
**Module**: `src/account/watcherListener.ts`

---

## 1. Public Exports

- `normalizeWatchText(text: string): string`
- `extractSignificantTokens(normalizedRule: string): readonly string[]`
- `evaluateWatcherRule(ruleText: string, event: WatcherTriggerEvent): boolean`
- `matchWatchers(watchers: readonly WatcherRecord[], event: WatcherTriggerEvent): readonly WatcherRecord[]`
- `formatWatcherAlert(matchedWatchers: readonly WatcherRecord[], event: WatcherTriggerEvent, url: string): string`
- `createSelfbotWatcherEventSource(selfbotClient: SelfbotClient): WatcherEventSource`
- `WatcherListener`

---

## 2. Deterministic Text Matching Contract

### Normalization (`normalizeWatchText`)
1. Unicode NFKC normalization (`text.normalize('NFKC')`) + `.toLowerCase()`.
2. Arabic orthographic normalization:
   - Strip diacritics/tashkeel `[\u064B-\u065F\u0670]` and tatweel `\u0640`.
   - Map `أ`, `إ`, `آ` -> `ا`.
   - Map `ى` -> `ي`.
   - Map `ة` -> `ه`.
3. Replace non-alphanumeric Unicode punctuation (anything outside `[\p{L}\p{N}\s]`) with spaces.
4. Collapse consecutive whitespace to a single space and trim.

### Significant Token Extraction (`extractSignificantTokens`)
- Splits normalized rule on spaces.
- Filters tokens present in a compact grammatical/alert-intent stopword set (Arabic & English function words plus `watch`/`alert`/`notify`/`راقب`/`نبهني`/`بلغني`/`اخبرني`), keeping all meaningful domain terms (e.g., `ticket`, `تذكره`, `urgent`, `عاجل`, `support`, `دعم`, `new`, `جديد`, channel names, usernames).
- Deduplicates tokens preserving order.
- If stopword filtering removes every token, falls back to all normalized tokens so short/keyword rules still work.

### Event Haystack Construction (Text-Only — Zero Attachment Vision)
- For `message_create`: joins normalized `[event.content, event.channelName, event.parentName, event.authorDisplayName, event.authorUsername, event.authorId]` (skipping null/empty).
- For `channel_create`: joins normalized `[event.channelName, event.parentName, event.channelType]` (skipping null/empty).
- Never reads, downloads, or analyzes attachments, images, or embeds.

### Match Semantics (`evaluateWatcherRule`)
Returns `true` if and only if:
- `normalizedRule.length > 0` AND `haystack.length > 0`, AND
- EITHER `haystack.includes(normalizedRule)` (full phrase substring match)
- OR `significantTokens.length > 0 && significantTokens.every((token) => haystack.includes(token))`.

### Active-Only Filtering (`matchWatchers`)
- Filters strictly to `watcher.isActive === true` before evaluating `evaluateWatcherRule`.
- Preserves ascending ID order.

---

## 3. Consolidated Plain-Text Arabic Alert Format (`formatWatcherAlert`)

### Link Construction
- `message_create`: `buildMessageLink(targetGuildId, event.channelId, event.messageId)` -> `https://discord.com/channels/<TARGET_GUILD_ID>/<channelId>/<messageId>`
- `channel_create`: `buildChannelLink(targetGuildId, event.channelId)` -> `https://discord.com/channels/<TARGET_GUILD_ID>/<channelId>`

### Alert Structure (Plain-Text Arabic Only — Zero Embeds, Zero Buttons)
- Header indicating passive watch match (`تنبيه مراقبة:` for single watcher, or `تنبيه مراقبة (تطابق ${count} قواعد):` for multiple watchers).
- Bullet list of all matched active watchers: `- #${watcher.id}: ${watcher.ruleText}`.
- Concise Arabic event details:
  - For `message_create`: channel name (and parent category if available), author display name/username, and bounded message text snippet (`<= MAX_WATCH_ALERT_SNIPPET_CHARS`, or `"(رسالة بدون نص)"` when attachment-only message matched by channel/author).
  - For `channel_create`: newly created channel name (and parent category if available).
- Clickable Discord URL on its own line: `الرابط: ${url}`.
- Delivered strictly via `ownerDmSender.send(alertText)` — ensuring Owner Lock (`OWNER_USER_ID`), `PlainTextGuard`, `PacingMiddleware`, and automatic 2,000-character splitting.

---

## 4. `WatcherEventSource`, `WatcherDiagnosticEvent` & `WatcherListener` Lifecycle Contract

```ts
export interface WatcherEventSource {
  onGuildMessageCreate(
    listener: (event: WatcherMessageTriggerEvent) => void,
  ): () => void;
  onGuildChannelCreate(
    listener: (event: WatcherChannelTriggerEvent) => void,
  ): () => void;
}

export interface WatcherDiagnosticEvent {
  readonly level: 'warn' | 'error';
  readonly event: 'alert_delivery_failed' | 'evaluation_error';
  readonly message: string;
}

export interface WatcherListenerOptions {
  readonly targetGuildId: string;
  readonly guildGuard: SingleGuildGuard;
  readonly watcherRepository: WatcherRepository;
  readonly ownerDmSender: OwnerDmSender;
  readonly eventSource: WatcherEventSource;
  readonly getSelfUserId: () => string | null;
  readonly secretsToRedact?: readonly string[];
  readonly onDiagnostic?: (event: WatcherDiagnosticEvent) => void;
}
```

### Lazy Raw-Client Resolution in `createSelfbotWatcherEventSource(selfbotClient)`
- `createSelfbotWatcherEventSource(selfbotClient)` MUST resolve `selfbotClient.getRawClient()` **lazily** inside `onGuildMessageCreate(...)` and `onGuildChannelCreate(...)` (when `watcherListener.attach()` runs in Runtime Step 4 after `selfbotClient.start()`), NOT eagerly at construction time in Runtime Step 3 when `getRawClient()` is still `null`.
- Each subscriber returns an exact `client.off(...)` unsubscriber so `detach()` leaves zero orphan listeners.

### Methods
- `attach(): void` — idempotently subscribes to `eventSource.onGuildMessageCreate` and `eventSource.onGuildChannelCreate`.
- `detach(): void` — idempotently unsubscribes all listeners and marks listener detached/shutting down so late callbacks no-op.
- `isAttached(): boolean`
- `handleEvent(event: WatcherTriggerEvent): Promise<WatcherEvaluationOutcome>`:
  1. If detached / shutting down -> `{ status: 'ignored_shutting_down' }`.
  2. **Single-Guild Guard FIRST**: if `!guildGuard.isTargetGuild(event.guildId)` -> `{ status: 'ignored_foreign_guild' }` (never queries watchers, never sends DM).
  3. **Self-Author Check** (on `message_create`): if `selfUserId !== null && event.authorId === selfUserId` -> `{ status: 'ignored_self_author' }`.
  4. Fetch `activeWatchers = watcherRepository.listActive()`.
  5. Compute `matched = matchWatchers(activeWatchers, event)`. If `matched.length === 0` -> `{ status: 'no_match', evaluatedCount: activeWatchers.length }`.
  6. Build clickable URL (`buildMessageLink` or `buildChannelLink`) and consolidated plain-text Arabic alert (`formatWatcherAlert`).
  7. Deliver via `await ownerDmSender.send(alertText)`.
     - Success -> `{ status: 'alert_sent', matchedWatcherIds, url }`.
     - Error -> emit redacted `WatcherDiagnosticEvent` (`event: 'alert_delivery_failed'`), NEVER crash listener, NEVER send automated disconnect/health DM -> `{ status: 'alert_failed', matchedWatcherIds, url, errorMessage }`.
