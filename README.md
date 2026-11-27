# Local Navigation Page

[![Version](https://img.shields.io/badge/Version-1.64.0-blue)]()
[![License](https://img.shields.io/badge/License-Apache--2.0-green)]()
[![Tests](https://img.shields.io/badge/Tests-326-brightgreen)]()
[![Dependencies](https://img.shields.io/badge/Dependencies-0-success)]()
[![Docker](https://img.shields.io/badge/Docker-Supported-2496ED?logo=docker)]()

**Your AI-powered home base for the local network.** Zero dependencies, zero build steps. Websites, AI models, MCP servers, and Skills — all in one navigation page.

[中文文档](README_CN.md) | [Documentation](docs/) | [API & MCP](docs/API.md)

---

## Why This Exists

The AI era changed what a homepage needs to be. You don't just have websites anymore — you have Ollama models running locally, MCP servers for your AI assistants, Skills directories, and a dozen web services on your LAN. This page puts them all in one place, with intelligence built in.

### What Makes It Different

| Feature | Homepage / Homarr / Dashy | Local Navigation Page |
|---------|:---:|:---:|
| **AI Model Dashboard** — discover Ollama / LM Studio / vLLM models, view specs, copy SDK configs | – | ✅ |
| **MCP & Skills Catalog** — browse MCP servers and Skills as tiles, click to view details | – | ✅ |
| **Smart Multi-Route** — LAN / WAN / tunnel addresses per link, auto-failover when primary is down | – | ✅ automatic |
| **Local Service Scanner** — `npm run scan` discovers everything on the machine | – | ✅ with Docker integration |
| **REST API + MCP Server** — manage links programmatically or via AI assistant | – | ✅ |
| **Multi-Device Sync** — server-based config sharing across browsers | – | ✅ |
| **Zero Dependencies** — no npm install, no build step, single Node process | – | ✅ |
| **Fully Offline** — fonts, icons, and PWA cache all self-hosted | – | partial |

## Quick Start

```bash
git clone https://github.com/LceAn/LocalNavigationPage.git
cd LocalNavigationPage
npm run serve
```

Open `http://127.0.0.1:8080`. Done.

**First time?** Scan your entire machine in one command:

```bash
npm run scan -- --deep        # discovers services + AI models + MCP endpoints
npm run scan -- --merge       # merge results into your links
```

### One-Click Install (no Docker)

**Linux / macOS:**
```bash
curl -fsSL https://raw.githubusercontent.com/LceAn/LocalNavigationPage/main/install.sh | bash
```

**Windows (PowerShell 5.1+):**
```powershell
# install.ps1 is saved as UTF-8 with BOM (Windows PowerShell 5.1 needs it); irm keeps that mark, so trim it
iex ((irm https://raw.githubusercontent.com/LceAn/LocalNavigationPage/main/install.ps1).TrimStart([char]0xFEFF))
```

Detects the OS, checks Node.js 18+, registers a background service (systemd user service / launchd agent / Windows logon script) and starts it. Every start, stop and install reports success only after the port actually answers.

Options are environment variables on all platforms — `INSTALL_PORT`, `INSTALL_DIR`, `INSTALL_MODE=offline`, `OFFLINE_PACKAGE`, `LNP_REPO_URL` (mirror). On Windows the same names are also accepted as parameters (`-Port`, `-InstallDir`, …).

```bash
# Linux / macOS: custom port and directory
curl -fsSL https://raw.githubusercontent.com/LceAn/LocalNavigationPage/main/install.sh | INSTALL_PORT=9000 INSTALL_DIR=/opt/lnp bash
```

```powershell
# Windows: custom port and directory
$env:INSTALL_PORT = 9000; $env:INSTALL_DIR = 'D:\lnp'
iex ((irm https://raw.githubusercontent.com/LceAn/LocalNavigationPage/main/install.ps1).TrimStart([char]0xFEFF))
```

**Offline install** (air-gapped networks) — use the repository's **Download ZIP** on a connected machine (or zip / tar the project folder), copy it over:

```bash
INSTALL_MODE=offline OFFLINE_PACKAGE=./LocalNavigationPage-main.zip bash install.sh
# or just `bash install.sh` when it is the only archive in the current directory
```

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1 -Mode offline -OfflinePackage .\LocalNavigationPage-main.zip
```

Re-installing keeps the data under `HTML/data`. If the port is already taken, nothing is registered and a running service is left alone — fix the port and run the installer again.

### Service Lifecycle Management

```bash
node scripts/manage.mjs install     # Register and start (systemd user service / launchd / logon script)
node scripts/manage.mjs status      # Running state, port, PID, log
node scripts/manage.mjs start      # Start
node scripts/manage.mjs stop       # Stop
node scripts/manage.mjs restart    # Restart
node scripts/manage.mjs update     # git pull --ff-only, then restart if it was running
node scripts/manage.mjs logs       # View recent logs
node scripts/manage.mjs uninstall  # Remove service (keeps project files and data)
```

The port given at install time is remembered (`logs/service.json`), so later commands don't need `--port`. On Linux without systemd (WSL, containers) the service runs as a background process without auto-start.

### Docker

Generic deployment (data mounted at `HTML/data`):

```bash
docker compose up -d --build
```

**Long-running local instance (isolated from source)** — recommended for daily use:

```bash
cp .env.example .env    # set LNP_DATA_PATH (host data dir) and port
npm run docker:up       # build + start, returns only after health check passes
npm run docker:update   # rebuild and restart after code changes, data preserved
npm run docker:status   # container status
npm run docker:logs     # follow logs
```

Data lives in the host directory from `.env`, never in `HTML/data`. `docker:up` / `docker:update` also writes a host network snapshot (`host-network.json`), which the container uses to show real LAN / Tailscale addresses under Settings → Server (a container only sees the Docker bridge; re-run `npm run host-network` after an IP change). Inside the container, "scan local services" only sees the container itself; to collect host services run `npm run scan -- --merge` on the host (it writes to that directory automatically), or use "AI collect" in settings.

### HTTP API

External scripts and AI agents can write without touching the data file:

- **Settings → API** shows the token, reachable addresses and endpoints
- `POST /api/links/import` — append-only batch import, address duplicates skipped, IDs assigned server-side
- Write endpoints require `Authorization: Bearer <token>`; same-origin page requests are allowed automatically
- The token is generated on first start and stored at `<data>/api-token.json` (0600); override with `LNP_API_TOKEN`
- Read endpoints (`GET /api/links`, `GET /api/config`) stay open; there is no login, so keep it on LAN / Tailscale

```bash
curl -sS -X POST "http://10.0.0.142:8080/api/links/import" \
  -H "Authorization: Bearer $LNP_TOKEN" \
  -H "Content-Type: application/json" \
  --data-binary @services.json
```

"AI collect" in settings uses this path by default: the agent scans any machine and posts the service list back, with no filesystem access to the server.

## AI-Era Features

### AI Model Dashboard

Point it at your local AI services and it automatically discovers what's running:

- **Ollama** — lists all pulled models with size, family, parameter count, quantization level
- **OpenAI-compatible** (LM Studio, vLLM, One API, OpenRouter) — enumerates `/v1/models`
- Click any model to see full specs and copy an OpenAI SDK config (`base_url` + `model`) or a `curl` test command

### MCP & Skills as First-Class Citizens

MCP servers and Skills aren't bookmarks — they're catalog entries with structure:

- **Unified tiles** — MCP servers, Skills, and websites appear side by side in the navigation drawer
- **Type filtering** — filter by Websites / AI / MCP / Skills with one tap
- **Detail view** — click any MCP server to see its tools, connection info, and configuration
- **Auto-discovery** — `npm run catalog` scans MCP configs and Skills directories; `POST /api/catalog/scan` does the same from the web UI
- **Searchable** — the launcher (`Ctrl+K`) searches across all types simultaneously

### Smart Multi-Route

Each link can have multiple addresses with automatic routing:

```json
{
  "name": "NAS Admin",
  "urls": [
    { "address": "http://192.168.1.100:5000", "label": "LAN", "priority": 1 },
    { "address": "https://nas.tailnet.ts.net", "label": "Tailscale", "priority": 2 }
  ]
}
```

When the primary address is unreachable, Smart Routing automatically switches to the fastest available alternative. Color-coded badges (green = LAN, blue = WAN, purple = tunnel) show which route is active.

### REST API + MCP Server

```bash
# REST API (built into npm run serve)
curl http://127.0.0.1:8080/api/links
curl -X POST http://127.0.0.1:8080/api/links \
  -H "Content-Type: application/json" \
  -d '{"name":"Grafana","url":"http://192.168.1.100:3000","category":"Monitoring"}'
```

Or connect your AI assistant via MCP:

```json
{
  "mcpServers": {
    "local-navigation-page": {
      "command": "node",
      "args": ["path/to/LocalNavigationPage/scripts/mcp-server.mjs"]
    }
  }
}
```

Then just ask: *"Add a link to Kibana on port 5601, category Monitoring"* — and it's done.

See [docs/API.md](docs/API.md) for the full reference.

## Core Features

<details>
<summary><b>Navigation & Links</b></summary>

- Compact grid tiles with icons, names, and tags
- Drag-to-reorder; groups sort by name / count / manual order
- Right-click context menu (copy address, popup window, per-route jump)
- Keyboard: `Ctrl+K` launcher, `/` focus search, arrows between tiles — every binding is customizable (record, clear, reset)
- LAN / WAN visual distinction (color-coded ring + badge)
- Online status probing with configurable interval and latency

</details>

<details>
<summary><b>Search</b></summary>

- Multi-engine, fully customizable with prefix routing (`/g term` → Google)
- Engine buttons: show all, current-only (click to expand), or hidden (Enter uses the default engine)
- Launcher searches links, categories, tags, URLs, and search history

</details>

<details>
<summary><b>Appearance</b></summary>

- Day/night, 8 theme colors, custom CSS & JS injection
- 6 clock layouts, 6 search box layouts + 5 visual styles (glass / solid / outline / underline / square), 3 density levels
- Shortcut panel: card grid / compact list / icon tiles, with glass / solid / borderless surfaces
- Animated weather (rain/snow/clouds, intensity-matched); day/night aware — clear nights show a moon and stars instead of the sun
- PWA installable, fully offline (self-hosted fonts & icons)
- Blank-area gestures: single click toggles the shortcut drawer by default; single/double click actions are configurable

</details>

<details>
<summary><b>Data & Sync</b></summary>

- Browser-local storage (no server required)
- Optional multi-device sync via `npm run serve`
- Import/export backups; automatic pre-import backup download
- Bookmark HTML import/export (Chrome/Firefox/Edge)
- 9 one-click data management actions

</details>

<details>
<summary><b>Service Scanner</b></summary>

- `npm run scan` discovers all listening ports
- Docker integration (real service names from container names)
- Multi-port deduplication (one entry per service, not per port)
- AI model discovery (`--deep`) via Ollama & OpenAI endpoints
- MCP endpoint detection (`/mcp`, `/sse`, `/api/mcp`)
- System service filtering; `--merge`, `--json`, `--host` flags

</details>

## Project Structure

```
HTML/js/                    # 15 frontend modules (zero dependencies)
scripts/                    # Server, scanner, MCP server, tests, validation
docker/                     # Nginx config & data initialization
docs/                       # API, schema, deploy, changelog, polish log
```

## Development

```bash
npm test               # 326 unit tests
npm run validate       # JSON / resources / syntax / version consistency
npm run serve          # Dev server + REST API
npm run scan -- --deep # Service scanner with AI/MCP discovery
npm run catalog        # MCP/Skills catalog scanner
npm run mcp            # MCP server (stdio JSON-RPC)
```

## Documentation

| Doc | Description |
|---|---|
| [Changelog](docs/CHANGELOG.md) | Full version history |
| [API & MCP](docs/API.md) | REST endpoints + MCP server setup |
| [Schema](docs/SCHEMA.md) | Data format reference |
| [Deploy](docs/DEPLOY.md) | Auth, HTTPS, deployment hardening |
| [Security](SECURITY.md) | Private data policy |
| [中文文档](README_CN.md) | Chinese README |

## License

[Apache License 2.0](LICENSE)
