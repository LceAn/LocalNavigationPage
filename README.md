# Local Navigation Page

[![Version](https://img.shields.io/badge/Version-1.102.0-blue)]()
[![License: Apache 2.0](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](LICENSE)
[![Tests](https://img.shields.io/badge/Tests-517-brightgreen)]()
[![Dependencies](https://img.shields.io/badge/Dependencies-0-success)]()
[![Docker](https://img.shields.io/badge/Docker-Supported-2496ED?logo=docker)]()
[![CI](https://github.com/LceAn/LocalNavigationPage/actions/workflows/validate.yml/badge.svg)](https://github.com/LceAn/LocalNavigationPage/actions/workflows/validate.yml)

**Your AI-powered home base for the local network.** Zero dependencies, zero build steps. Websites, AI models, MCP servers, Skills, and raw port services — all in one navigation page, with dashboards you can embed inline.

English · [简体中文](README.zh-CN.md)

[Documentation](docs/) · [API & MCP](docs/API.md)

---

## Why This Exists

The AI era changed what a homepage needs to be. You don't just have websites anymore — you have Ollama models running locally, MCP servers for your AI assistants, Skills directories, a dozen web services on your LAN, and a pile of raw ports (databases, SSH, queues) that never had a web UI. This page puts them all in one place, with intelligence built in.

### What Makes It Different

| Feature | Homepage / Homarr / Dashy | Local Navigation Page |
|---------|:---:|:---:|
| **AI Model Dashboard** — discover Ollama / LM Studio / vLLM models, view specs, copy SDK configs | – | Yes |
| **MCP & Skills Catalog** — browse MCP servers and Skills as tiles, click to view details | – | Yes |
| **Smart Multi-Route** — LAN / WAN / tunnel addresses per link, auto-failover when primary is down | – | Yes, automatic |
| **Local Service Scanner** — `npm run scan` discovers everything on the machine | – | Yes, with Docker integration |
| **Port Service Inventory** — MySQL / SSH / Redis and friends, live TCP status, credential references (no passwords stored) | – | Yes |
| **Custom View Tabs** — hide, reorder, or embed a dashboard (Uptime Kuma…) inline | – | Yes |
| **Open Mode** — every link opens in a new tab or the current one, your call | – | Yes |
| **REST API + MCP Server** — manage links programmatically or via AI assistant | – | Yes |
| **Multi-Device Sync** — server-based config sharing across browsers | – | Yes |
| **Zero Dependencies** — no npm install, no build step, single Node process | – | Yes |
| **Fully Offline** — fonts, icons, and PWA cache all self-hosted | – | Partial |

## Quick Start

```bash
git clone https://github.com/LceAn/LocalNavigationPage.git
cd LocalNavigationPage
npm run serve
```

Open `http://127.0.0.1:8080`. Done.

**First time?** Scan your entire machine in one command:

```bash
npm run scan -- --deep        # discovers web + port services, AI models, MCP endpoints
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
- **Type filtering** — filter by Websites / Port services / AI / MCP / Skills with one tap (tabs are configurable)
- **Detail view** — click any MCP server to see its tools, connection info, and configuration
- **Auto-discovery** — `npm run catalog` scans MCP configs and Skills directories; `POST /api/catalog/scan` does the same from the web UI
- **Skills repository hosting** — point it at a GitHub repo (Settings → Data → Skills repository) and the server syncs it to `/skills/…`; every `SKILL.md` becomes a skill card whose address is reachable from any device, instead of a local path only one machine understands. Tokens supported for private repos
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

The browser measures HTTP response times independently for each service. When you open the dashboard over a network, automatic routing skips loopback addresses such as `127.0.0.1` if other routes exist. You can still open or pin a loopback address to reach the computer running your browser.

With no environment probes configured, Auto shows the median response time across measured services, counting each preferred address once. Set separate probe URLs for Home and Work to see their individual latency.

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

## Homelab, Not Just Bookmarks

### Port Service Inventory

Not every service has a web UI. MySQL, SSH, Redis, PostgreSQL and friends are first-class entries too:

- The scanner recognizes well-known non-HTTP ports and records protocol, port, bind address and a process hint
- Click a service tile for a detail view: live TCP handshake status (connect only, no banner grab), a connection command template with `<user>` placeholders, and a link to your password manager
- **Passwords are never stored** — only a credential reference (`onepassword://…`, `bitwarden://…`) plus a hint; the API strips `password` / `token` / `secret` / `apiKey` and similar fields from every entry type, not just services
- The server-side probe only targets already-registered entries; host and port from the request body are ignored

### Hosts Registry

Every link can belong to a host (`hostId`). Rename a machine once and all of its services follow — no broken associations. Settings → Navigation → Hosts shows which services run where, with clickable service chips per host.

### View Tabs You Control

The tabs above the shortcut panel (All / Websites / Ports / AI / MCP / Skills) are configurable in Settings → Page Layout → View Tabs:

- Hide any built-in tab or move it up/down; **All** stays fixed so you can always get back
- Add an embedded page (name + http/https URL, up to 8): it becomes a tab and renders **inside the panel** via iframe — no jump, no extra window. Switching away destroys the iframe, so nothing keeps loading in the background
- Sites that send `X-Frame-Options` or CSP `frame-ancestors` will show a refusal page. Uptime Kuma needs `UPTIME_KUMA_DISABLE_FRAME_SAMEORIGIN=1` and a restart; the in-app hint says so

### Open Mode

Settings → Page Layout → Shortcut Panel → Open mode: **new tab** (default) or **current page**. It applies to cards, route chips, recent items, host service chips and detail links, and takes effect immediately without a reload.

## Core Features

### Edit the Home Page

Use the pencil on the icon grid, right-click a blank area, or go to **Settings → Interface → Home widgets**. Select a visible widget or use the edit bar to restore a hidden one. Choose a centered, left-aligned, search-first or split layout. Choosing a preset returns floating clocks and search bars to the page. Split layouts stack on small screens. These display preferences are saved in the current browser.

### Freeform desktop and widgets

Use **Ctrl/⌘ + K** to search across sites, devices and AI services. Type **>** to switch saved layouts, edit the home page or go straight to the network settings. The launcher keeps the item you selected when catalog results arrive.

Pin a widget to reserve its position, nudge it one cell at a time, or use the overview to jump to any widget. You can transfer one layout by file or text. A preview shows how it will fit on the destination device. Your links, saved layout collection, notes, tasks and timer data stay outside the transfer.

Right-click a blank area and choose **自由桌面**, or enable it under **Settings → Interface → Home widgets → Layout**. Drag the upper-left label to move a widget or the lower-right handle to resize it. Select the clock to preview 15 faces. You can also drag to change the clock size in the regular layout.

Try the lightweight, focus, calendar or services preset, or save your own arrangements. Add a calendar, tasks, notes, a focus timer, a countdown, world clocks, time progress, route health or an AI toolbox. Grid layouts are separate for narrow and wide screens. Personal widget contents stay in this browser. See the [desktop guide in Chinese](docs/HOME-DESK.md).

### Appearance and shortcuts

Choose a preview in **Settings → Interface → Theme & texture → Interface theme**. **Classic** brings back the soft gradient, inline clock and compact icons from 1.98. **Tide** keeps the waves, large clock and spacious layout from 1.99. You can also search settings for “旧版” or “新版”.

Upgrades keep the current Tide layout and any saved customizations. Each theme remembers its background, glass effects, accent color and clock arrangement in this browser. Both themes share the light, dark or system mode, widget visibility and icon styles. Switching themes leaves server links, groups, logos, routes and other devices’ preferences intact.

Use the bottom arrow to open shortcuts on the same page. The search field, network status and settings stay at the top. On small screens, swipe through the type filters or use the left and right arrow keys. The route picker stays in place. Press Esc to clear a filter, then Esc again to return to the home page.

Use **Refresh weather** in the weather widget editor to update conditions. When the provider is unavailable, readings from the last two hours are marked with their time and shown only for the same city and unit. Cached readings shown offline do not trigger weather effects.

### Settings at a Glance

Settings are organized into four areas.

- **Navigation** — links, groups, hosts, search engines
- **Interface** — theme & texture, page layout (including the shortcut panel, view tabs and open mode), home components, general preferences & custom CSS/JS, interactions & shortcuts
- **Home** — clock, date, weather, site title, animated weather effects and floating particles
- **System** — data (stats, import/export, bookmarks, service scan), cleanup & storage, network routing, server sessions, HTTP API, about

Press `Ctrl / ⌘ + F` in Settings to find options and shortcuts. Combine words such as `NAS office` to match a name and route. Use the arrow keys to select, Enter to jump and `Esc` to return to the previous view.

Filter shortcuts by group, type and enabled state. Select a group icon to change it or select the count to manage its shortcuts. The header shows sync status for shared settings.

<details>
<summary><b>Navigation & Links</b></summary>

- Compact grid tiles with icons, names, and tags
- Fixed-height cards: descriptions scroll on hover instead of changing card size; the right-hand route rail shows up to three addresses, sorted by measured latency
- Service logos fetched through a same-origin proxy with an allow-list (no arbitrary URL fetching), with letter fallback when a site has no icon
- Host badge on each card (which machine the service runs on), plus a host view in settings
- Drag-to-reorder; groups sort by name / count / manual order, collapsible with remembered state
- Recent items, visit counts, right-click menu (copy address, popup window, per-route jump, edit)
- Keyboard: `Ctrl+K` launcher, `/` focus search, arrows between tiles — every binding is customizable (record, clear, reset)
- LAN / WAN visual distinction (color-coded ring + badge)
- Online status probing with configurable interval and latency

</details>

<details>
<summary><b>Search</b></summary>

- Multi-engine: Baidu, Google and Bing are built in; fully customizable with prefix routing (`/g term` → Google)
- Engine buttons: show all, current-only (click to expand), or hidden (Enter uses the default engine)
- Launcher searches links, categories, tags, URLs, and search history

</details>

<details>
<summary><b>Appearance</b></summary>

- Tide and Classic themes, light/dark/system modes, 5 backgrounds, 8 accent colors and custom CSS & JS
- 6 clock layouts, 6 search box layouts + 5 visual styles (glass / solid / outline / underline / square), 3 density levels
- Shortcut panel: pick card grid / compact list / icon tiles from a thumbnail picker, with glass / solid / borderless surfaces
- Configurable view tabs (hide, reorder, embed pages) and per-link open mode — see [Homelab, Not Just Bookmarks](#homelab-not-just-bookmarks)
- Animated weather (rain/snow/clouds, intensity-matched); day/night aware — clear nights show a moon and stars instead of the sun
- PWA installable, fully offline (self-hosted fonts & icons)
- Blank-area gestures: single click toggles the shortcut drawer by default; single/double click actions are configurable

</details>

<details>
<summary><b>Data & Sync</b></summary>

- Browser-local storage (no server required)
- Optional multi-device sync via `npm run serve` — links, hosts registry and shared settings with revision-based conflict checks
- Concurrent additions keep their service and model associations, tile order and local route preferences. Changes to different groups merge independently. If a conflict persists, **Refresh** saves a local recovery copy before loading the server version.
- Full backup export / import, with an automatic pre-import download
- Bookmark HTML import/export (Chrome/Firefox/Edge)
- Category-level clearing (links / groups / search engines / custom buttons) plus storage usage view

</details>

<details>
<summary><b>Service Scanner</b></summary>

- `npm run scan` discovers all listening ports — HTTP services and non-HTTP ones (MySQL / SSH / Redis…) alike
- Four collection types: web services, port services, AI endpoints, MCP + Skills
- Docker integration (real service names from container names)
- Multi-port deduplication (one entry per service, not per port)
- AI model discovery (`--deep`) via Ollama & OpenAI endpoints
- MCP endpoint detection (`/mcp`, `/sse`, `/api/mcp`)
- System service filtering; `--merge` (writes into the configured data dir, Docker included), `--json`, `--host` flags
- "AI collect" in settings generates a machine-specific prompt: run it on any machine, the agent scans and posts results back through the HTTP API

</details>

## Project Structure

```
HTML/js/                    # 31 frontend modules (zero dependencies)
scripts/                    # Server, scanner, MCP server, tests, validation
docker/                     # Nginx config & data initialization
docs/                       # API, schema, deploy, changelog, polish log
```

## Development

```bash
npm test               # 517 unit tests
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
| [简体中文](README.zh-CN.md) | Chinese README |

## License

Apache License 2.0 — see [LICENSE](LICENSE).
