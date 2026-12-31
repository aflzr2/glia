# Contract: Release Packaging, Documentation & Versioning

**Feature Branch**: `005-integration-hardening-and-release`  
**Date**: 2026-12-30

## 1. Version Metadata

- `package.json`: `"version": "1.0.0"`.
- `package-lock.json`: root `version` and `packages[""].version` set to `"1.0.0"`.
- `src/index.ts`: `export const GLIA_VERSION = '1.0.0';`; `getAppInfo()` returns `{ name: 'Glia', version: '1.0.0' }`.
- `src/mcp/mcpServer.ts`: `new McpServer({ name: GLIA_MCP_SERVER_NAME, version: '1.0.0' })`.
- `tests/unit/smoke.test.ts`: expects version `'1.0.0'`.
- No changes to SQLite schema, environment variables, or exported runtime interfaces.

## 2. `Dockerfile` Contract

Multi-stage build:
1. `base` (`node:22-bookworm-slim`, `WORKDIR /app`): install `python3`, `make`, `g++` for native `better-sqlite3` addon compilation.
2. `deps` (from `base`): copy `package.json` and `package-lock.json`, run `npm ci`.
3. `build` (from `deps`): copy `tsconfig.json` and `src/`, run `npm run build`.
4. `runtime` (`node:22-bookworm-slim`, `WORKDIR /app`):
   - `ENV NODE_ENV=production`
   - Install `ca-certificates` and global `@github/copilot` so the `copilot` CLI is available as `COPILOT_CLI_PATH=copilot`.
   - Copy `/app/node_modules` from `deps`, `/app/dist` from `build`, and `package.json`.
   - Create `/app/data` and `/root/.config/github-copilot`.
   - `CMD ["node", "dist/index.js"]`.
- Must not copy `.env`, tokens, or source tests/specs into the runtime image.

## 3. `.dockerignore` Contract

Must exclude at minimum:
- `.env`, `.env.*`, `.env.local`, `.env.*.local` (secrets)
- `.git`, `.gitignore`
- `node_modules`, `dist`, `coverage`, `*.tsbuildinfo`
- `data`, `*.db`, `*.db-wal`, `*.db-shm`
- `logs`, `*.log`
- `tests`, `specs`, `.specify`, `.github`, `.agents`, `.commandcrew`, `.commandcode`
- `README.md`, `PLAN.md`, `skills-lock.json` (docs not needed in image build)

## 4. `docker-compose.yml` Contract

```yaml
services:
  glia:
    build:
      context: .
      dockerfile: Dockerfile
    container_name: glia
    restart: unless-stopped
    init: true
    env_file:
      - .env
    environment:
      SQLITE_DB_PATH: /app/data/glia.db
    volumes:
      - glia_data:/app/data
      - copilot_auth:/root/.config/github-copilot
    logging:
      driver: json-file
      options:
        max-size: "10m"
        max-file: "3"

volumes:
  glia_data:
  copilot_auth:
```

Requirements:
- `.env` injected at runtime only; no baked secrets.
- SQLite persisted at `/app/data/glia.db` on named volume `glia_data`.
- Copilot CLI auth persisted at `/root/.config/github-copilot` on named volume `copilot_auth`.
- `restart: unless-stopped` and `init: true` for signal forwarding/graceful shutdown.

## 5. `README.md` Contract

Must contain:
1. Project overview: Glia dual-identity stealth assistant (Official User-Install Bot + User Account worker + MCP/Copilot CLI/SQLite).
2. Requirements: Node.js 20+, npm, network/Discord tokens, GitHub Copilot CLI authenticated locally/container.
3. Installation:
   - `npm ci` (or `npm install`)
   - `cp .env.example .env`
4. Configuration table listing all env vars:
   - Required: `BOT_TOKEN`, `BOT_CLIENT_ID`, `USER_TOKEN`, `OWNER_USER_ID`, `TARGET_GUILD_ID`
   - Optional: `SQLITE_DB_PATH`, `INTERACTION_TIMEOUT_MS`, `COPILOT_CLI_PATH`, `COPILOT_CLI_TIMEOUT_MS`
   - Locked values note: `OWNER_USER_ID=610106151060635649`, `TARGET_GUILD_ID=1424000843795136645`.
5. Local run:
   - `npm run dev`
   - `npm run build && npm start`
6. Docker Compose run:
   - `docker compose up -d --build`
   - `docker compose logs -f glia`
   - `docker compose down`
   - Auth persistence/populate note for `copilot_auth` volume.
7. Discord setup:
   - Official Bot configured as User-Install App only; install on owner's Discord account; never add to target server.
   - Global slash commands (`/agent`, `/watch`, `/status`, `/cancel`, `/memory`) registered on startup (`BOT_CLIENT_ID` required).
   - User Account must be member of `TARGET_GUILD_ID`.
8. Usage summary:
   - `/agent prompt:[..] need-approval:[true|false]` (Arabic/English prompt; English inside server, Arabic in owner DM).
   - Bot DM and User Account DM plain-text replies (`اعتمد`, modified instructions, `الغ`/`cancel`) resolve pending questions/approvals or enqueue/cancel tasks.
   - `/watch rule:[..]` and `/watch` interactive Ephemeral Pause/Resume/Delete buttons; passive alerts via User Account DM.
   - `/status`, `/cancel`, `/memory list`, `/memory forget id:[n]`.
9. Verification/exit gates:
   - `npm run lint`
   - `npm run typecheck`
   - `npm test`
   - `npm run build`
10. Security/hardening notes: secret hygiene (`BOT_TOKEN`, `USER_TOKEN` never logged/committed), plain-text-only User Account, Ephemeral-only Bot, single-guild lock, fixed 1–2s pacing, out-of-scope exclusions.
11. Note that Copilot CLI (`COPILOT_CLI_PATH`) must be installed and authenticated (`copilot` installed in Docker runtime; locally install/auth per GitHub Copilot CLI docs) and `copilot_auth` volume can persist auth in Compose.

## 6. Release Git Flow Contract

1. Commit Phase 5 Spec Kit artifacts before implementation: `docs(phase-5): add Spec Kit artifacts for integration-hardening-and-release`.
2. Implement tests, packaging, docs, version bump; run all four gates:
   - `npm run lint`
   - `npm run typecheck`
   - `npm test`
   - `npm run build`
3. Commit implementation with `feat(phase-5): ...`.
4. Checkout `main`, merge `--no-ff 005-integration-hardening-and-release -m "Merge branch '005-integration-hardening-and-release' into main (Phase 5)"`.
5. Re-run all four gates on `main`.
6. Create annotated tag `v1.0.0` on `main` with message `Release v1.0.0: End-to-End Integration, Hardening & Release` (or similar).
7. Produce final report listing merged branches, tags v0.1.0–v1.0.0, gate results, install/configuration/run commands, and required env vars.
