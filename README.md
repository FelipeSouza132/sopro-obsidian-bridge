<div align="center">

<img src="docs/banner.png" alt="Sopro Bridge for Obsidian" width="100%">

# Sopro Bridge for Obsidian

**Local, offline voice dictation — straight into your Obsidian notes.**

[![Version](https://img.shields.io/github/manifest-json/v/FelipeSouza132/sopro-obsidian-bridge?label=version&color=e7763a&labelColor=111113)](manifest.json)
[![License: MIT](https://img.shields.io/badge/license-MIT-e7763a.svg?labelColor=111113)](LICENSE)
[![Obsidian plugin](https://img.shields.io/badge/Obsidian-plugin-e7763a?logo=obsidian&logoColor=white&labelColor=111113)](https://obsidian.md)
[![Offline](https://img.shields.io/badge/offline-loopback%20only-3a3a40?labelColor=111113)](#privacy--disclosures)

[Features](#features) · [How it works](#how-it-works) · [Install](#installation) · [Usage](#commands) · [Settings](#settings) · [Privacy](#privacy--disclosures)

</div>

---

Connect your vault directly to **[Sopro](https://getsopro.com.br/?utm_source=sopro-bridge)** — a local, offline Whisper voice dictation app for Windows (NVIDIA CUDA, AMD Vulkan, and CPU). Insert your latest dictation at the cursor or automatically append new voice notes to your daily note.

## How it works

<div align="center">
<img src="docs/flow.svg" alt="Sopro app → Sopro Bridge (via 127.0.0.1:8765) → your vault" width="90%">
</div>

1. You dictate in the **Sopro** desktop app, which transcribes locally with Whisper.
2. **Sopro Bridge** reads your dictations from Sopro's local HTTP server (`http://127.0.0.1:8765` by default).
3. The text lands **at your cursor** or in **today's daily note** — on demand or with auto-sync.

## Features

| | Feature | What it does |
| --- | --- | --- |
| ✍️ | **Insert at cursor** | Pull your latest Sopro transcription directly into the active editor with one command or hotkey. |
| 📅 | **Append to daily note** | Send your latest dictation to today's daily note using a customizable template (auto-creates folders and files as needed). |
| 🔄 | **Optional auto-sync** | Automatically append every new dictation to today's daily note while Obsidian is open, with persistent ID deduplication (`lastSeenId`) so notes are never duplicated across restarts. |
| 🟢 | **Status bar indicator** | See live connection state at a glance (`Sopro: Checking…`, `Sopro: Ready`, `Sopro: Sync ON`, or `Sopro: Offline`) and click to test connectivity. |
| 🧩 | **Template tokens** | Customize daily note entries with `{{text}}`, `{{time}}`, `{{time_seconds}}`, `{{date}}`, `{{datetime}}`, `{{source}}`, `{{seconds}}`, and `{{duration}}`. |

## Requirements

- Desktop Obsidian (`v1.5.0` or newer — desktop only).
- [Sopro](https://getsopro.com.br/?utm_source=sopro-bridge) running locally on Windows (listening on `http://127.0.0.1:8765` by default).

## Installation

### From Obsidian Community Plugins (once listed)

1. Open **Settings → Community plugins** and disable Restricted Mode.
2. Click **Browse** and search for **Sopro Bridge**.
3. Click **Install**, then **Enable**.

### Manual installation

1. Download `main.js`, `manifest.json`, and `styles.css` from the latest [GitHub Release](https://github.com/FelipeSouza132/sopro-obsidian-bridge/releases).
2. Create the folder `<your-vault>/.obsidian/plugins/sopro-bridge/`.
3. Copy `main.js`, `manifest.json`, and `styles.css` into that folder.
4. Reload Obsidian and enable **Sopro Bridge** under **Settings → Community plugins**.

## Commands

Open the Command Palette (`Ctrl+P`) and search for **Sopro Bridge**:

| Command | Description |
| --- | --- |
| `Sopro Bridge: Insert latest dictation at cursor` | Inserts the most recent Sopro transcription at the current cursor position. |
| `Sopro Bridge: Append latest dictation to daily note` | Formats and appends the latest dictation to today's daily note. |
| `Sopro Bridge: Toggle auto-sync to daily note` | Turns automatic background polling and daily-note syncing on or off. |
| `Sopro Bridge: Check connection` | Tests the connection to the local Sopro server and displays active model/device info. |

> [!TIP]
> Assign hotkeys to these commands under **Settings → Hotkeys** for one-keystroke dictation inserts.

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| **Sopro server URL** | `http://127.0.0.1:8765` | Local loopback address of Sopro's HTTP server. |
| **Auto-sync new dictations to daily note** | `false` | When enabled, polls `/api/history` and appends unseen dictations chronologically. |
| **Poll interval (seconds)** | `5` | Polling cadence when auto-sync is enabled (`2–300` seconds). |
| **Daily notes folder** | `""` (vault root) | Optional vault folder for daily notes (e.g., `Daily Notes`). |
| **Daily note filename format** | `YYYY-MM-DD` | Date format supporting `YYYY`, `YY`, `MM`, `M`, `DD`, `D`. |
| **Entry template** | `- {{time}} {{text}}` | Line format for appended dictations (with live preview). |
| **Sopro download link** | `https://getsopro.com.br/?utm_source=sopro-bridge` | Link displayed in the settings banner when Sopro is not running locally. |

## Privacy & disclosures

In accordance with Obsidian's Developer Policies, please note the following before installing Sopro Bridge:

- **🔒 Local-only network communication:** Sopro Bridge communicates strictly over your local loopback interface (`http://127.0.0.1:8765/api/status` and `http://127.0.0.1:8765/api/history`, configurable in settings). No audio, transcriptions, vault contents, analytics, or telemetry are ever sent to the cloud or any external server. Sopro itself restricts its built-in HTTP server to `127.0.0.1` / `localhost`.
- **💳 External paid companion app (closed-source):** Sopro Bridge is an open-source (MIT) plugin, but it requires the **Sopro** desktop application for Windows to function. Sopro is closed-source software that includes **50 free trial dictations** and requires a **one-time paid license** (processed via Creem) for unlimited use afterward.
- **🔗 Optional external link in settings:** When the local Sopro desktop app is not running, the plugin's Settings tab displays an optional link to the [Sopro website](https://getsopro.com.br/?utm_source=sopro-bridge) so you can download or learn about the companion app. No background requests are made to that URL.

## Development & testing

```bash
npm install
npm test        # Runs unit tests via native node:test
npm run build   # Type-checks with tsc and bundles main.js with esbuild
```

## License

MIT License — see [LICENSE](LICENSE).
