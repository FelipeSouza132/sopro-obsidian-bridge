# Sopro Bridge for Obsidian

Connect your vault directly to **[Sopro](https://sopro.app)** — a local, offline Whisper voice dictation app for Windows (NVIDIA CUDA, AMD Vulkan, and CPU). Insert your latest dictation at the cursor or automatically append new voice notes to your daily note.

## Features

- **Insert at cursor:** Pull your latest Sopro transcription directly into the active editor with one command or hotkey.
- **Append to daily note:** Send your latest dictation to today's daily note using a customizable template (auto-creates folders and files as needed).
- **Optional auto-sync:** Automatically append every new dictation to today's daily note while Obsidian is open, with persistent ID deduplication (`lastSeenId`) so notes are never duplicated across restarts.
- **Discreet status bar indicator:** See live connection state at a glance (`Sopro: Ready`, `Sopro: Sync ON`, or `Sopro: Offline`) and click to test connectivity.
- **Template tokens:** Customize daily note entries with `{{text}}`, `{{time}}`, `{{time_seconds}}`, `{{date}}`, `{{datetime}}`, `{{source}}`, `{{seconds}}`, and `{{duration}}`.

## Privacy & Local-Only Network Disclosure

Sopro Bridge is **100% local-first** and has **zero cloud dependencies**:

- It only sends HTTP `GET` requests to your local Sopro desktop server on loopback (`http://127.0.0.1:8765/api/status` and `http://127.0.0.1:8765/api/history`, configurable in settings).
- No audio, transcriptions, vault contents, analytics, or telemetry are ever sent to any external server.
- Sopro itself restricts its built-in HTTP server to `127.0.0.1` / `localhost`.

## Requirements

- Desktop Obsidian (`v1.5.0` or newer — desktop only).
- [Sopro](https://sopro.app) running locally on Windows (listening on `http://127.0.0.1:8765` by default).

## Commands

Open the Command Palette (`Ctrl+P`) and search for **Sopro Bridge**:

| Command | Description |
| --- | --- |
| `Sopro Bridge: Insert latest dictation at cursor` | Inserts the most recent Sopro transcription at the current cursor position. |
| `Sopro Bridge: Append latest dictation to daily note` | Formats and appends the latest dictation to today's daily note. |
| `Sopro Bridge: Toggle auto-sync to daily note` | Turns automatic background polling and daily-note syncing on or off. |
| `Sopro Bridge: Check connection` | Tests the connection to the local Sopro server and displays active model/device info. |

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| **Sopro server URL** | `http://127.0.0.1:8765` | Local loopback address of Sopro's HTTP server. |
| **Auto-sync new dictations to daily note** | `false` | When enabled, polls `/api/history` and appends unseen dictations chronologically. |
| **Poll interval (seconds)** | `5` | Polling cadence when auto-sync is enabled (`2–300` seconds). |
| **Daily notes folder** | `""` (vault root) | Optional vault folder for daily notes (e.g., `Daily Notes`). |
| **Daily note filename format** | `YYYY-MM-DD` | Date format supporting `YYYY`, `YY`, `MM`, `M`, `DD`, `D`. |
| **Entry template** | `- {{time}} {{text}}` | Line format for appended dictations (with live preview). |
| **Sopro download link** | `https://sopro.app` | Link displayed in the settings banner when Sopro is not running locally. |

## Installation

### From Obsidian Community Plugins (once listed)

1. Open **Settings → Community plugins** and disable Restricted Mode.
2. Click **Browse** and search for **Sopro Bridge**.
3. Click **Install**, then **Enable**.

### Manual Installation

1. Download `main.js`, `manifest.json`, and `styles.css` from the latest [GitHub Release](https://github.com/FelipeSouza132/sopro-bridge-obsidian/releases).
2. Create the folder `<your-vault>/.obsidian/plugins/sopro-bridge/`.
3. Copy `main.js`, `manifest.json`, and `styles.css` into that folder.
4. Reload Obsidian and enable **Sopro Bridge** under **Settings → Community plugins**.

## Development & Testing

```bash
npm install
npm test        # Runs unit tests via native node:test
npm run build   # Type-checks with tsc and bundles main.js with esbuild
```

## License

MIT License — see [LICENSE](LICENSE).
