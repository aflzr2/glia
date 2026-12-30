# PLAN.md — Glia

## 1. Summary

**Glia** is a personal, stealth-first Discord autonomous assistant built on a split dual-identity architecture:

1. **Command Interface (Official Discord Bot — User-Install App Only):** Installed solely on the owner's account (never added to target servers). It receives all slash commands (`/agent`, `/watch`, `/status`, `/cancel`, `/memory`) from anywhere in Discord, responds strictly with **Ephemeral** acknowledgments visible only to the owner, and also listens to the owner's direct messages to the Bot.
2. **Execution & Owner-DM Layer (Discord User Account Worker):** Operates exclusively inside a single locked server (`TARGET_GUILD_ID=1424000843795136645`) with full general-purpose read/write primitives (reading/searching messages, sending/replying/editing/deleting plain-text messages, reacting, clicking existing bot buttons, invoking other bots' slash commands, and managing channels/threads). Every outbound DM to the owner (`OWNER_USER_ID=610106151060635649`) — including summaries, `ask_owner` questions, `need-approval` plans, `/watch` alerts, and error notices — is sent by the **User Account as plain text only** (strictly zero embeds and zero buttons/components).
3. **Reasoning & Memory Layer (GitHub Copilot CLI + Local MCP Server + SQLite):** Each task runs headlessly through **GitHub Copilot CLI** connected to a local Node.js **MCP Server** exposing atomic Discord tools, persistent SQLite memory tools (server/category IDs and learned playbooks), and token-efficient on-demand recent-task context tools.

---

## 2. Technical Context

| Dimension | Decision |
| --- | --- |
| **Project Name** | `Glia` |
| **Language & Runtime** | Node.js 20+ (LTS) with TypeScript (strict mode, ESM) |
| **Persistence** | SQLite via `better-sqlite3` (WAL mode, local volume-mounted file) |
| **Bot Client (User-Install App)** | `discord.js` v14 (`ApplicationIntegrationType.UserInstall`, Ephemeral-only slash replies) |
| **User Account Worker** | `discord.js-selfbot-v13` (plain-text-only outbound, locked to single guild) |
| **AI Runtime Engine** | Headless **GitHub Copilot CLI** (`copilot`) connected to a local MCP Server (`@modelcontextprotocol/sdk`) |
| **Owner Primary Account ID** | `610106151060635649` (`OWNER_USER_ID` in `.env`) |
| **Locked Target Server ID** | `1424000843795136645` (`TARGET_GUILD_ID` in `.env`) |
| **Pacing & Rate-Limit Target** | Fixed randomized human-like delay of **1,000 ms – 2,000 ms** between every User Account Discord API call, automatic HTTP `429` Retry-After backoff, and TTL caching for guild/channel metadata |
| **Concurrency Model** | Single-worker FIFO sequential task queue (prevents concurrent API bursts on the User Account) |
| **Testing & Quality** | `vitest`, `eslint`, `tsc --noEmit` |
| **Deployment** | Linux VPS via Docker / Docker Compose (persisting SQLite DB and Copilot CLI auth volume) |

---

## 3. Constitution Check

Every module, prompt, and test MUST satisfy these non-negotiable engineering principles:

1. **Strict Owner Lock:** Only `OWNER_USER_ID` (`610106151060635649`) may invoke slash commands, send DM commands, or resolve pending `ask_owner` / approval prompts. All other users are silently ignored (or rejected ephemerally on slash commands).
2. **Strict Single-Guild Lock:** Every User Account read, search, write, or watcher operation is hard-guarded at the tool and gateway layers to `TARGET_GUILD_ID` (`1424000843795136645`). Any call targeting a different guild ID MUST throw a guard error before hitting Discord.
3. **Strict Stealth & DM-Only Feedback:**
   - Bot slash command replies MUST ALWAYS be `Ephemeral`.
   - AI summaries, status updates, clarifying questions, approval requests, watcher alerts, and error messages MUST NEVER be sent to any server channel; they go strictly to `OWNER_USER_ID`'s DM via the User Account.
   - Inside the server, the User Account only acts when explicitly instructed by the owner's prompt and never emits AI meta-commentary or self-references.
4. **Mandatory Dual-Language Rule (Injected on Every Run):**
   - **Inside the server (talking to people/channels):** ALWAYS natural, casual **English** (even when the owner's command is written in Arabic — e.g., *"قولهم يوما سعيدا"* -> `"Have a great day!"`).
   - **In Owner's DM (talking to `OWNER_USER_ID`):** ALWAYS **Arabic**.
   - This rule MUST be injected verbatim into the system prompt wrapper on every GitHub Copilot CLI invocation and reinforced in all `server_*` MCP tool descriptions.
5. **Plain-Text-Only User Account Safety:** The User Account MUST NEVER send Discord embeds (`embeds`) or message components/buttons (`components`) in any channel or DM. Enforce this structurally in the User Account send wrapper by rejecting or stripping any non-plain-text payload. (Interactive buttons are allowed ONLY on the official Bot's Ephemeral `/watch` list management UI.)
6. **Fixed Natural Pacing:** Every User Account Discord API call MUST pass through the centralized Pacing Middleware (`1000ms–2000ms` random jitter + `429` backoff + channel/guild TTL cache). No bypass flags or multi-speed switchers.
7. **Token-Efficient Context:** Never dump raw historical transcripts or unrelated prior tasks into the Copilot CLI prompt. Inject only a compact pointer to the most recent task ID and expose `get_recent_task_context` / `search_task_history` as on-demand MCP tools.
8. **Zero Hardcoded Workflows:** Do not hardcode ticket-specific logic. Expose atomic, general-purpose Discord primitives via MCP and let Copilot CLI compose steps dynamically from the owner's prompt and learned SQLite memories.
9. **Secret Hygiene:** `BOT_TOKEN`, `USER_TOKEN`, `OWNER_USER_ID`, and `TARGET_GUILD_ID` are loaded exclusively from `.env` and never logged or committed.

---

## 4. Agent Execution and Model Routing Strategy

This project is built using a 3-tier multi-agent GitHub Spec Kit workflow:

| Tier | Model | Responsibilities |
| --- | --- | --- |
| **Orchestrator & Complex Implementer** | `neon medium` | Drives the full phased roadmap autonomously from `Phase 0` to `v1.0.0`; delegates Spec Kit planning to Planner; directly implements complex architectural core (MCP server, Copilot CLI process bridge, pacing/rate-limit middleware, single-guild & plain-text guards, `ask_owner` pause/resume bus, DM routing, and integration tests); runs exit gates, merges `--no-ff`, and tags releases. |
| **Spec Kit Planner Subagent** | `neon high` | Executes Spec Kit skills strictly sequentially, one step at a time (`constitution` once on `main`, then per feature branch: `specify` -> self-resolved `clarify` -> `plan` -> `tasks` tagged with `[ORCHESTRATOR]` or `[WORKER]` -> `analyze`), commits spec artifacts, and hands back to Orchestrator. |
| **Parallel Worker Subagents** | `github copilot` | Spawned in parallel by Orchestrator during `implement` for well-scoped, standard tasks: TypeScript interfaces/DTOs, SQLite migrations & repository CRUD, config schema validation, slash command builders, message-splitting utilities, unit tests, and Docker/README boilerplate. |

---

## 5. Git and Spec Kit Phased Workflow

All development follows strict sequential phases on `main` and numbered feature branches. No phase may merge until its automated exit gates (`npm run lint`, `npm run typecheck`, `npm test`, `npm run build`) pass cleanly.

### Phase 0 — Repository Bootstrap & Constitution (`main`, tag `v0.1.0`)
- Initialize Node.js + TypeScript (ESM, strict), ESLint, Vitest, `.env.example`, `.gitignore`, and Docker scaffold.
- Planner (`neon high`) runs `constitution` once on `main` encoding all Section 3 non-negotiables.
- Commit baseline on `main` and tag `v0.1.0`.

### Phase 1 — SQLite Memory, Task Store & Sequential Queue (`001-sqlite-memory-and-queue`, tag `v0.2.0`)
- SQLite schema & migrations (`memories`, `tasks`, `watchers`) with `better-sqlite3` (WAL mode).
- Memory repository (save, search, list, delete for entity IDs like ticket categories and learned playbooks).
- Token-efficient recent-task pointer store & on-demand task history lookup.
- Single-worker FIFO `TaskQueue` with cancellation support and an `InteractionBus` (`ask_owner` / `need-approval` pause/resume with configurable timeout, default 20 minutes).
- Exit gates pass -> merge `--no-ff` into `main` -> tag `v0.2.0`.

### Phase 2 — User Account Runtime, Guards & Pacing (`002-user-account-and-pacing`, tag `v0.3.0`)
- `discord.js-selfbot-v13` client wrapper with clean startup/shutdown.
- Centralized **Single-Guild Guard** enforcing `TARGET_GUILD_ID=1424000843795136645` on all server methods.
- Centralized **Pacing Middleware** (`1000ms–2000ms` random jitter + `429` Retry-After backoff + TTL cache for guild/channel lists).
- **Plain-Text-Only Outbound Wrapper** structurally forbidding embeds and components on all User Account messages.
- **Owner DM Sender** (User Account -> `610106151060635649`) with 2000-char auto-splitting (or `.txt`/`.md` attachment for oversized reports) and clickable `https://discord.com/channels/...` links.
- **Owner DM Listener** on User Account capturing plain-text owner replies (to resolve pending `ask_owner`/approval waits, cancel via `الغ`/`cancel`, or enqueue a new task).
- Exit gates pass -> merge `--no-ff` into `main` -> tag `v0.3.0`.

### Phase 3 — Local MCP Server & GitHub Copilot CLI Bridge (`003-mcp-server-and-copilot-bridge`, tag `v0.4.0`)
- Local MCP Server (`@modelcontextprotocol/sdk`) exposing:
  - **Atomic Server Tools (`server_*`):** `server_list_channels`, `server_read_messages` (with message links, timestamps, embeds summary, and button/component metadata), `server_search_messages`, `server_get_channel_info`, `server_get_member_info`, `server_send_message`, `server_reply_message`, `server_edit_message`, `server_delete_messages`, `server_add_reaction`, `server_click_button`, `server_select_menu`, `server_send_slash_command`, `server_manage_channel`, `server_manage_roles`.
  - **Owner DM Bridge Tools:** `dm_owner` (Arabic plain text via User Account DM), `ask_owner` (pauses task, sends Arabic plain-text question/approval plan via User Account DM, awaits owner text reply from either User Account DM or Bot DM, resumes task).
  - **Memory Tools:** `memory_save`, `memory_search`, `memory_list`, `memory_delete`.
  - **On-Demand Context Tools:** `get_recent_task_context`, `search_task_history`.
- **Copilot CLI Runner:** Spawns headless `copilot` connected to the local MCP server with the mandatory system prompt wrapper injecting:
  - Dual-Language Rule (English in server, Arabic in DM)
  - Stealth / DM-Only Feedback Rule
  - Owner identity (`<@610106151060635649>`) & Target Guild (`1424000843795136645`)
  - `need-approval` enforcement (when `true`, agent MUST send the planned actions & channel links via `ask_owner` and wait for owner text confirmation/edits before calling any mutating `server_*` tool)
  - Compact pointer to the latest task ID (without dumping old history) and current `channel_id` when invoked inside the target guild.
- Exit gates pass -> merge `--no-ff` into `main` -> tag `v0.4.0`.

### Phase 4 — Official Bot (User-Install App) & `/watch` Engine (`004-bot-user-app-and-watchers`, tag `v0.5.0`)
- `discord.js` v14 User-Install App Bot (`ApplicationIntegrationType.UserInstall`) registering slash commands globally for the owner:
  - `/agent prompt:<required string> need-approval:<optional boolean, default false>` — captures `guild_id`/`channel_id` when invoked inside `1424000843795136645` for "here" resolution; replies Ephemerally; enqueues task.
  - `/watch rule:<optional string>` — with `rule`, saves a new watcher in SQLite; without `rule`, displays an Ephemeral list of watchers with Bot interactive buttons (`Pause/Resume`, `Delete`).
  - `/status` — Ephemeral view of active task, queue size, and User Account connection state.
  - `/cancel` — Ephemeral confirmation cancelling the active/waiting task.
  - `/memory list` & `/memory forget id:<required>` — Ephemeral memory inspection and deletion.
- Bot DM Listener accepting plain-text messages from `OWNER_USER_ID` (`610106151060635649`) to resolve pending `ask_owner`/approval waits, cancel via `الغ`/`cancel`, or enqueue a new task.
- Passive `/watch` Listener on User Account (`messageCreate`, `channelCreate` restricted to `TARGET_GUILD_ID`) evaluating active watchers and sending plain-text Arabic alerts with clickable Discord links to Owner DM via User Account.
- Exit gates pass -> merge `--no-ff` into `main` -> tag `v0.5.0`.

### Phase 5 — End-to-End Integration, Hardening & Release (`005-integration-hardening-and-release`, tag `v1.0.0`)
- Comprehensive integration test suite (mocked Discord clients & Copilot CLI stub) verifying:
  - Strict single-guild isolation (`1424000843795136645`)
  - Zero embeds/buttons sent from User Account
  - Ephemeral-only Bot slash responses
  - Dual-language prompt injection & enforcement
  - `need-approval: true` pause -> owner plain-text reply (via Bot DM or User Account DM) -> resume/edit/cancel
  - `ask_owner` teaching flow -> SQLite memory persistence -> reuse in subsequent run
  - `/watch` add, list, pause/resume, delete, and alert delivery via User Account DM
- Finalize `Dockerfile`, `docker-compose.yml`, and concise `README.md` setup guide.
- Exit gates pass -> merge `--no-ff` into `main` -> tag `v1.0.0`.

---

## 6. Core Technical Design

### System Architecture Diagram

```text
+-----------------------------------------------------------------------+
|                       OWNER (610106151060635649)                      |
|  1) Slash Commands (/agent, /watch, /status, /cancel, /memory)        |
|  2) Plain-Text DM to Bot OR Plain-Text Reply in User Account DM       |
+-------------------+--------------------------------+------------------+
                    |                                ^
                    v                                | Plain-Text Arabic DMs
+------------------------------------+               | (Summaries, Questions,
|  BOT CLIENT (discord.js v14)       |               |  Approvals, Watch Alerts)
|  - User-Install App Only           |               |
|  - Ephemeral Slash Replies Only    |               |
|  - Bot DM Input Listener           |               |
|  - /watch List Buttons (Ephemeral) |               |
+-------------------+----------------+               |
                    | Enqueue / Resolve              |
                    v                                |
+-----------------------------------------------------------------------+
|                    GLIA CORE RUNTIME (Node.js + TS)                   |
|  +------------------+   +--------------------+   +-----------------+  |
|  | FIFO TaskQueue   |   | InteractionBus     |   | SQLite (WAL)    |  |
|  | (1 active task)  |   | (ask_owner /       |   | - memories      |  |
|  |                  |   |  approval bridge)  |   | - tasks         |  |
|  +--------+---------+   +---------+----------+   | - watchers      |  |
|           |                       ^              +--------+--------+  |
|           v                       |                       ^           |
|  +---------------------------------------------------------------+    |
|  |  COPILOT CLI RUNNER (headless `copilot` + System Prompt)      |    |
|  |  Injects: Dual-Language Rule | Stealth | Owner ID | Guild ID  |    |
|  +-------------------------------+-------------------------------+    |
|                                  | MCP (stdio / local transport)      |
|                                  v                                    |
|  +---------------------------------------------------------------+    |
|  |  LOCAL MCP SERVER (@modelcontextprotocol/sdk)                 |    |
|  |  - server_* atomic tools  - dm_owner / ask_owner              |    |
|  |  - memory_* tools         - get_recent_task_context           |    |
|  +-------------------------------+-------------------------------+    |
+----------------------------------|------------------------------------+
                                   v
+-----------------------------------------------------------------------+
|        USER ACCOUNT WORKER (discord.js-selfbot-v13)                   |
|  - Single-Guild Guard (1424000843795136645 ONLY)                      |
|  - Pacing Middleware (1000-2000ms jitter + 429 backoff + TTL cache)   |
|  - Plain-Text-Only Outbound Guard (NO embeds, NO buttons)             |
|  - Server Actions: Natural English ONLY                               |
|  - Owner DM Outbound: Arabic Plain Text ONLY (auto-split >2000 chars) |
|  - Owner DM Inbound Listener & /watch Passive Event Listener          |
+-----------------------------------------------------------------------+
```

### SQLite Schema Overview

```sql
-- Persistent facts, server/category IDs, and learned playbooks
CREATE TABLE memories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL, -- 'entity_id' | 'playbook' | 'preference' | 'fact'
  content TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Task execution log & compact token-efficient follow-up index
CREATE TABLE tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  prompt TEXT NOT NULL,
  need_approval INTEGER NOT NULL DEFAULT 0,
  source_channel_id TEXT, -- captured when /agent is invoked inside TARGET_GUILD_ID
  status TEXT NOT NULL,   -- 'queued' | 'running' | 'waiting_owner' | 'completed' | 'cancelled' | 'failed'
  summary TEXT,
  entity_refs_json TEXT,  -- compact JSON list of referenced channel/message IDs & labels
  created_at TEXT NOT NULL,
  completed_at TEXT
);

-- Passive /watch rules evaluated on TARGET_GUILD_ID
CREATE TABLE watchers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  rule_text TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
```

### Key Interaction Flows

1. **Standard `/agent` Flow (`need-approval: false`):**
   - Owner runs `/agent prompt:"شوف التذاكر وقفل اللي لها اسبوع بدون رد وقولهم يوما سعيدا"` (or sends it as a plain DM).
   - Bot replies Ephemerally (`"تم استلام المهمة #12، التفاصيل بتوصلك في الخاص."`) and enqueues the task.
   - Copilot CLI loads relevant SQLite memories (e.g., ticket category ID). If unknown, it calls `ask_owner` -> User Account sends an Arabic plain-text DM to `610106151060635649` -> Owner replies in Bot DM or User Account DM -> Copilot saves the category ID via `memory_save` and resumes.
   - Copilot reads ticket channels one by one (paced 1–2s), sends `"Have a great day!"` (English!) and performs close actions on qualifying tickets, then calls `dm_owner` with a complete Arabic plain-text summary + clickable Discord links.
2. **Approval-Gated Flow (`need-approval: true`):**
   - Copilot performs read-only discovery first, builds the exact list of intended write actions and clickable channel links, and calls `ask_owner` (plain-text Arabic DM via User Account).
   - Owner replies as plain text in Bot DM or User Account DM (e.g., `"اعتمد"`, `"الغ"`, or `"قفل أول ثنتين بس"`).
   - Copilot executes the approved/modified subset or aborts cleanly, then reports the outcome in Arabic via User Account DM.
3. **Context-Aware "Here" Flow:**
   - When `/agent` is invoked inside a channel of `TARGET_GUILD_ID` (`1424000843795136645`), the Bot captures `channel_id` and attaches it to the task context so prompts like *"اقرأ آخر 10 رسائل هنا واحذفها"* resolve immediately. If invoked in any other guild, `channel_id` is omitted and the Single-Guild Guard prevents touching that guild.

### Explicit Out-of-Scope (Permanently Excluded from v1)

The following features were explicitly rejected during discovery and MUST NOT be implemented, scaffolded, or re-introduced:

1. Incremental "new messages only since last summary" watermark/cursor tracking.
2. Scheduled prompts / recurring cron jobs.
3. Channel transcript export / backup files before closing tickets.
4. Multi-speed pacing profiles (`safe`/`fast` switchers — pacing is strictly fixed at 1–2 seconds).
5. Multi-server / cross-guild execution (strictly locked to Guild `1424000843795136645`).
6. Sending Discord embeds or buttons/components from the User Account (strictly plain text only).
7. Interactive approval buttons (`✅` / `❌`) on approval messages (approvals are strictly plain-text DM replies).
8. Public AI feedback, summaries, status updates, or error messages outside Owner DM or Ephemeral Bot replies.
9. Saved command macros / prompt aliases.
10. Reply-to-act directly on `/watch` alert messages.
11. Automated account health / disconnect / token-expiry DM alerts.
12. Attachment / image vision analysis (text-only message processing).
13. Complex AI-compiled zero-token pre-filter rule engine for `/watch`.

---

## 7. Project Structure

```text
glia/
├── .env.example
├── .gitignore
├── Dockerfile
├── docker-compose.yml
├── eslint.config.js
├── package.json
├── tsconfig.json
├── vitest.config.ts
├── PLAN.md
├── README.md
├── src/
│   ├── index.ts                      # Application bootstrap & graceful shutdown
│   ├── config/
│   │   └── env.ts                    # Strict env validation (BOT_TOKEN, USER_TOKEN, OWNER_USER_ID, TARGET_GUILD_ID)
│   ├── db/
│   │   ├── sqlite.ts                 # better-sqlite3 connection (WAL mode) & migrations
│   │   ├── memoryRepository.ts       # Persistent memories CRUD & search
│   │   ├── taskRepository.ts         # Task log & token-efficient recent-task pointer
│   │   └── watcherRepository.ts      # /watch rules CRUD & pause/resume
│   ├── core/
│   │   ├── taskQueue.ts              # Single-worker FIFO queue + cancellation
│   │   ├── interactionBus.ts         # ask_owner / need-approval pause & resume bridge
│   │   ├── messageFormatter.ts       # 2000-char auto-splitter, attachment fallback, Discord link builder
│   │   └── systemPrompt.ts           # Mandatory Dual-Language, Stealth, Guild/Owner prompt wrapper
│   ├── account/
│   │   ├── selfbotClient.ts          # discord.js-selfbot-v13 lifecycle & DM listener
│   │   ├── pacingMiddleware.ts       # Fixed 1-2s jitter, 429 Retry-After backoff, TTL cache
│   │   ├── guildGuard.ts             # Hard lock to TARGET_GUILD_ID (1424000843795136645)
│   │   ├── plainTextGuard.ts         # Structural guard forbidding embeds/buttons on User Account
│   │   ├── serverActions.ts          # Atomic read/write/button/slash/channel/role primitives
│   │   ├── ownerDmSender.ts          # Plain-text Arabic DM delivery from User Account to Owner
│   │   └── watcherListener.ts        # Passive guild event listener for active /watch rules
│   ├── mcp/
│   │   ├── mcpServer.ts              # Local MCP Server (@modelcontextprotocol/sdk)
│   │   └── tools/
│   │       ├── serverTools.ts        # server_* MCP tool registrations
│   │       ├── ownerTools.ts         # dm_owner & ask_owner MCP tools
│   │       ├── memoryTools.ts        # memory_* MCP tools
│   │       └── contextTools.ts       # get_recent_task_context & search_task_history
│   ├── agent/
│   │   └── copilotRunner.ts          # Headless GitHub Copilot CLI spawner & MCP wiring
│   └── bot/
│       ├── botClient.ts              # discord.js v14 User-Install App & Bot DM listener
│       ├── registerCommands.ts       # Global UserInstall slash command registration
│       └── commands/
│           ├── agentCommand.ts       # /agent prompt need-approval (context-aware, Ephemeral)
│           ├── watchCommand.ts       # /watch rule + Ephemeral list with Pause/Delete buttons
│           ├── statusCommand.ts      # /status (Ephemeral)
│           ├── cancelCommand.ts      # /cancel (Ephemeral)
│           └── memoryCommand.ts      # /memory list | forget (Ephemeral)
└── tests/
    ├── unit/
    │   ├── db.test.ts
    │   ├── taskQueue.test.ts
    │   ├── interactionBus.test.ts
    │   ├── pacingMiddleware.test.ts
    │   ├── guildGuard.test.ts
    │   ├── plainTextGuard.test.ts
    │   └── messageFormatter.test.ts
    └── integration/
        ├── mcpServer.test.ts
        ├── agentFlow.test.ts
        └── watchFlow.test.ts
```

---

## 8. Complexity Tracking

| Non-Trivial Choice | Justification |
| --- | --- |
| **Local MCP Server + Headless GitHub Copilot CLI** | Gives Copilot CLI native, schema-validated tool calling over Discord primitives and SQLite memory without fragile stdout regex parsing or hardcoded ticket workflows. |
| **Dual-Identity Split (User-Install Bot + User Account)** | Keeps the Bot completely outside the target server while allowing full server inspection/actions via the User Account and unified plain-text DM reporting directly from the User Account to the owner. |
| **Dual DM Input Routing (Bot DM + User Account DM)** | Because the owner invokes commands via the Bot while receiving questions/approvals from the User Account, routing owner plain-text replies from *both* DM channels into the same `InteractionBus` prevents deadlocks and makes the UX seamless. |
| **On-Demand Recent-Task MCP Tools vs. Full Prompt History** | Avoids burning tokens on unrelated past runs while still enabling natural follow-ups like *"close the 2nd and 4th ticket"* immediately after a summary. |
| **Structural Guards (Guild Guard + Plain-Text Guard + Pacing)** | Enforces stealth and account safety in TypeScript code rather than relying solely on LLM prompt compliance. |
