<!--
Sync Impact Report
==================
Version change: unpopulated template -> 1.0.0 (initial ratification)
Ratification Date: 2026-12-30
Last Amended Date: 2026-12-30

Modified Principles (Initial Adoption):
- Template Principle 1 -> I. Strict Owner Lock
- Template Principle 2 -> II. Strict Single-Guild Lock
- Template Principle 3 -> III. Strict Stealth & DM-Only Feedback
- Template Principle 4 -> IV. Mandatory Dual-Language Rule
- Template Principle 5 -> V. Plain-Text-Only User Account Safety
- Added: VI. Dual DM Reply Routing & Approval Gating
- Added: VII. Fixed Natural Pacing & Sequential Execution
- Added: VIII. Token-Efficient Follow-Up Context
- Added: IX. Full Atomic Tool Freedom (Zero Hardcoded Workflows)
- Added: X. Secret Hygiene

Added Sections:
- Technical Stack & Permanent Out-of-Scope (replacing Template Section 2; codifying stack and all 13 forbidden out-of-scope items)
- Development Workflow & Quality Gates (replacing Template Section 3; codifying automated exit gates and merge policy)
- Governance (populated amendment procedure, semantic versioning, and compliance review rules)

Removed Sections:
- None (all template placeholders resolved and example comments removed)

Follow-up TODOs / Deferred Placeholders:
- None. All required project constraints were sourced from PLAN.md and explicitly codified.
Note: Remove this HTML comment block before committing if desired per Spec Kit governance practice.
-->

# Glia Constitution

## Core Principles

### I. Strict Owner Lock

Only the configured owner (`OWNER_USER_ID=610106151060635649`) MUST be permitted to invoke slash
commands, send DM commands, or resolve pending `ask_owner` and `need-approval` prompts. All
interactions from any other Discord user MUST be silently ignored on DM listeners and rejected
ephemerally on slash commands. When the owner is referenced or mentioned inside the target server
at the owner's request, the system MUST format the mention as `<@610106151060635649>`.

**Rationale**: Glia operates a personal User Account with write privileges; unrestricted command
ingestion would expose the owner's account to unauthorized third-party control.

### II. Strict Single-Guild Lock

Every User Account read, search, write, role/channel management, and passive `/watch` operation
MUST be hard-guarded at both the MCP tool layer and the User Account gateway layer to the single
locked server (`TARGET_GUILD_ID=1424000843795136645`). Any operation targeting any other guild ID
MUST throw a guard error before issuing any Discord API request. When `/agent` is invoked inside
`TARGET_GUILD_ID`, the Bot MUST capture `channel_id` for context-aware "here" resolution; when
invoked outside `TARGET_GUILD_ID`, `channel_id` MUST be omitted so no foreign guild context leaks
into the agent run.

**Rationale**: Structural code-level guild isolation guarantees the User Account cannot
accidentally read from or act inside unintended servers even under prompt ambiguity or LLM error.

### III. Strict Stealth & DM-Only Feedback

Glia MUST enforce a strict dual-identity stealth boundary:
- The official Discord Bot MUST be installed exclusively as a User-Install App
  (`ApplicationIntegrationType.UserInstall`) on the owner's account and MUST NEVER be added to
  target servers.
- Every Bot slash command reply MUST be `Ephemeral` (visible solely to the owner).
- AI summaries, status updates, clarifying questions (`ask_owner`), approval plans
  (`need-approval`), `/watch` alerts, and error notices MUST NEVER be posted to any server channel;
  zero AI feedback may exist outside Owner DM and Ephemeral Bot acknowledgments.
- Every outbound notification to `OWNER_USER_ID`'s DM MUST be delivered by the **User Account**
  as **plain text only**, with automatic 2,000-character message splitting (or `.txt`/`.md`
  attachment fallback for oversized reports) and clickable `https://discord.com/channels/...` links.
- Inside the target server, the User Account MUST act only when explicitly instructed by the
  owner's prompt and MUST NEVER emit AI meta-commentary, system notices, or self-references.

**Rationale**: Stealth prevents exposing automated assistance in server channels and ensures all
operational feedback remains private between the owner and the assistant.

### IV. Mandatory Dual-Language Rule

Every prompt execution MUST strictly enforce the dual-language boundary:
- **Inside the target server (communicating with channels or members):** ALWAYS write in natural,
  casual **English**, even when the owner's command is written in Arabic (for example,
  *"قولهم يوما سعيدا"* MUST be sent as `"Have a great day!"`).
- **In Owner's DM (communicating with `OWNER_USER_ID`):** ALWAYS write in **Arabic** across all
  summaries, `ask_owner` questions, `need-approval` plans, `/watch` alerts, and error reports.
- This rule MUST be injected verbatim into the system prompt wrapper on every GitHub Copilot CLI
  invocation and MUST be reinforced in the descriptions of all `server_*` MCP tools.

**Rationale**: Consistent language separation preserves natural human appearance in English-speaking
server channels while delivering frictionless Arabic communication in the owner's private DMs.

### V. Plain-Text-Only User Account Safety

The User Account MUST NEVER send Discord embeds (`embeds`) or message components/buttons
(`components`) in any server channel or DM. This restriction MUST be enforced structurally inside
the centralized User Account send wrapper by rejecting or stripping any non-plain-text payload
before calling Discord—never relying solely on LLM prompt compliance. Interactive buttons are
permitted ONLY on the official Bot's Ephemeral `/watch` list management UI (strictly for
`Pause/Resume` and `Delete` actions). Approval prompts MUST remain plain-text DMs with zero
interactive buttons.

**Rationale**: Regular Discord user accounts cannot legitimately send bot-style embeds or
interactive components; structural plain-text enforcement eliminates a high-risk detection vector.

### VI. Dual DM Reply Routing & Approval Gating

Plain-text DM messages from `OWNER_USER_ID` received on **both** the Official Bot DM listener and
the User Account DM listener MUST route into the single shared `InteractionBus`:
- When an `ask_owner` or `need-approval` wait is active, a plain-text reply from either DM channel
  MUST resolve the pending wait (including inline modifications such as approving a subset of
  actions), or cancel the active/waiting task when the owner sends `"الغ"` or `"cancel"`.
- When no interaction wait is pending, a plain-text DM from the owner in either DM channel MAY
  enqueue a new task (or cancel an active task via `"الغ"` / `"cancel"`).
- When `/agent` is invoked with `need-approval: true`, Copilot CLI MUST execute read-only
  discovery first, present the exact planned write actions and clickable channel links via
  `ask_owner`, and wait for owner plain-text confirmation before calling any mutating `server_*`
  tool.

**Rationale**: Because the owner sends commands to the Bot while receiving alerts and questions
from the User Account, dual DM routing prevents reply deadlocks and guarantees predictable human
oversight for approval-gated tasks.

### VII. Fixed Natural Pacing & Sequential Execution

Every User Account Discord API call MUST pass through the centralized Pacing Middleware enforcing:
- A fixed randomized human-like delay of **1,000 ms – 2,000 ms** between calls.
- Automatic HTTP `429` `Retry-After` backoff handling.
- TTL caching for guild and channel metadata to minimize redundant API calls.
- Execution through a single-worker FIFO sequential `TaskQueue` (at most one active task at a time)
  to eliminate concurrent API bursts on the User Account.

Pacing MUST remain fixed at 1,000 ms – 2,000 ms; bypass flags and multi-speed pacing profiles
(`safe`/`fast` switchers) MUST NOT be introduced.

**Rationale**: Deterministic, human-paced sequential traffic protects the User Account from rate
limits and anomalous burst signatures.

### VIII. Token-Efficient Follow-Up Context

The system MUST NEVER dump raw historical transcripts or unrelated prior tasks into the GitHub
Copilot CLI prompt. Each invocation MUST inject only a compact pointer to the most recent task ID
(plus the captured `channel_id` when invoked inside `TARGET_GUILD_ID`) and MUST expose
`get_recent_task_context` and `search_task_history` as on-demand MCP tools so the agent retrieves
historical details only when required by a follow-up request.

**Rationale**: On-demand context retrieval keeps prompt token overhead minimal while preserving
seamless multi-turn follow-ups referencing recent task outputs.

### IX. Full Atomic Tool Freedom (Zero Hardcoded Workflows)

Glia MUST NOT hardcode ticket-specific or domain-specific workflows in application code. The local
MCP Server MUST expose atomic, general-purpose Discord primitives (`server_*`), Owner DM bridge
tools (`dm_owner`, `ask_owner`), persistent SQLite memory tools (`memory_*`), and on-demand
context tools (`get_recent_task_context`, `search_task_history`). GitHub Copilot CLI MUST compose
execution steps dynamically from the owner's natural-language prompt and learned SQLite memories
(entity IDs and playbooks).

**Rationale**: Atomic primitives combined with persistent SQLite memory generalize to arbitrary
server workflows without requiring code changes whenever server conventions evolve.

### X. Secret Hygiene

All sensitive configuration and identity locks—specifically `BOT_TOKEN`, `USER_TOKEN`,
`OWNER_USER_ID`, and `TARGET_GUILD_ID`—MUST be loaded exclusively from `.env` with strict startup
validation. Secrets MUST NEVER be logged, emitted in error messages, sent to Discord channels or
DMs, or committed to version control (`.env` MUST remain gitignored; only `.env.example` with
placeholder values may be committed).

**Rationale**: Leaking a Discord user token or bot token results in immediate full account
compromise.

## Technical Stack & Permanent Out-of-Scope

### Approved Technology Stack

All implementation phases MUST adhere to the locked technical stack:
- **Runtime & Language:** Node.js 20+ (LTS), TypeScript in strict mode with native ESM.
- **Persistence:** SQLite via `better-sqlite3` in WAL mode (`memories`, `tasks`, `watchers` tables),
  stored on a local volume-mounted file.
- **Official Bot Client:** `discord.js` v14 configured strictly as a User-Install App
  (`ApplicationIntegrationType.UserInstall`) with Ephemeral slash replies and Bot DM listener.
- **User Account Worker:** `discord.js-selfbot-v13` wrapped by the Single-Guild Guard, Pacing
  Middleware, and Plain-Text-Only Outbound Guard.
- **AI Runtime & Tool Bridge:** Headless GitHub Copilot CLI (`copilot`) connected to a local
  Node.js MCP Server built with `@modelcontextprotocol/sdk`.
- **Testing & Quality Tooling:** `vitest`, `eslint`, and `tsc --noEmit`.
- **Deployment Target:** Linux VPS via Docker and Docker Compose persisting the SQLite database
  and Copilot CLI authentication volume.

### Permanent Out-of-Scope (Explicitly Forbidden in v1)

The following 13 capabilities were explicitly rejected during discovery and MUST NOT be
implemented, scaffolded, or re-introduced in any specification, plan, task, or code change:
1. Incremental "new messages only since last summary" watermark/cursor tracking.
2. Scheduled prompts or recurring cron jobs.
3. Channel transcript export or backup files before closing tickets.
4. Multi-speed pacing profiles (`safe`/`fast` switchers — pacing is strictly fixed at
   1,000 ms – 2,000 ms).
5. Multi-server or cross-guild execution (strictly locked to Guild `1424000843795136645`).
6. Sending Discord embeds or buttons/components from the User Account (strictly plain text only).
7. Interactive approval buttons (`✅` / `❌`) on approval messages (approvals are strictly
   plain-text DM replies).
8. Public AI feedback, summaries, status updates, or error messages outside Owner DM or Ephemeral
   Bot replies.
9. Saved command macros or prompt aliases.
10. Reply-to-act directly on `/watch` alert messages.
11. Automated account health, disconnect, or token-expiry DM alerts.
12. Attachment or image vision analysis (text-only message processing only).
13. Complex AI-compiled zero-token pre-filter rule engine for `/watch`.

## Development Workflow & Quality Gates

- **Phased Spec Kit Execution:** Development proceeds sequentially through numbered feature
  branches (`001` through `005`) following `specify` -> `clarify` -> `plan` -> `tasks` ->
  `analyze` -> `implement`, merging back into `main` via `--no-ff` only after phase completion.
- **Mandatory Automated Exit Gates:** Every merge into `main` MUST pass all four automated exit
  gates with zero errors:
  1. `npm run lint`
  2. `npm run typecheck`
  3. `npm test`
  4. `npm run build`
- **Structural Guard Verification:** Safety-critical invariants (Single-Guild Guard, Plain-Text-Only
  User Account Guard, Owner Lock, Fixed Pacing Middleware, Dual DM Routing, Dual-Language prompt
  injection, and Ephemeral-only Bot replies) MUST be verified by automated unit and integration
  tests before release.

## Governance

- **Supremacy:** This Constitution supersedes all other design documents, plans, task lists, and
  implementation conventions in the repository. Any feature specification, architecture plan, or
  code change that conflicts with a Core Principle or re-introduces a Permanently Out-of-Scope item
  MUST be rejected.
- **Compliance Review:** Every Spec Kit `plan` and `analyze` pass, as well as every merge review
  into `main`, MUST include an explicit Constitution Check confirming adherence to Principles I–X,
  the 13 Permanent Out-of-Scope exclusions, and the four Automated Exit Gates. Any non-trivial
  architectural complexity MUST be explicitly justified in the plan's Complexity Tracking section.
- **Amendment Procedure:** Amending this Constitution requires: (1) an explicit written amendment
  proposal detailing the motivation and impact on existing modules/specs, (2) explicit owner
  approval, (3) updating the semantic version and `Last Amended` date, and (4) recording a Sync
  Impact Report summarizing modified principles and downstream sync requirements.
- **Versioning Policy:** Constitution versions follow Semantic Versioning (`MAJOR.MINOR.PATCH`):
  - **MAJOR:** Backward-incompatible removal, weakening, or redefinition of a Core Principle or
    Permanent Out-of-Scope rule.
  - **MINOR:** Addition of a new Core Principle, section, or materially expanded governance rule.
  - **PATCH:** Non-semantic clarifications, wording improvements, or typographical corrections.

**Version**: 1.0.0 | **Ratified**: 2026-12-30 | **Last Amended**: 2026-12-30
