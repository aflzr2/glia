# Module Contract: Message Formatter & Clickable Discord Link Builders

**Feature**: `002-user-account-and-pacing` | **Module**: `src/core/messageFormatter.ts`

Pure, stateless formatting and link-building module with zero Discord client or network dependencies.

---

## Public API

```typescript
export function buildChannelLink(
  guildId: string,
  channelId: string,
): string;

export function buildMessageLink(
  guildId: string,
  channelId: string,
  messageId: string,
): string;

export function splitMessage(
  text: string,
  maxChunkLength?: number,
): string[];

export function formatOutboundMessage(
  text: string,
  options?: FormatMessageOptions,
): FormattedMessageOutput;
```

---

## Behavioral Contract

### 1. Clickable Discord Link Builders (`buildChannelLink`, `buildMessageLink`)
- Validate every identifier (`guildId`, `channelId`, and `messageId` for message links) strictly against `DISCORD_SNOWFLAKE_REGEX` (`/^\d{17,20}$/`).
- Throw `ValidationError` if any identifier is missing, empty, contains non-digits/whitespace, or has length outside `17..20`.
- Exact output formats (FR-019):
  - `buildChannelLink(guildId, channelId)` → `https://discord.com/channels/${guildId}/${channelId}`
  - `buildMessageLink(guildId, channelId, messageId)` → `https://discord.com/channels/${guildId}/${channelId}/${messageId}`

### 2. Message Auto-Splitter (`splitMessage`)
- **Input validation**:
  - Rejects empty or whitespace-only `text` (`text.trim().length === 0`) with `ValidationError` (FR-016, Clarification #3).
  - Default `maxChunkLength = DISCORD_MAX_MESSAGE_LENGTH` (`2_000`). Must be a safe integer in `[1, 2_000]`; throws `ValidationError` otherwise.
- **Short text fast path**:
  - If `text.length <= maxChunkLength`, returns `[text]` unmodified.
- **Multi-chunk splitting algorithm** (strict boundary priority per FR-016, FR-017 & Clarification #3):
  - Tracks UTF-16 `length <= maxChunkLength` per chunk so every chunk strictly satisfies Discord's 2,000-character limit.
  - Identifies all clickable Discord link spans (`https://discord.com/channels/\d{17,20}/\d{17,20}(?:/\d{17,20})?`) in the remaining slice so no candidate split cuts inside a Discord link whenever an earlier boundary exists.
  - Searches within `[1, maxChunkLength]` in strict priority order:
    1. **Paragraph break** (`\n\n`): last paragraph break producing a non-empty left chunk.
    2. **Line break** (`\n`): last newline producing a non-empty left chunk.
    3. **Whitespace / word boundary** (`/\s/`): last whitespace character producing a non-empty left chunk.
    4. **Safe grapheme fallback**: used ONLY when an unbroken token exceeds `maxChunkLength` (no valid boundary in `[1, maxChunkLength]`). Steps along grapheme clusters via `Intl.Segmenter('und', { granularity: 'grapheme' })` (native in Node 20+) so surrogate pairs, emojis, ZWJ sequences, and Arabic combining marks are never split mid-character while keeping UTF-16 `chunk.length <= maxChunkLength`.
  - **Boundary whitespace handling**:
    - Trims ONLY the separating boundary whitespace at the split point (trailing boundary whitespace on the emitted chunk and leading boundary whitespace on the remainder) so subsequent chunks do not start with stray spaces/newlines while preserving all content characters without loss.
    - When falling back to grapheme splitting on an unbroken token, trims nothing (`chunks.join('') === originalToken`).
  - **Post-conditions**:
    - Every returned chunk satisfies `1 <= chunk.length <= maxChunkLength`.
    - Zero lone UTF-16 surrogates (`[\uD800-\uDFFF]`) introduced by splitting.
    - Clickable Discord URLs remain intact whenever a preceding boundary exists within budget.

### 3. Outbound Message Formatter & Attachment Fallback (`formatOutboundMessage`)
- **Input validation**:
  - Rejects empty or whitespace-only `text` with `ValidationError`.
  - `maxChunkLength`: default `2_000` (integer in `[1, 2_000]`).
  - `maxInlineChunks`: default `DEFAULT_INLINE_CHUNK_CAP` (`4`, positive safe integer).
  - `attachmentFormat`: default `'md'` (`'md' | 'txt'`).
  - `attachmentFilename`: optional override; defaults to `'report.md'` (when `'md'`) or `'report.txt'` (when `'txt'`). Validated using the same safe base filename rules as `PlainTextGuard` (`filename === filename.trim()`, no `/`, `\`, `..`, or control chars `[\x00-\x1f\x7f]`, case-insensitive `.md` or `.txt` extension, non-empty trimmed stem not starting with `.`); throws `ValidationError` if invalid.
  - `coverMessage`: optional custom plain-text cover note; defaults to `DEFAULT_ARABIC_ATTACHMENT_COVER` (`'التقرير طويل وتم إرفاقه في ملف نصي كامل أدناه.'`). Throws `ValidationError` if empty/whitespace-only or `coverMessage.length > 2_000` (Clarification #3, FR-018).
- **Mode selection**:
  - If `options?.forceAttachment === true`: returns `{ mode: 'attachment', coverText, attachment: { filename, content: text } }`.
  - Otherwise computes `chunks = splitMessage(text, maxChunkLength)`:
    - If `chunks.length <= maxInlineChunks`: returns `{ mode: 'inline', chunks }`.
    - If `chunks.length > maxInlineChunks`: returns `{ mode: 'attachment', coverText, attachment: { filename, content: text } }` where `attachment.content` is the **full unmodified** input `text`.
