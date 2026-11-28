# NexaBrowser — Multi-Profile Desktop Browser Manager

NexaBrowser is a multi-profile browser management console built with **React, TypeScript, Tailwind CSS, Node.js/Express, SQLite, and Electron + Chromium**. It organizes isolated browser profiles, verifies HTTP/HTTPS/SOCKS5 proxies with GeoIP synchronization, persists workspace state in SQLite, and launches isolated Chromium session partitions on desktop.

## Architecture Overview

- **Frontend (`src/`)**: React 19 + TypeScript + Tailwind CSS v4 with full Light & Dark theme support.
- **Backend (`server.ts` & `db/`)**: Node.js + Express API backed by built-in SQLite (`node:sqlite` / `db/schema.sql`), `scrypt` admin authentication with Bearer tokens, SSRF-hardened proxy testing, and fail-closed HTTP/HTTPS/SOCKS5 web inspection.
- **Desktop Engine (`electron/`)**: Electron main process (`electron/main.ts`) using `session.fromPartition('persist:<profileId>')` for separate cookies, `localStorage`, cache, and history per profile, plus documented Chromium WebRTC and `webRequest` header policies.

## Supported vs. Desktop-Only Capabilities

| Feature | Web Preview Console | Electron + Chromium Desktop |
| --- | --- | --- |
| Profile & Group CRUD (SQLite) | Supported | Supported |
| Proxy TCP + HTTP Tunnel + GeoIP Check | Supported | Supported |
| Auto Timezone & `Accept-Language` Sync | Supported | Supported |
| Fail-Closed Proxy Web Inspector | Supported | Supported |
| Isolated Cookies / Cache / History Partitions | Metadata & Config | Native `session.fromPartition` |
| Native WebRTC IP Handling Policy | Config & Export | `setWebRTCIPHandlingPolicy` |
| Hardware / Canvas / WebGL Properties | Clearly labeled simulation & export | Documented Chromium/Electron boundaries |

> **Security Note**: Proxy passwords are stored server-side only and are never returned in API responses, dashboard views, activity logs, or JSON backups.

## Installation & Running

### 1. Install Dependencies
```bash
npm install
```

### 2. Configure Environment
Copy `.env.example` to `.env`:
```bash
cp .env.example .env
```
Leave `ADMIN_PASSCODE=` blank to claim your administrator password in the first-run setup UI, or set a passcode directly in `.env`.

### 3. Run Web Console (Development)
```bash
npm run dev
```
Open `http://localhost:3000`.

### 4. Run Electron + Chromium Desktop App
Install Electron desktop tooling locally (kept optional for cloud previews):
```bash
npm install -D electron electron-builder
npm run build
npm run electron:compile
npx electron dist-electron/main.cjs
```

### 5. Build Windows Desktop Installer & Portable `.exe`
**Option A — Automatic via GitHub Actions (No Windows PC required):**
1. Push this repository (including `.github/workflows/build-windows.yml`) to GitHub (`main` or `master` branch).
2. Open your repository's **Actions** tab → click **Build Windows EXE** (or trigger **Run workflow** manually).
3. Download **`NexaBrowser-Windows-x64`** from the workflow run's **Artifacts** (`NexaBrowser-Setup-1.0.0-x64.exe` & `NexaBrowser-Portable-1.0.0-x64.exe`).

**Option B — Local Windows Build:**
```bash
npm install -D electron electron-builder
npm run electron:build:win
```
The Windows NSIS installer and Portable `.exe` will be output to `release/`.

## Database Schema

See [`db/schema.sql`](db/schema.sql) for the full SQLite table definitions (`users`, `profile_groups`, `proxies`, `profiles`, `activity_logs`, `app_settings`).
