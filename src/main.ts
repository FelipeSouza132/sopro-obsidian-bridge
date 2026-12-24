import { Editor, Notice, Plugin, TFile, normalizePath, requestUrl } from "obsidian";
import {
	buildDailyNotePath,
	createInitializedSyncCursor,
	fetchHistory,
	fetchStatus,
	formatDictationEntry,
	isLoopbackUrl,
	migrateDownloadUrl,
	planSyncPoll,
	type SoproFetcher,
	type SoproHistoryItem,
	type SoproResult,
	type SoproStatus,
} from "./soproClient";
import {
	DEFAULT_SETTINGS,
	SoproBridgeSettingTab,
	clampPollInterval,
	type SoproBridgeSettings,
} from "./settings";

const IDLE_STATUS_POLL_MS = 30_000;

const obsidianFetcher: SoproFetcher = async (url) => {
	const response = await requestUrl({
		url,
		method: "GET",
		throw: false,
	});
	let json: unknown = null;
	try {
		json = response.json;
	} catch {
		json = null;
	}
	return {
		status: response.status,
		json,
	};
};

type ConnectionState = "unknown" | "online" | "offline";

export default class SoproBridgePlugin extends Plugin {
	settings: SoproBridgeSettings = { ...DEFAULT_SETTINGS };
	private statusBarEl: HTMLElement | null = null;
	private statusDotEl: HTMLElement | null = null;
	private statusTextEl: HTMLElement | null = null;
	private pollIntervalId: number | null = null;
	private isPolling = false;
	private connectionState: ConnectionState = "unknown";
	private lastStatus: SoproStatus | null = null;

	async onload(): Promise<void> {
		await this.loadSettings();

		this.setupStatusBar();
		this.registerCommands();
		this.addSettingTab(new SoproBridgeSettingTab(this.app, this));

		// Initial silent status check so the status bar reflects current Sopro state immediately.
		void this.checkConnection(false);
		this.restartPolling();
	}

	onunload(): void {
		this.clearPollInterval();
	}

	async loadSettings(): Promise<void> {
		const loaded = (await this.loadData()) as Partial<SoproBridgeSettings> | null;
		this.settings = {
			...DEFAULT_SETTINGS,
			...(loaded ?? {}),
		};
		this.settings.pollIntervalSeconds = clampPollInterval(this.settings.pollIntervalSeconds);

		const downloadUrl = migrateDownloadUrl(this.settings.soproDownloadUrl);
		if (downloadUrl !== this.settings.soproDownloadUrl) {
			this.settings.soproDownloadUrl = downloadUrl;
			await this.saveData(this.settings);
		}
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
		this.updateStatusBar();
	}

	private setupStatusBar(): void {
		const item = this.addStatusBarItem();
		item.addClass("sopro-bridge-status");
		item.setAttr("aria-label", "Sopro Bridge connection status (click to check)");
		this.statusDotEl = item.createSpan({ cls: "sopro-bridge-status-dot" });
		this.statusTextEl = item.createSpan({ cls: "sopro-bridge-status-text" });
		this.statusBarEl = item;

		this.registerDomEvent(item, "click", () => {
			void this.checkConnection(true);
		});

		this.updateStatusBar();
	}

	private updateStatusBar(): void {
		if (!this.statusBarEl || !this.statusDotEl || !this.statusTextEl) {
			return;
		}

		this.statusBarEl.removeClass(
			"is-online",
			"is-syncing",
			"is-offline",
			"is-unknown"
		);

		if (this.connectionState === "offline") {
			this.statusBarEl.addClass("is-offline");
			this.statusTextEl.setText("Sopro: Offline");
			this.statusBarEl.setAttr(
				"title",
				`Sopro server not reachable at ${this.settings.serverUrl}. Click to re-check.`
			);
			return;
		}

		if (this.connectionState === "online") {
			if (this.settings.autoSyncToDailyNote) {
				this.statusBarEl.addClass("is-syncing");
				this.statusTextEl.setText("Sopro: Sync ON");
			} else {
				this.statusBarEl.addClass("is-online");
				this.statusTextEl.setText("Sopro: Ready");
			}
			const device = this.lastStatus?.device ?? this.lastStatus?.device_preference ?? "local";
			const model = this.lastStatus?.model ?? "whisper";
			this.statusBarEl.setAttr(
				"title",
				`Sopro connected (${model} · ${device}). Click to re-check.`
			);
			return;
		}

		this.statusBarEl.addClass("is-unknown");
		this.statusTextEl.setText("Sopro: Checking…");
		this.statusBarEl.setAttr("title", "Checking local Sopro connection. Click to re-check.");
	}

	private registerCommands(): void {
		this.addCommand({
			id: "insert-latest",
			name: "Insert latest dictation at cursor",
			editorCallback: (editor: Editor) => {
				void this.insertLatestAtCursor(editor);
			},
		});

		this.addCommand({
			id: "append-daily-note",
			name: "Append latest dictation to daily note",
			callback: () => {
				void this.appendLatestToDailyNote();
			},
		});

		this.addCommand({
			id: "toggle-auto-sync",
			name: "Toggle auto-sync to daily note",
			callback: () => {
				void this.setAutoSyncEnabled(!this.settings.autoSyncToDailyNote, true);
			},
		});

		this.addCommand({
			id: "check-connection",
			name: "Check connection",
			callback: () => {
				void this.checkConnection(true);
			},
		});
	}

	private clearPollInterval(): void {
		if (this.pollIntervalId !== null) {
			window.clearInterval(this.pollIntervalId);
			this.pollIntervalId = null;
		}
	}

	restartPolling(): void {
		this.clearPollInterval();

		const intervalMs = this.settings.autoSyncToDailyNote
			? clampPollInterval(this.settings.pollIntervalSeconds) * 1000
			: IDLE_STATUS_POLL_MS;

		const id = window.setInterval(() => {
			void this.pollTick();
		}, intervalMs);

		this.pollIntervalId = id;
		this.registerInterval(id);
	}

	private async pollTick(): Promise<void> {
		if (this.isPolling) {
			return;
		}
		this.isPolling = true;
		try {
			if (!this.settings.autoSyncToDailyNote) {
				await this.checkConnection(false);
				return;
			}
			await this.pollForNewDictations();
		} finally {
			this.isPolling = false;
		}
	}

	async checkConnection(showNotice: boolean): Promise<SoproResult<SoproStatus>> {
		const result = await fetchStatus(this.settings.serverUrl, obsidianFetcher);

		if (result.ok) {
			this.connectionState = "online";
			this.lastStatus = result.data;
			this.updateStatusBar();
			if (showNotice) {
				const device = result.data.device ?? result.data.device_preference;
				new Notice(`Sopro connected (${result.data.model} · ${device})`);
			}
		} else {
			this.connectionState = "offline";
			this.lastStatus = null;
			this.updateStatusBar();
			if (showNotice) {
				new Notice(
					!isLoopbackUrl(this.settings.serverUrl)
						? result.error
						: `Sopro is offline at ${this.settings.serverUrl}. Start Sopro on Windows and try again.`
				);
			}
		}

		return result;
	}

	private async initializeSyncCursor(): Promise<boolean> {
		const res = await fetchHistory(this.settings.serverUrl, obsidianFetcher);
		if (!res.ok) {
			this.connectionState = "offline";
			this.updateStatusBar();
			return false;
		}

		this.connectionState = "online";
		const initialized = createInitializedSyncCursor(res.data);
		this.settings.lastSeenId = initialized.lastSeenId;
		this.settings.syncInitialized = initialized.syncInitialized;
		await this.saveSettings();
		return true;
	}

	async setAutoSyncEnabled(enabled: boolean, showNotice: boolean): Promise<void> {
		const wasEnabled = this.settings.autoSyncToDailyNote;
		this.settings.autoSyncToDailyNote = enabled;

		if (enabled && !wasEnabled) {
			// Reset cursor initialization so even if Sopro is offline right now,
			// the next poll will initialize safely without leaking dictations made while off.
			this.settings.syncInitialized = false;
			const initialized = await this.initializeSyncCursor();
			if (!initialized) {
				await this.saveSettings();
			}
		} else if (!enabled) {
			this.settings.syncInitialized = false;
			await this.saveSettings();
		} else {
			await this.saveSettings();
		}

		this.restartPolling();

		if (showNotice) {
			new Notice(
				enabled
					? "Sopro auto-sync to daily note enabled."
					: "Sopro auto-sync to daily note disabled."
			);
		}
	}

	private async fetchLatestDictation(): Promise<SoproHistoryItem | null> {
		const res = await fetchHistory(this.settings.serverUrl, obsidianFetcher);
		if (!res.ok) {
			this.connectionState = "offline";
			this.updateStatusBar();
			new Notice(
				!isLoopbackUrl(this.settings.serverUrl)
					? res.error
					: `Could not reach Sopro at ${this.settings.serverUrl}. Make sure Sopro is running.`
			);
			return null;
		}

		this.connectionState = "online";
		this.updateStatusBar();

		const latest = res.data.find((item) => item.text.trim().length > 0) ?? null;
		if (!latest) {
			new Notice("Sopro dictation history is empty.");
			return null;
		}
		return latest;
	}

	private async insertLatestAtCursor(editor: Editor): Promise<void> {
		const latest = await this.fetchLatestDictation();
		if (!latest) {
			return;
		}

		const text = latest.text.trim();
		editor.replaceSelection(text);
	}

	private async appendLatestToDailyNote(): Promise<void> {
		const latest = await this.fetchLatestDictation();
		if (!latest) {
			return;
		}

		const entry = formatDictationEntry(latest, this.settings.entryTemplate);
		const filePath = await this.appendEntriesToDailyNote([entry]);

		new Notice(`Appended dictation to ${filePath}`);
	}

	private async pollForNewDictations(): Promise<void> {
		if (!this.settings.syncInitialized) {
			await this.initializeSyncCursor();
			return;
		}

		const res = await fetchHistory(this.settings.serverUrl, obsidianFetcher);
		if (!res.ok) {
			this.connectionState = "offline";
			this.updateStatusBar();
			return;
		}

		this.connectionState = "online";
		this.updateStatusBar();

		const plan = planSyncPoll(res.data, {
			lastSeenId: this.settings.lastSeenId,
			syncInitialized: this.settings.syncInitialized,
		});

		if (plan.action !== "append" || plan.itemsToAppend.length === 0) {
			return;
		}

		const formattedEntries = plan.itemsToAppend.map((item) =>
			formatDictationEntry(item, this.settings.entryTemplate)
		);

		await this.appendEntriesToDailyNote(formattedEntries);

		// Persist the newest synced ID immediately so entries are never duplicated.
		this.settings.lastSeenId = plan.nextCursor.lastSeenId;
		this.settings.syncInitialized = plan.nextCursor.syncInitialized;
		await this.saveSettings();
	}

	private async ensureFolderExists(folderPath: string): Promise<void> {
		const clean = normalizePath(folderPath);
		if (!clean || clean === ".") {
			return;
		}

		const segments = clean.split("/").filter(Boolean);
		let current = "";
		for (const segment of segments) {
			current = current ? `${current}/${segment}` : segment;
			const existing = this.app.vault.getAbstractFileByPath(current);
			if (!existing) {
				await this.app.vault.createFolder(current);
			}
		}
	}

	private async appendEntriesToDailyNote(entries: string[]): Promise<string> {
		const rawPath = buildDailyNotePath(
			this.settings.dailyNotesFolder,
			new Date(),
			this.settings.dailyNoteFormat
		);
		const notePath = normalizePath(rawPath);

		const lastSlash = notePath.lastIndexOf("/");
		if (lastSlash > 0) {
			await this.ensureFolderExists(notePath.slice(0, lastSlash));
		}

		const block = entries.join("\n");
		const existing = this.app.vault.getAbstractFileByPath(notePath);

		if (existing instanceof TFile) {
			await this.app.vault.process(existing, (content) => {
				if (content.length === 0) {
					return `${block}\n`;
				}
				const separator = content.endsWith("\n") ? "" : "\n";
				return `${content}${separator}${block}\n`;
			});
			return notePath;
		}

		await this.app.vault.create(notePath, `${block}\n`);
		return notePath;
	}
}
