# Feature Specification: User Account Runtime, Safety Guards, Natural Pacing, and Owner DM Bridge

**Feature Branch**: `002-user-account-and-pacing`

**Created**: 2026-12-30

**Status**: Draft

**Input**: User description: "Phase 2 foundation for Glia: User Account runtime wrapper with clean startup, readiness status, and graceful shutdown; centralized Single-Guild Guard strictly locking all server operations to TARGET_GUILD_ID (1424000843795136645) and raising a guard error before hitting Discord on any foreign guild ID; centralized Pacing Middleware enforcing a fixed randomized 1,000ms–2,000ms human-like delay between every User Account Discord API call, automatic HTTP 429 Retry-After backoff, and TTL caching for guild/channel metadata with no bypass flags or multi-speed profiles; Plain-Text-Only Outbound Guard structurally forbidding Discord embeds and message components/buttons on all User Account messages in any channel or DM; Message Formatter with 2,000-character auto-splitting preserving line/word boundaries, .txt/.md attachment fallback for oversized reports, and clickable https://discord.com/channels/<guildId>/<channelId>[/<messageId>] link builders; Owner DM Sender delivering plain-text Arabic DMs from the User Account strictly to OWNER_USER_ID (610106151060635649) through the Plain-Text Guard and Pacing Middleware; Owner DM Listener capturing plain-text DMs strictly from OWNER_USER_ID (ignoring self and all non-owner users), routing replies first to the owner interaction bridge (origin: user_dm), and when no interaction is pending, handling cancel keywords ('الغ'/'cancel') or invoking a new-task enqueue callback; strictly adhering to all 13 constitutional Permanent Out-of-Scope exclusions."

## Clarifications

### Session 2026-12-30

- Q: How should the Pacing Middleware measure inter-call delays for the first vs. subsequent calls, normalize HTTP `429` `Retry-After` durations, and behave on per-call cancellation versus shutdown? → A: The first remote call after startup (or when no prior call has occurred) executes immediately without a preceding sleep; every subsequent serialized remote call waits a fresh randomized 1,000 ms–2,000 ms delay measured from the settlement (completion or failure) of the immediately preceding remote call, including after a `429` retry settles. On HTTP `429`, `Retry-After` is normalized to whole milliseconds (rounded up) whether provided in whole/fractional seconds or milliseconds, falling back to a minimum 1,000 ms wait if missing, zero, or malformed, up to the configured retry limit (default 3 retries). Aborting a single waiting call rejects only that call promptly without blocking later queued calls, while graceful shutdown aborts and rejects all pending queued pacing/backoff waits.
- Q: What exact outbound fields and attachment constraints should the Plain-Text-Only Outbound Guard permit, strip, or reject? → A: The guard enforces a strict plain-text outbound contract permitting only plain-text `content` (at most 2,000 characters), optional plain-text report attachments (`.txt` or `.md`, case-insensitive extension, safe base filename with no path separators, non-empty content, at most 8 MiB per file), and an optional plain-text reply target reference (valid 17–20 digit message snowflake for in-server replies in later phases). Any payload containing non-empty `embeds`, any singular `embed`, non-empty `components`, or other non-plain-text rich/interactive structures (such as stickers or polls) is rejected immediately before contacting Discord; empty `embeds` or `components` arrays are stripped/omitted rather than transmitted, and payloads with neither non-empty trimmed text nor at least one valid attachment are rejected.
- Q: How should the Message Formatter handle empty input, split-boundary whitespace, automatic attachment fallback thresholds, and default cover note / filename values? → A: Empty or whitespace-only input text is rejected with a validation error. When splitting text over 2,000 characters, preferred cut points follow strict priority—paragraph break, then line break, then whitespace/word boundary (keeping clickable Discord links intact whenever a prior boundary exists), and safe character splitting only for unbroken tokens over 2,000 characters—trimming only the separating boundary whitespace at the cut point while preserving all content characters and multi-byte/emoji characters without loss. Automatic attachment fallback triggers whenever inline splitting would exceed the inline chunk cap (default 4 chunks, i.e., more than 4 chunks) or when explicitly requested, emitting a concise plain-text cover message (at most 2,000 characters; defaulting to a concise Arabic notice when no custom cover is provided, and rejecting custom cover messages over 2,000 characters) paired with a plain-text `.md` (default `report.md`) or `.txt` (`report.txt`) attachment containing the full unmodified report text.
- Q: How should the Owner DM Sender handle DM channel lookup caching, explicit recipient checks, and partial failures during multi-chunk delivery? → A: The Owner DM Sender is permanently bound to `OWNER_USER_ID` and immediately rejects any explicitly supplied recipient identifier that does not strictly equal `OWNER_USER_ID` before contacting Discord. Opening or resolving `OWNER_USER_ID`'s DM channel runs through the Pacing Middleware on first send and is cached locally for subsequent sends (invalidated on disconnect, DM delivery failure, or graceful shutdown) so multi-chunk deliveries do not re-fetch the DM channel before each chunk. If any chunk in a multi-chunk send fails after Pacing Middleware retry handling, delivery halts immediately without sending remaining chunks, propagates a sanitized error reporting how many chunks succeeded (never exposing `USER_TOKEN`), and never falls back to any server channel.
- Q: What are the exact User Account runtime readiness transitions and idempotency rules on startup, unexpected disconnect, and shutdown, and how should the Owner DM Listener handle text preservation and callback errors? → A: Startup transitions `disconnected` → `connecting` → `ready`; repeated startup requests while `connecting` join the in-progress startup, while `ready` succeed idempotently without registering duplicate listeners, and during `shutting_down` reject cleanly. Startup failure or unexpected disconnect transitions readiness to `disconnected`, clears cached DM channel and metadata state, records sanitized diagnostics omitting `USER_TOKEN`, and sends zero automated health/disconnect/token-expiry DM alerts. Shutdown is idempotent across all states (`shutting_down` → `disconnected`), detaches DM listeners, aborts pending pacing waits, clears caches, and closes the session cleanly. Inbound valid owner DMs pass verbatim text first to the shared owner interaction bridge (`user_dm` origin); only when no interaction is pending does the listener route trimmed exact `"الغ"` / case-insensitive `"cancel"` to the optional cancel callback or pass trimmed non-empty text to the optional new-task enqueue callback, catching and isolating any callback error with sanitized diagnostics.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Strict Single-Guild Isolation Guard (Priority: P1)

Every server operation initiated through the User Account is strictly confined to the single configured target server (`TARGET_GUILD_ID`, `1424000843795136645`). Any attempt to read, search, write, or manage resources belonging to any other server—or with a missing or malformed server identifier—is rejected immediately with a guard error before any remote request reaches Discord.

**Why this priority**: Structural single-guild isolation is a constitutional safety invariant ensuring the owner's personal account can never inspect or modify unintended servers even if an instruction is ambiguous or an assistant produces a wrong identifier.

**Independent Test**: Can be fully tested by validating operations targeting the locked server, foreign servers, malformed identifiers, and channel/message contexts, verifying that only `TARGET_GUILD_ID` is permitted and every foreign or invalid request is blocked prior to any remote call.

**Acceptance Scenarios**:

1. **Given** the Single-Guild Guard is configured with `TARGET_GUILD_ID`, **When** a server operation supplies a guild identifier matching `TARGET_GUILD_ID`, **Then** the guard allows the operation to proceed.
2. **Given** the Single-Guild Guard is configured with `TARGET_GUILD_ID`, **When** a server operation supplies any guild identifier other than `TARGET_GUILD_ID`, **Then** the guard immediately rejects the operation with a guard error before any remote Discord request is issued.
3. **Given** a server operation targets a channel or resource whose owning guild identifier is missing, empty, or not a valid Discord snowflake, **When** validated by the guard, **Then** the guard rejects the operation immediately without falling back to a default guild or contacting Discord.
4. **Given** an operator or caller interacts with the Single-Guild Guard, **When** inspecting its configuration, **Then** only a single locked guild identifier is supported and no multi-server allowlist or override option exists.

---

### User Story 2 - Plain-Text-Only Outbound Safety Guard (Priority: P1)

Every outbound message sent by the User Account—whether posted inside the locked server or sent to the owner's private DM—passes through a structural Plain-Text-Only Outbound Guard that permits plain text (plus plain-text report attachments where applicable) and unconditionally forbids Discord embeds and interactive message components/buttons before any remote send occurs.

**Why this priority**: Personal Discord user accounts must never emit bot-style embeds or interactive buttons; structural enforcement at the send boundary guarantees safety regardless of upstream prompt or assistant behavior.

**Independent Test**: Can be fully tested by passing valid plain-text payloads, payloads with allowed `.txt`/`.md` attachments, payloads containing embeds, payloads containing components/buttons, and empty payloads through the guard and verifying that non-plain-text payloads are rejected before reaching Discord.

**Acceptance Scenarios**:

1. **Given** an outbound User Account message containing non-empty plain text (and optionally a plain-text `.txt` or `.md` report file attachment), **When** validated by the Plain-Text-Only Outbound Guard, **Then** the guard approves the sanitized plain-text payload for delivery.
2. **Given** an outbound User Account message targeting either a server channel or the owner's DM includes any embed payload (`embeds` or singular `embed`), **When** validated by the Plain-Text-Only Outbound Guard, **Then** the guard immediately rejects the message with a structural safety error before any remote Discord request is made.
3. **Given** an outbound User Account message targeting either a server channel or the owner's DM includes any interactive message components or buttons (`components`), **When** validated by the Plain-Text-Only Outbound Guard, **Then** the guard immediately rejects the message with a structural safety error before any remote Discord request is made.
4. **Given** an outbound User Account message has neither non-empty text content nor an allowed plain-text attachment, **When** validated by the Plain-Text-Only Outbound Guard, **Then** the guard rejects the payload as empty before any remote Discord request is made.

---

### User Story 3 - Fixed Natural Pacing, Rate-Limit Backoff, and Metadata Caching (Priority: P1)

Every remote Discord operation executed by the User Account flows through a centralized Pacing Middleware that serializes outbound remote calls with a fixed randomized human-like delay between 1,000 ms and 2,000 ms, automatically backs off and retries on HTTP `429` `Retry-After` rate-limit responses, and caches target guild and channel metadata for a bounded time-to-live (TTL) to reduce redundant traffic—with zero bypass flags and zero multi-speed profiles.

**Why this priority**: Deterministic human-paced traffic, automatic rate-limit compliance, and metadata caching protect the owner's User Account from anomalous request bursts and rate-limit penalties.

**Independent Test**: Can be fully tested by executing sequential and concurrent remote calls through the pacing layer, simulating HTTP `429` responses with `Retry-After` intervals, and querying cached guild/channel metadata within and past its TTL to verify spacing, backoff retries, cache reuse, and absence of bypass controls.

**Acceptance Scenarios**:

1. **Given** multiple remote User Account operations are invoked in rapid succession or concurrently, **When** they execute through the Pacing Middleware, **Then** they run sequentially with a randomized wait of at least 1,000 ms and at most 2,000 ms between every consecutive remote call.
2. **Given** a paced remote call receives an HTTP `429` rate-limit response indicating a `Retry-After` delay, **When** the Pacing Middleware handles the response, **Then** it waits at least the specified `Retry-After` interval and automatically retries the call up to the configured maximum retry count.
3. **Given** guild or channel metadata for `TARGET_GUILD_ID` was recently fetched through the Pacing Middleware, **When** the same metadata is requested again before its TTL expires, **Then** the cached entry is returned immediately without performing a remote call or incurring a pacing delay.
4. **Given** cached guild or channel metadata has expired past its TTL or been explicitly invalidated, **When** the metadata is requested again, **Then** the Pacing Middleware performs a fresh paced remote fetch and updates the cache.
5. **Given** any caller invokes the Pacing Middleware, **When** configuring or executing calls, **Then** no bypass flag and no multi-speed profile (`safe`/`fast` switcher) exists to disable or shorten the fixed 1,000 ms–2,000 ms delay window.

---

### User Story 4 - Message Formatting, Auto-Splitting, Attachment Fallback, and Clickable Links (Priority: P2)

Long Arabic or English summaries, questions, and server references are automatically formatted for Discord's 2,000-character message limit: standard long text splits cleanly at paragraph, line, or word boundaries; oversized reports automatically switch to a plain-text cover note accompanied by a `.txt` or `.md` file attachment containing the full report; and server channel or message identifiers format into clickable `https://discord.com/channels/...` links.

**Why this priority**: Owner DM feedback relies on clear, intact plain-text delivery without truncation or ugly broken links, while keeping oversized reports clean via plain-text file attachments instead of flooding DMs.

**Independent Test**: Can be fully tested by formatting short messages, multi-chunk Arabic and English messages exceeding 2,000 characters, unbroken long tokens, oversized reports triggering attachment fallback, and channel/message link inputs, verifying chunk bounds, boundary preservation, attachment metadata, and exact URL formats.

**Acceptance Scenarios**:

1. **Given** plain text of 2,000 characters or fewer, **When** formatted for delivery, **Then** it is produced as a single inline plain-text chunk with content preserved.
2. **Given** plain text exceeding 2,000 characters but within the inline multi-message cap (default up to 4 chunks), **When** formatted for delivery, **Then** it is split into ordered chunks each strictly at most 2,000 characters, preferring paragraph/newline breaks first, then word boundaries, trimming only boundary split whitespace while preserving all content without dropping characters.
3. **Given** an oversized report whose length would exceed the inline multi-message cap (or when attachment fallback is explicitly selected), **When** formatted for delivery, **Then** it produces a concise plain-text cover message (at most 2,000 characters) paired with a plain-text `.md` or `.txt` file attachment containing the complete unmodified report.
4. **Given** a valid guild identifier and channel identifier (and optionally a message identifier), **When** a clickable Discord link is constructed, **Then** the formatter returns `https://discord.com/channels/<guildId>/<channelId>` for a channel reference or `https://discord.com/channels/<guildId>/<channelId>/<messageId>` for a message reference, and rejects invalid snowflake identifiers.

---

### User Story 5 - Owner-Locked Plain-Text DM Sender (Priority: P2)

Every outbound message sent by the User Account to the owner—including Arabic summaries, clarifying questions, approval plans, watcher alerts, and error notices—is delivered exclusively to `OWNER_USER_ID` (`610106151060635649`) through both the Plain-Text-Only Outbound Guard and the Pacing Middleware, applying automatic 2,000-character splitting or `.txt`/`.md` attachment fallback.

**Why this priority**: Enforces stealth DM-only reporting, strict owner isolation, plain-text safety, and natural pacing across every outbound owner notification.

**Independent Test**: Can be fully tested by sending short Arabic messages, multi-chunk Arabic reports, and oversized reports through the Owner DM Sender against a mocked User Account transport, verifying recipient locking to `OWNER_USER_ID`, guard validation, paced chunk delivery, and zero embeds or buttons.

**Acceptance Scenarios**:

1. **Given** a short plain-text Arabic message for the owner, **When** sent via the Owner DM Sender, **Then** it is validated by the Plain-Text Guard, paced through the Pacing Middleware, and delivered strictly to `OWNER_USER_ID`'s DM channel.
2. **Given** an Arabic report exceeding 2,000 characters within the inline multi-message cap, **When** sent via the Owner DM Sender, **Then** each formatted chunk is delivered sequentially in order to `OWNER_USER_ID`, with each send passing through both the Plain-Text Guard and the Pacing Middleware.
3. **Given** an oversized Arabic report exceeding the inline multi-message cap, **When** sent via the Owner DM Sender, **Then** a concise Arabic plain-text cover note and a `.md` or `.txt` attachment containing the full report are sent to `OWNER_USER_ID` via the Plain-Text Guard and Pacing Middleware with zero embeds or interactive buttons.
4. **Given** a caller attempts to send an Owner DM targeting any user other than `OWNER_USER_ID` or containing embeds/components, **When** invoked, **Then** the send is rejected before contacting Discord.

---

### User Story 6 - Owner-Only DM Listener and Reply/Cancel/Enqueue Routing (Priority: P2)

When `OWNER_USER_ID` (`610106151060635649`) sends a plain-text DM directly to the User Account, the Owner DM Listener ignores messages from the User Account itself, non-owner users, and server channels; routes valid owner messages first to the owner interaction bridge tagged with User Account DM origin (`user_dm`) when an interaction wait is pending; and when no interaction wait is pending, triggers active-task cancellation on `"الغ"` or `"cancel"` or invokes the new-task enqueue callback for new plain-text requests.

**Why this priority**: Enables the owner to reply naturally in the exact User Account DM thread where questions and approval plans arrive—preventing reply deadlocks—while also allowing the owner to cancel active tasks or start new tasks directly from DM under Strict Owner Lock.

**Independent Test**: Can be fully tested by dispatching simulated DM and server messages from `OWNER_USER_ID`, the User Account itself, and unauthorized users under both pending-interaction and idle states, verifying silent filtering, interaction-first resolution, cancel keyword handling, and new-task enqueue routing.

**Acceptance Scenarios**:

1. **Given** a pending `ask_owner` or `need-approval` wait exists on the owner interaction bridge, **When** `OWNER_USER_ID` sends a plain-text DM to the User Account, **Then** the listener delivers the message to the owner interaction bridge with origin `user_dm`, resolving or cancelling the pending wait without invoking the new-task enqueue callback.
2. **Given** no interaction wait is pending, **When** `OWNER_USER_ID` sends `"الغ"` or `"cancel"` (trimmed exact match, case-insensitive for `"cancel"`) in User Account DM, **Then** the listener invokes the cancel-task callback and does not enqueue a new task.
3. **Given** no interaction wait is pending, **When** `OWNER_USER_ID` sends any other non-empty plain-text DM (including a multi-word instruction containing `"cancel"` or `"الغ"` as part of a sentence), **Then** the listener invokes the new-task enqueue callback with the owner's message text.
4. **Given** an incoming message is sent by any user other than `OWNER_USER_ID`, by the User Account itself (echo of its own outbound DM), or in any non-DM channel (such as a server channel or group chat), **When** received by the Owner DM Listener, **Then** it is silently ignored with zero replies, zero wait resolutions, and zero task enqueues.
5. **Given** `OWNER_USER_ID` sends a DM containing only whitespace or only attachments/images with no text content, **When** received by the Owner DM Listener, **Then** it is ignored cleanly without attempting image or attachment analysis.

---

### User Story 7 - User Account Runtime Lifecycle and Readiness Management (Priority: P3)

The operator relies on a clean User Account runtime wrapper that authenticates using `USER_TOKEN`, exposes current readiness status for operational checks (such as status reporting), activates the Owner DM Listener once running, rejects remote operations cleanly while disconnected, and performs an idempotent graceful shutdown—without ever exposing `USER_TOKEN` or sending automated account health or disconnect DM alerts.

**Why this priority**: Unifies connection management, readiness reporting, listener registration, and clean teardown while adhering strictly to Secret Hygiene and Constitutional Out-of-Scope #11.

**Independent Test**: Can be fully tested by starting the runtime with a simulated client, inspecting readiness transitions (`disconnected` -> `connecting` -> `ready` -> `disconnected`), confirming operations fail cleanly when not ready, testing secret redaction on startup errors, and invoking shutdown multiple times to verify idempotent cleanup with zero outbound health/disconnect DMs.

**Acceptance Scenarios**:

1. **Given** valid runtime configuration (`USER_TOKEN`, `OWNER_USER_ID`, `TARGET_GUILD_ID`), **When** the User Account runtime starts and completes authentication, **Then** it transitions to ready state, reports readiness as ready, and actively listens for Owner DMs.
2. **Given** the User Account runtime has not started, is disconnected, or has shut down, **When** a caller attempts a guarded User Account operation or Owner DM send, **Then** the operation is rejected cleanly with a not-ready error rather than issuing an uninitialized remote call.
3. **Given** startup authentication fails or the User Account session unexpectedly disconnects, **When** the failure or disconnect occurs, **Then** readiness status updates accurately, any error diagnostics omit `USER_TOKEN`, and zero automated health, disconnect, or token-expiry DM alerts are sent.
4. **Given** the User Account runtime is active, **When** graceful shutdown is invoked (once or repeatedly), **Then** the runtime detaches listeners, clears cached metadata and pending timers, disconnects cleanly, and remains in disconnected state without error.

---

### Edge Cases

- **Self-DM echo prevention**: Because outbound Owner DMs sent by the User Account appear in the same DM channel where `OWNER_USER_ID` replies, the listener MUST ignore any message authored by the User Account's own user identifier—even if misconfigured—to prevent infinite self-reply loops.
- **Unbroken long strings and multi-byte characters**: When a single word, URL, or line exceeds 2,000 characters with no whitespace or line breaks, the message splitter MUST fall back to safe character splitting without exceeding 2,000 characters and without splitting mid-emoji or mid-multi-byte character.
- **RTL Arabic punctuation and mixed Arabic/English lines**: Splitting mixed Arabic and English text (such as Arabic summaries containing English channel names and `https://discord.com/channels/...` links) MUST avoid breaking inside a Discord URL whenever a preceding line or word boundary is available within the 2,000-character budget.
- **Non-plain-text attachment or embed evasion**: Outbound payloads containing empty `embeds` or `components` arrays MUST NOT forward those properties to Discord (they are stripped/omitted); any non-empty `embeds`, non-empty `components`, singular `embed` field, or other rich/interactive structures (such as stickers or polls) MUST be rejected with a guard error. Outbound attachments on User Account messages are limited to non-empty plain-text `.txt` or `.md` report files (case-insensitive extension, safe base filename with no path separators, at most 8 MiB per file).
- **HTTP `429` retry exhaustion and non-429 errors**: If Discord repeatedly returns HTTP `429` beyond the maximum retry attempts (default 3 retries), the Pacing Middleware MUST fail cleanly with a rate-limit error rather than looping indefinitely. If a `429` response omits or supplies a non-positive/malformed `Retry-After` value, the middleware MUST fall back to a minimum 1,000 ms wait before retrying. Non-429 errors (such as missing permissions or unknown channel) MUST NOT trigger rate-limit retries and MUST NOT stall subsequent queued calls in the pacing chain.
- **Cancellation during pacing or backoff wait**: If a single caller cancels while waiting in the 1,000 ms–2,000 ms pacing delay or during an HTTP `429` `Retry-After` backoff, that waiting call MUST abort and reject promptly without blocking subsequent paced operations. During graceful shutdown, all pending queued pacing and backoff waits MUST abort and reject cleanly.
- **Failed metadata fetches must not poison TTL cache**: If a remote guild or channel metadata fetch fails, the failure MUST NOT be stored in the TTL cache so subsequent attempts can retry cleanly.
- **Stale cache after mutations**: The TTL cache MUST support targeted invalidation (by cache key or full clear) so subsequent phases that create, rename, or delete channels can invalidate stale channel lists immediately.
- **Exact vs. substring cancellation keyword matching in DM**: When no interaction wait is pending, only trimmed exact `"الغ"` or case-insensitive `"cancel"` triggers active-task cancellation; a longer message such as `"cancel only ticket 2"` MUST be forwarded to the new-task enqueue callback so natural instructions are never misclassified as cancellations.
- **Callback errors in Owner DM Listener**: If the cancel callback or enqueue callback throws an unexpected error while processing an owner DM, the listener MUST handle the failure gracefully without crashing the User Account runtime or leaking secrets.
- **Repeated startup or shutdown calls**: Calling shutdown multiple times (or before startup completes) MUST be idempotent and leave zero dangling timers or duplicate listeners. Calling start while already connecting or ready MUST be handled cleanly without registering duplicate DM listeners.
- **Owner DM channel unavailable or delivery failure**: If opening the owner's DM channel or delivering any chunk of a multi-chunk Owner DM fails, the Owner DM Sender MUST immediately halt remaining chunks, invalidate any cached DM channel reference, and propagate a clear sanitized error reporting the completed chunk count (never containing `USER_TOKEN`) without posting fallback messages to any server channel (Constitutional Principle III).

## Requirements *(mandatory)*

### Functional Requirements

#### User Account Runtime Lifecycle & Readiness

- **FR-001**: System MUST provide a User Account runtime lifecycle wrapper that initializes using the validated configuration (`USER_TOKEN`, `OWNER_USER_ID`, `TARGET_GUILD_ID`), supports explicit startup (`disconnected` → `connecting` → `ready`) and idempotent graceful shutdown (`shutting_down` → `disconnected` across any state), and exposes current connection readiness status (`disconnected`, `connecting`, `ready`, or `shutting_down`). Repeated startup calls while already `connecting` MUST join the in-progress startup, repeated startup calls while `ready` MUST succeed idempotently without registering duplicate listeners, and startup calls while `shutting_down` MUST be rejected cleanly. Graceful shutdown MUST detach listeners, abort pending pacing waits, clear TTL and DM channel caches, and close the underlying session cleanly.
- **FR-002**: System MUST reject User Account remote operations cleanly with a not-ready error whenever the User Account runtime is not in `ready` state.
- **FR-003**: System MUST ensure `USER_TOKEN` never appears in startup errors, runtime error messages, readiness reports, or diagnostic logs (Constitutional Principle X).
- **FR-004**: System MUST update readiness to `disconnected`, clear cached DM channel and metadata state, and emit only sanitized diagnostics (omitting `USER_TOKEN`) when startup fails or the User Account session unexpectedly disconnects, and MUST NOT send any automated account health, disconnect, reconnect, or token-expiry DM alerts (Constitutional Permanent Out-of-Scope #11).

#### Centralized Single-Guild Guard

- **FR-005**: System MUST provide a centralized Single-Guild Guard locked exclusively to the single configured `TARGET_GUILD_ID` (valid 17–20 digit numeric Discord snowflake, e.g., `1424000843795136645`).
- **FR-006**: System MUST validate every User Account server operation's target guild identifier through the Single-Guild Guard prior to issuing any remote Discord request, immediately raising a dedicated Single-Guild Guard error whenever the guild identifier is missing, malformed, or does not strictly equal `TARGET_GUILD_ID`.
- **FR-007**: System MUST also guard channel-scoped and resource-scoped server operations by verifying that the associated guild identifier strictly equals `TARGET_GUILD_ID` before any remote read, search, or write is executed, with zero support for multi-guild targets or override flags (Constitutional Principle II & Permanent Out-of-Scope #5).

#### Centralized Pacing Middleware & Metadata TTL Cache

- **FR-008**: System MUST route every remote Discord request made by the User Account (both server operations and Owner DM sends) through a centralized Pacing Middleware that serializes remote calls. The first remote call after startup (when no prior call has occurred) executes immediately without a preceding sleep; every subsequent remote call MUST wait a fresh randomized delay between **1,000 ms and 2,000 ms inclusive** measured from the settlement (completion or failure) of the immediately preceding remote call, including after a `429` retry settles.
- **FR-009**: System MUST NOT expose any pacing bypass flag, zero-delay option, or multi-speed pacing profile (`safe`/`fast` switcher) in the Pacing Middleware or runtime configuration (Constitutional Principle VII & Permanent Out-of-Scope #4).
- **FR-010**: System MUST detect HTTP `429` rate-limit responses in the Pacing Middleware, normalize the server-indicated `Retry-After` duration to whole milliseconds (rounded up, supporting both whole/fractional second and millisecond representations accurately, and falling back to a minimum 1,000 ms wait if missing, zero, or malformed), wait at least that duration before retrying, and enforce a bounded maximum retry limit (default 3 retries) before propagating a rate-limit error.
- **FR-011**: System MUST propagate non-429 errors without rate-limit retrying while keeping the pacing chain healthy for subsequent calls; aborting a single waiting call via cancellation signal MUST reject only that call promptly without blocking subsequent queued calls, while graceful shutdown MUST abort and reject all pending queued pacing/backoff waits cleanly.
- **FR-012**: System MUST provide a TTL cache within the Pacing Middleware for `TARGET_GUILD_ID` guild and channel metadata (default TTL 60,000 ms), returning fresh cached entries without issuing remote calls or consuming a pacing delay, expiring entries automatically past their TTL, never caching failed fetches, and supporting explicit cache invalidation and clear-on-shutdown.

#### Plain-Text-Only Outbound Guard

- **FR-013**: System MUST route every outbound User Account message (in both server channels and Owner DMs) through a centralized Plain-Text-Only Outbound Guard prior to sending to Discord.
- **FR-014**: System MUST structurally reject any outbound User Account message payload containing non-empty `embeds`, a singular `embed` field, non-empty `components` (buttons, select menus, or action rows), or other non-plain-text rich/interactive structures (such as stickers or polls) with a dedicated plain-text safety guard error before hitting Discord, and MUST strip/omit empty `embeds`/`components` properties so no non-plain-text structures are ever transmitted (Constitutional Principle V & Permanent Out-of-Scope #6, #7).
- **FR-015**: System MUST enforce a strict plain-text outbound payload contract permitting only plain-text `content` (at most 2,000 characters per Discord message), optional plain-text report attachments (`.txt` or `.md`, case-insensitive extension, safe base filename with no path separators, non-empty content, at most 8 MiB per file), and an optional plain-text reply target reference (valid 17–20 digit message snowflake for in-server replies), requiring every payload to include either non-empty trimmed text or at least one valid attachment and rejecting empty payloads, disallowed attachment types, invalid filenames, or oversized files before hitting Discord.

#### Message Formatter & Clickable Link Builders

- **FR-016**: System MUST provide a Message Formatter that rejects empty or whitespace-only input text with a validation error and splits plain-text messages exceeding 2,000 characters into ordered chunks each strictly at most 2,000 characters, preferring paragraph breaks first, then line breaks, then whitespace/word boundaries, and falling back to safe character splitting (preserving emoji and multi-byte characters) only when a single unbroken token exceeds 2,000 characters. Only separating boundary whitespace at cut points is trimmed so subsequent chunks do not begin with stray whitespace, while all content characters are preserved without loss.
- **FR-017**: System MUST preserve clickable Discord links intact whenever a valid split boundary exists before the link within the 2,000-character budget.
- **FR-018**: System MUST provide oversized report attachment fallback whenever inline splitting would produce more than the inline multi-message chunk cap (default 4 chunks, i.e., more than 4 chunks of up to 2,000 characters each), or when attachment mode is explicitly requested, producing a concise plain-text cover message (at most 2,000 characters; defaulting to a concise Arabic notice when no custom cover is supplied, and rejecting custom cover messages exceeding 2,000 characters) paired with a plain-text `.md` (default `report.md`) or `.txt` (`report.txt`) file attachment containing the full unmodified report text.
- **FR-019**: System MUST provide clickable Discord link builders validating numeric 17–20 digit snowflake identifiers and outputting `https://discord.com/channels/<guildId>/<channelId>` for channels and `https://discord.com/channels/<guildId>/<channelId>/<messageId>` for messages.

#### Owner DM Sender

- **FR-020**: System MUST provide an Owner DM Sender permanently bound to `OWNER_USER_ID` (`610106151060635649`) that delivers outbound plain-text messages from the User Account strictly to `OWNER_USER_ID`, immediately rejecting any explicitly supplied recipient user identifier that does not strictly equal `OWNER_USER_ID` before hitting Discord.
- **FR-021**: System MUST format every Owner DM through the Message Formatter (applying 2,000-character auto-splitting or `.txt`/`.md` attachment fallback), validate every outbound chunk or attachment payload through the Plain-Text-Only Outbound Guard, resolve/open `OWNER_USER_ID`'s DM channel through the Pacing Middleware on first send and cache the DM channel locally for subsequent sends (invalidating on disconnect, DM delivery failure, or graceful shutdown), and send every outbound DM message sequentially through the Pacing Middleware.
- **FR-022**: System MUST halt immediately on the first failed chunk during multi-chunk Owner DM delivery (after Pacing Middleware retry handling), invalidate the cached DM channel reference, propagate a sanitized error reporting the completed chunk count (never exposing `USER_TOKEN`), and never fall back to posting owner summaries, questions, approval plans, alerts, or error notices in any server channel (Constitutional Principle III & Permanent Out-of-Scope #8).

#### Owner DM Listener & Routing

- **FR-023**: System MUST attach an Owner DM Listener on the User Account runtime that processes incoming direct messages strictly when all of the following hold: the channel is a direct message (not a server channel or group DM), the author identifier strictly equals `OWNER_USER_ID`, the author identifier does not equal the User Account's own user identifier, and the trimmed plain-text message content is non-empty.
- **FR-024**: System MUST silently ignore all incoming DMs from non-owner users, the User Account itself, non-DM channels, and empty/whitespace-only or attachment-only DMs without sending any reply or performing image/attachment analysis (Constitutional Principle I & Permanent Out-of-Scope #12).
- **FR-025**: System MUST route every valid Owner DM message first to the shared owner interaction bridge tagged with origin `user_dm` (passing the verbatim message text to preserve owner reply formatting): if an `ask_owner` or `need-approval` wait is pending, the interaction bridge handles the reply (or cancellation keyword `"الغ"` / `"cancel"`) and the listener MUST NOT invoke the new-task enqueue callback or standalone cancel callback.
- **FR-026**: System MUST, when no interaction wait is pending on the owner interaction bridge, check whether the trimmed owner DM text exactly matches `"الغ"` or case-insensitive `"cancel"`: if matched, invoke the optional active-task cancellation callback; otherwise invoke the optional new-task enqueue callback with the trimmed non-empty owner message text (preserving natural multi-word instructions that happen to contain those words). Unexpected errors thrown by either callback MUST be caught and reported via sanitized diagnostics without crashing the User Account runtime or exposing `USER_TOKEN`.

#### Constitutional Out-of-Scope Enforcement

- **FR-027**: Phase 2 components MUST strictly exclude all 13 constitutional Permanent Out-of-Scope capabilities—specifically ensuring: no incremental summary cursors/watermarks (#1), no scheduled prompts/cron jobs (#2), no pre-close ticket transcript export/backup utilities (#3), no multi-speed pacing profiles or pacing bypasses (#4), no multi-server execution (#5), no User Account embeds or components/buttons (#6, #7), no server-channel AI feedback/error fallback (#8), no command macros/aliases (#9), no reply-to-act watcher alert hooks (#10), no automated account health/disconnect/token-expiry DM alerts (#11), no image/attachment vision processing on incoming DMs (#12), and no compiled watcher pre-filter rule engine (#13).

### Key Entities *(include if feature involves data)*

- **User Account Readiness State**: Lifecycle status of the User Account runtime (`disconnected`, `connecting`, `ready`, `shutting_down`) along with the authenticated User Account identifier (when ready) and zero exposed credentials.
- **Guarded Server Scope**: The single immutable target server identifier (`TARGET_GUILD_ID`) enforced on every server-scoped User Account operation before any remote call.
- **Pacing Policy & Cache Entry**: Fixed pacing parameters (minimum delay 1,000 ms, maximum delay 2,000 ms, bounded HTTP `429` retry limit) paired with TTL-bound cached metadata records (key, cached payload, expiration timestamp) scoped solely to `TARGET_GUILD_ID`.
- **Sanitized Plain-Text Outbound Payload**: A validated outbound User Account message containing plain-text content (up to 2,000 characters), optional validated `.txt`/`.md` report attachments (safe filename, non-empty content, up to 8 MiB each), and/or an optional plain-text reply target message snowflake, structurally guaranteed to have zero `embeds`, `components`, stickers, or polls.
- **Formatted Message Output**: The result of formatting outbound text, represented either as an ordered list of inline plain-text chunks (each `<= 2,000` characters) or as an attachment-fallback bundle (concise cover text `<= 2,000` characters plus plain-text `.md`/`.txt` filename and content).
- **Owner DM Routing Decision**: The classified handling outcome of an inbound DM event (`ignored_non_dm`, `ignored_self`, `ignored_unauthorized`, `ignored_empty`, `routed_to_interaction`, `triggered_cancel`, or `enqueued_task`).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of server operations targeting any guild identifier other than `TARGET_GUILD_ID` (or a missing/malformed guild identifier) are rejected by the Single-Guild Guard with 0 remote Discord requests issued.
- **SC-002**: 100% of outbound User Account message payloads containing embeds or interactive components/buttons (in any server channel or DM) are blocked by the Plain-Text-Only Outbound Guard with 0 non-plain-text payloads reaching Discord.
- **SC-003**: Across any burst of sequential or concurrent User Account remote calls, 100% of inter-call intervals fall strictly within 1,000 ms–2,000 ms, 100% of simulated HTTP `429` responses wait at least the specified `Retry-After` duration before retrying, and 100% of repeated metadata requests within the TTL hit cache with 0 redundant remote calls.
- **SC-004**: 100% of formatted inline message chunks are at most 2,000 characters with zero dropped characters or broken emoji/multi-byte characters, 100% of oversized reports exceeding the inline chunk cap convert cleanly to a cover note plus `.md`/`.txt` attachment, and 100% of generated channel/message links match `https://discord.com/channels/<guildId>/<channelId>[/<messageId>]`.
- **SC-005**: 100% of Owner DM Sender deliveries address exclusively `OWNER_USER_ID`, pass through both the Plain-Text Guard and Pacing Middleware, and never fall back to any server channel on failure.
- **SC-006**: 100% of DMs from non-owner users, the User Account itself, server channels, or attachment-only empty messages are silently ignored by the Owner DM Listener, while 100% of valid owner DM messages resolve pending interactions first (with `user_dm` origin) and otherwise route exact `"الغ"`/`"cancel"` to cancellation and all other text to the enqueue callback.
- **SC-007**: 0 occurrences of `USER_TOKEN` appear in any error message, readiness status, or diagnostic output, 0 automated health/disconnect DM alerts are emitted on disconnect or startup failure, and 0 of the 13 constitutional Permanent Out-of-Scope capabilities exist in Phase 2.

## Assumptions

- **Phase 2 boundary**: Phase 2 delivers the User Account runtime wrapper, Single-Guild Guard, Pacing Middleware with TTL cache, Plain-Text-Only Outbound Guard, Message Formatter, Owner DM Sender, and Owner DM Listener. Concrete atomic `server_*` actions, the local MCP server, GitHub Copilot CLI runner, official Bot User-Install client, and passive `/watch` listener are delivered in Phases 3–4 and will consume Phase 2's guards, pacing middleware, and DM bridge.
- **Reuse of Phase 1 interfaces**: Phase 2 integrates directly with Phase 1's validated configuration (`OWNER_USER_ID`, `TARGET_GUILD_ID`, `USER_TOKEN`), snowflake validation rules, and owner interaction bridge (`user_dm` origin and `"الغ"`/`"cancel"` keyword semantics).
- **Default pacing, retry, and cache parameters**: While the inter-call delay window is constitutionally fixed at 1,000 ms–2,000 ms with no override/bypass, reasonable internal operational defaults are assumed for HTTP `429` maximum retry attempts (default 3 retries) and guild/channel metadata cache TTL (default 60,000 ms / 60 seconds).
- **Default inline-vs-attachment report threshold**: Reports that split into up to 4 inline chunks (each `<= 2,000` characters) are sent inline as paced plain-text messages; reports requiring more than 4 chunks automatically use attachment fallback with a concise Arabic plain-text cover note (defaulting to `.md` filename extension unless `.txt` is requested).
- **Language responsibility**: The Owner DM Sender delivers plain-text content supplied by callers (which in Glia's prompts and runtime messages is Arabic per Constitutional Principle IV) and uses an Arabic default cover note when switching an oversized Owner DM report to attachment fallback.
- **Single-process operation**: The User Account runtime, pacing chain, and local TTL cache operate within Glia's single local process and do not require distributed cross-process coordination.
