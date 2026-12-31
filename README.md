# Glia

Glia is a personal, stealth-first Discord autonomous assistant built on a dual-identity architecture:

- **Official Discord Bot (User-Install App only):** receives `/agent`, `/watch`, `/status`, `/cancel`, and `/memory` commands from anywhere, replies strictly **Ephemerally**, and listens to plain-text owner DMs.
- **Discord User Account Worker:** operates strictly inside the locked target guild (`1424000843795136645`), sends all owner-facing notifications as **plain-text Arabic DMs** to `610106151060635649` (zero embeds, zero buttons), and runs passive `/watch` monitoring.
- **Reasoning & Memory Layer:** runs headless GitHub Copilot CLI against a local MCP server with atomic Discord tools, SQLite persistent memory/tasks/watchers, and a sequential FIFO task queue.

## Requirements

- Node.js 20+ and npm
- Discord Official Bot token + application client ID (configured as a **User-Install App**, never added to servers)
- Discord User Account token (member of the target guild)
- GitHub Copilot CLI (`copilot`) installed and authenticated in the environment running Glia

## Install & Configure

```bash
npm ci
cp .env.example .env
```

Edit `.env` and set the required values. `OWNER_USER_ID` and `TARGET_GUILD_ID` are locked to the project owner and single target server.

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `BOT_TOKEN` | Yes | — | Official Discord Bot token (User-Install App) |
| `BOT_CLIENT_ID` | Yes | — | Discord application ID used for global slash command registration |
| `USER_TOKEN` | Yes | — | Discord User Account token (locked to `TARGET_GUILD_ID`) |
| `OWNER_USER_ID` | Yes | — | Locked owner ID: `610106151060635649` |
| `TARGET_GUILD_ID` | Yes | — | Locked target guild ID: `1424000843795136645` |
| `SQLITE_DB_PATH` | No | `./data/glia.db` | SQLite database path |
| `INTERACTION_TIMEOUT_MS` | No | `1200000` | Timeout for `ask_owner` / `need-approval` waits (ms) |
| `COPILOT_CLI_PATH` | No | `copilot` | Headless GitHub Copilot CLI executable |
| `COPILOT_CLI_TIMEOUT_MS` | No | `300000` | Active Copilot CLI execution timeout (ms) |

For the Copilot CLI, install and sign in before starting Glia (for example `npm install -g @github/copilot`, then authenticate through the Copilot CLI/GitHub sign-in flow). Set `COPILOT_CLI_PATH` if the binary lives elsewhere.

## Run Locally

Development (TypeScript via `tsx`):

```bash
npm run dev
```

Production build:

```bash
npm run build
npm start
```

## Run with Docker Compose

```bash
cp .env.example .env   # if not already created
docker compose up -d --build
docker compose logs -f glia
docker compose down
```

Compose details:

- `.env` is injected at runtime via `env_file` (never baked into the image).
- SQLite data persists in the `glia_data` volume at `/app/data/glia.db`.
- Copilot CLI auth persists in the `copilot_auth` volume at `/root/.config/github-copilot`; if your Copilot CLI version stores credentials in a different directory, update the volume mount in `docker-compose.yml`.
- The runtime image includes the compiled app and a globally installed `copilot` CLI (`@github/copilot`).

## Discord Setup

1. In the Discord Developer Portal create the Official Bot application and enable **User-Install** integration (bot commands must be usable from the owner's account without adding the Bot to a server).
2. Put its token and application ID into `BOT_TOKEN` and `BOT_CLIENT_ID`.
3. Install the application on the owner's Discord account only. **Never add the Official Bot to any server.**
4. Ensure the User Account behind `USER_TOKEN` is a member of `TARGET_GUILD_ID` (`1424000843795136645`).
5. Starting Glia registers all five global slash commands (`/agent`, `/watch`, `/status`, `/cancel`, `/memory`).

## Usage

- `/agent prompt:<text> need-approval:<true|false>` — enqueue a task. In `TARGET_GUILD_ID` the invoking channel is captured for "here" references; elsewhere source context is omitted. Replies are Ephemeral Arabic.
- `/status` — Ephemeral snapshot of active task, queue depth, pending owner interaction, and User Account readiness.
- `/cancel` — Ephemeral cancellation of the active/waiting task (queued tasks remain).
- `/memory list` / `/memory forget id:<n>` — Ephemeral memory inspection and deletion.
- `/watch rule:<text>` — create a passive watcher; `/watch` without a rule shows the Ephemeral watcher list with interactive `Pause`/`Resume` and `Delete` buttons (owner-only).
- Plain-text Owner DMs (in **either** Bot DM or User Account DM):
  - While an `ask_owner` / `need-approval` wait is pending, reply with approval text or modified instructions (e.g. `اعتمد`, or the edited plan) to resume, or `الغ` / `cancel` to cancel.
  - When idle, `الغ` / `cancel` cancels the active/waiting task; any other text enqueues a new task with Arabic acknowledgment.
- Language and safety rules enforced automatically:
  - Inside the server: natural casual **English** only.
  - In Owner DM: **Arabic** only, delivered by the User Account as plain text (zero embeds/buttons).
  - Passive `/watch` alerts arrive via User Account DM with clickable `https://discord.com/channels/...` links; no server-channel AI feedback is ever posted.

## Verification

Run all automated checks:

```bash
npm run lint
npm run typecheck
npm test
npm run build
```

Integration suites exercise the real runtime with mocked Discord transports and a scripted Copilot CLI stub over the local MCP bridge:

```bash
npx vitest run tests/integration/
```

## Security & Hardening Notes

- `BOT_TOKEN` and `USER_TOKEN` are loaded only from `.env`, stripped from child Copilot processes, redacted from logs/errors/messages, and excluded from Docker build context via `.dockerignore`.
- Access is locked to `OWNER_USER_ID` (`610106151060635649`), and all User Account server/watcher operations are locked to `TARGET_GUILD_ID` (`1424000843795136645`).
- All User Account outbound messages pass through the plain-text-only guard; only the Official Bot's Ephemeral `/watch` list uses interactive buttons.
- User Account Discord API calls are paced with a fixed randomized 1,000–2,000 ms delay, HTTP 429 Retry-After backoff, and metadata TTL caching.
- Permanently out of scope for v1: watermark tracking, scheduled/cron prompts, transcript export, pacing speed profiles, multi-guild execution, User Account embeds/buttons, approval buttons, public AI feedback, command macros, reply-to-act on watch alerts, automated account health DMs, attachment/image vision analysis, and AI-compiled watch pre-filter engines.
