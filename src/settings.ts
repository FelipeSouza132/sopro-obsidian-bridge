import { App, Notice, PluginSettingTab, Setting } from "obsidian";
import type SoproBridgePlugin from "./main";
import {
	DEFAULT_DAILY_NOTE_FORMAT,
	DEFAULT_ENTRY_TEMPLATE,
	DEFAULT_SOPRO_URL,
	LOOPBACK_ONLY_ERROR,
	formatDictationEntry,
	isLoopbackUrl,
	isSafeHttpUrl,
	type SoproHistoryItem,
	type SoproResult,
	type SoproStatus,
} from "./soproClient";

export const DEFAULT_SOPRO_DOWNLOAD_URL = "https://sopro-app-ruddy.vercel.app";
export const MIN_POLL_INTERVAL_SECONDS = 2;
export const MAX_POLL_INTERVAL_SECONDS = 300;

export interface SoproBridgeSettings {
	serverUrl: string;
	autoSyncToDailyNote: boolean;
	pollIntervalSeconds: number;
	dailyNotesFolder: string;
	dailyNoteFormat: string;
	entryTemplate: string;
	soproDownloadUrl: string;
	lastSeenId: string;
	syncInitialized: boolean;
}

export const DEFAULT_SETTINGS: SoproBridgeSettings = {
	serverUrl: DEFAULT_SOPRO_URL,
	autoSyncToDailyNote: false,
	pollIntervalSeconds: 5,
	dailyNotesFolder: "",
	dailyNoteFormat: DEFAULT_DAILY_NOTE_FORMAT,
	entryTemplate: DEFAULT_ENTRY_TEMPLATE,
	soproDownloadUrl: DEFAULT_SOPRO_DOWNLOAD_URL,
	lastSeenId: "",
	syncInitialized: false,
};

const SAMPLE_DICTATION: SoproHistoryItem = {
	id: "sample-preview",
	text: "Refactor the local audio pipeline and ship v1.0",
	source: "hotkey",
	seconds: 1.49,
	created_at: "2026-12-13T17:20:05",
};

export function clampPollInterval(value: number): number {
	if (!Number.isFinite(value)) {
		return DEFAULT_SETTINGS.pollIntervalSeconds;
	}
	return Math.min(
		MAX_POLL_INTERVAL_SECONDS,
		Math.max(MIN_POLL_INTERVAL_SECONDS, Math.round(value))
	);
}

export class SoproBridgeSettingTab extends PluginSettingTab {
	plugin: SoproBridgePlugin;
	private statusContainerEl: HTMLElement | null = null;
	private previewEl: HTMLElement | null = null;
	private urlWarningSlotEl: HTMLElement | null = null;
	private serverUrlInputValue = "";

	constructor(app: App, plugin: SoproBridgePlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();
		containerEl.addClass("sopro-bridge-settings");
		this.serverUrlInputValue = this.plugin.settings.serverUrl;

		// Live connection status & offline discovery banner
		this.statusContainerEl = containerEl.createDiv({ cls: "sopro-bridge-banner-slot" });
		this.renderCheckingBanner();
		void this.refreshConnectionBanner(false);

		new Setting(containerEl).setName("Connection").setHeading();

		new Setting(containerEl)
			.setName("Sopro server URL")
			.setDesc(
				"Local address where Sopro listens for API requests. Sopro only accepts loopback connections (127.0.0.1 or localhost)."
			)
			.addText((text) => {
				text
					.setPlaceholder(DEFAULT_SOPRO_URL)
					.setValue(this.plugin.settings.serverUrl)
					.onChange(async (value) => {
						const candidate = value.trim() || DEFAULT_SOPRO_URL;
						this.serverUrlInputValue = candidate;
						this.updateServerUrlWarning(candidate);
						if (!isLoopbackUrl(candidate)) {
							// Never save or poll non-loopback URLs.
							return;
						}
						this.plugin.settings.serverUrl = candidate;
						await this.plugin.saveSettings();
						this.plugin.restartPolling();
					});
				text.inputEl.addEventListener("blur", () => {
					if (!isLoopbackUrl(this.serverUrlInputValue)) {
						new Notice(`${LOOPBACK_ONLY_ERROR} Server URL was not saved.`);
					}
				});
			});

		this.urlWarningSlotEl = containerEl.createDiv({ cls: "sopro-bridge-warning-slot" });
		this.updateServerUrlWarning(this.plugin.settings.serverUrl);

		new Setting(containerEl)
			.setName("Test connection")
			.setDesc("Verify that the local Sopro server is reachable and inspect engine status.")
			.addButton((button) =>
				button
					.setButtonText("Test connection")
					.setCta()
					.onClick(async () => {
						if (!isLoopbackUrl(this.serverUrlInputValue)) {
							const blockedResult: SoproResult<SoproStatus> = {
								ok: false,
								offline: true,
								error: LOOPBACK_ONLY_ERROR,
							};
							this.renderStatusBanner(blockedResult);
							new Notice(LOOPBACK_ONLY_ERROR);
							return;
						}
						button.setDisabled(true);
						button.setButtonText("Testing...");
						try {
							await this.refreshConnectionBanner(true);
						} finally {
							button.setDisabled(false);
							button.setButtonText("Test connection");
						}
					})
			);

		new Setting(containerEl).setName("Daily note sync").setHeading();

		new Setting(containerEl)
			.setName("Auto-sync new dictations to daily note")
			.setDesc(
				"Automatically append new Sopro dictations to today's daily note while Obsidian is open. Deduplicated by dictation ID."
			)
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.autoSyncToDailyNote)
					.onChange(async (value) => {
						await this.plugin.setAutoSyncEnabled(value, false);
					})
			);

		new Setting(containerEl)
			.setName("Poll interval (seconds)")
			.setDesc(
				`How often to check Sopro for new dictations when auto-sync is enabled (${MIN_POLL_INTERVAL_SECONDS}–${MAX_POLL_INTERVAL_SECONDS} seconds).`
			)
			.addText((text) =>
				text
					.setPlaceholder(String(DEFAULT_SETTINGS.pollIntervalSeconds))
					.setValue(String(this.plugin.settings.pollIntervalSeconds))
					.onChange(async (value) => {
						const parsed = Number.parseInt(value, 10);
						if (!Number.isNaN(parsed)) {
							this.plugin.settings.pollIntervalSeconds = clampPollInterval(parsed);
							await this.plugin.saveSettings();
							this.plugin.restartPolling();
						}
					})
			);

		new Setting(containerEl)
			.setName("Daily notes folder")
			.setDesc("Vault folder for daily notes (leave empty for vault root, e.g. Daily Notes).")
			.addText((text) =>
				text
					.setPlaceholder("Daily Notes")
					.setValue(this.plugin.settings.dailyNotesFolder)
					.onChange(async (value) => {
						this.plugin.settings.dailyNotesFolder = value.trim();
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName("Daily note filename format")
			.setDesc("Supports YYYY, YY, MM, M, DD, D tokens (default: YYYY-MM-DD).")
			.addText((text) =>
				text
					.setPlaceholder(DEFAULT_DAILY_NOTE_FORMAT)
					.setValue(this.plugin.settings.dailyNoteFormat)
					.onChange(async (value) => {
						this.plugin.settings.dailyNoteFormat =
							value.trim() || DEFAULT_DAILY_NOTE_FORMAT;
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName("Entry template")
			.setDesc(
				"Template used when appending to a daily note. Tokens: {{text}}, {{time}}, {{time_seconds}}, {{date}}, {{datetime}}, {{source}}, {{seconds}}, {{duration}}."
			)
			.addText((text) =>
				text
					.setPlaceholder(DEFAULT_ENTRY_TEMPLATE)
					.setValue(this.plugin.settings.entryTemplate)
					.onChange(async (value) => {
						this.plugin.settings.entryTemplate = value || DEFAULT_ENTRY_TEMPLATE;
						await this.plugin.saveSettings();
						this.updateTemplatePreview();
					})
			);

		const previewWrapper = containerEl.createDiv({ cls: "sopro-bridge-preview" });
		previewWrapper.createSpan({ cls: "sopro-bridge-preview-label", text: "Preview: " });
		this.previewEl = previewWrapper.createEl("code", { cls: "sopro-bridge-preview-code" });
		this.updateTemplatePreview();

		new Setting(containerEl).setName("About & privacy").setHeading();

		new Setting(containerEl)
			.setName("Sopro download link")
			.setDesc("Link shown in the offline banner when Sopro is not running locally.")
			.addText((text) =>
				text
					.setPlaceholder(DEFAULT_SOPRO_DOWNLOAD_URL)
					.setValue(this.plugin.settings.soproDownloadUrl)
					.onChange(async (value) => {
						this.plugin.settings.soproDownloadUrl =
							value.trim() || DEFAULT_SOPRO_DOWNLOAD_URL;
						await this.plugin.saveSettings();
					})
			);

		const privacyNote = containerEl.createDiv({ cls: "sopro-bridge-privacy-note" });
		privacyNote.setText(
			"Local-first privacy: Sopro Bridge only communicates with your local Sopro server (default http://127.0.0.1:8765). No audio, notes, or telemetry are ever sent to any external server."
		);
	}

	private updateServerUrlWarning(url: string): void {
		if (!this.urlWarningSlotEl) {
			return;
		}
		this.urlWarningSlotEl.empty();
		if (!isLoopbackUrl(url)) {
			const warnEl = this.urlWarningSlotEl.createDiv({ cls: "sopro-bridge-warning" });
			warnEl.setText(
				`Blocked: ${LOOPBACK_ONLY_ERROR} External requests are never sent, and non-loopback URLs are not saved.`
			);
		}
	}

	private updateTemplatePreview(): void {
		if (!this.previewEl) {
			return;
		}
		this.previewEl.setText(
			formatDictationEntry(SAMPLE_DICTATION, this.plugin.settings.entryTemplate)
		);
	}

	private renderCheckingBanner(): void {
		if (!this.statusContainerEl) {
			return;
		}
		this.statusContainerEl.empty();
		const card = this.statusContainerEl.createDiv({
			cls: "sopro-bridge-banner sopro-bridge-banner--checking",
		});
		card.createSpan({ cls: "sopro-bridge-dot sopro-bridge-dot--checking" });
		card.createSpan({ text: "Checking local Sopro server..." });
	}

	private async refreshConnectionBanner(showNotice: boolean): Promise<void> {
		const result = await this.plugin.checkConnection(showNotice);
		this.renderStatusBanner(result);
	}

	private renderStatusBanner(result: SoproResult<SoproStatus>): void {
		if (!this.statusContainerEl) {
			return;
		}
		this.statusContainerEl.empty();

		if (result.ok) {
			const status = result.data;
			const card = this.statusContainerEl.createDiv({
				cls: "sopro-bridge-banner sopro-bridge-banner--online",
			});
			const header = card.createDiv({ cls: "sopro-bridge-banner-header" });
			header.createSpan({ cls: "sopro-bridge-dot sopro-bridge-dot--online" });
			header.createEl("strong", { text: "Sopro connected" });

			const detailsParts = [
				`State: ${status.state}`,
				`Model: ${status.model}`,
				`Device: ${status.device ?? status.device_preference}`,
			];
			if (status.gpu_name) {
				detailsParts.push(status.gpu_name);
			}
			card.createDiv({
				cls: "sopro-bridge-banner-meta",
				text: detailsParts.join(" · "),
			});
			return;
		}

		const isBlockedLoopback =
			!isLoopbackUrl(this.serverUrlInputValue || this.plugin.settings.serverUrl) ||
			result.error === LOOPBACK_ONLY_ERROR;

		const card = this.statusContainerEl.createDiv({
			cls: "sopro-bridge-banner sopro-bridge-banner--offline",
		});
		const header = card.createDiv({ cls: "sopro-bridge-banner-header" });
		header.createSpan({ cls: "sopro-bridge-dot sopro-bridge-dot--offline" });
		header.createEl("strong", {
			text: isBlockedLoopback ? "External server URL blocked" : "Sopro is not running locally",
		});

		card.createDiv({
			cls: "sopro-bridge-banner-meta",
			text: isBlockedLoopback
				? `${LOOPBACK_ONLY_ERROR} Update Sopro server URL to http://127.0.0.1:8765 or http://localhost:8765.`
				: `Could not reach ${this.plugin.settings.serverUrl}. Start Sopro on Windows, then click "Test connection".`,
		});

		const downloadUrl = this.plugin.settings.soproDownloadUrl;
		if (!isBlockedLoopback && isSafeHttpUrl(downloadUrl)) {
			const ctaRow = card.createDiv({ cls: "sopro-bridge-banner-cta" });
			ctaRow.createEl("a", {
				cls: "sopro-bridge-cta-link",
				text: "Don't have Sopro yet? Get local 1.5s voice dictation for Windows →",
				attr: {
					href: downloadUrl,
					target: "_blank",
					rel: "noopener noreferrer",
				},
			});
		}
	}
}
