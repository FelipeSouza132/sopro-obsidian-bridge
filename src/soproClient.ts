export const DEFAULT_SOPRO_URL = "http://127.0.0.1:8765";
export const DEFAULT_SOPRO_DOWNLOAD_URL = "https://getsopro.com.br/?utm_source=sopro-bridge";
/** Host used as the default download link up to 0.1.1; only kept to migrate saved settings. */
const LEGACY_DOWNLOAD_HOST = "sopro-app-ruddy.vercel.app";
export const DEFAULT_ENTRY_TEMPLATE = "- {{time}} {{text}}";
export const DEFAULT_DAILY_NOTE_FORMAT = "YYYY-MM-DD";
export const DEFAULT_TIMEOUT_MS = 2500;
export const LOOPBACK_ONLY_ERROR =
	"Only local loopback URLs (127.0.0.1 / localhost) are allowed.";

export type SoproEngineState =
	| "idle"
	| "loading"
	| "ready"
	| "standby"
	| "error"
	| string;

/**
 * Exact payload returned by Sopro's `GET /api/status` (`whisper_app/engine.py`).
 */
export interface SoproStatus {
	state: SoproEngineState;
	device: string | null;
	device_preference: string;
	available_gpu: string | null;
	gpu_name: string | null;
	model: string;
	error: string | null;
}

/**
 * Exact item shape returned by Sopro's `GET /api/history` (`whisper_app/store.py`).
 */
export interface SoproHistoryItem {
	id: string;
	text: string;
	source: string;
	seconds: number;
	created_at: string;
}

export interface SoproHttpResponse {
	status: number;
	json: unknown;
}

export type SoproFetcher = (
	url: string,
	options: { timeoutMs: number }
) => Promise<SoproHttpResponse>;

export type SoproResult<T> =
	| { ok: true; data: T }
	| { ok: false; error: string; offline: boolean; status?: number };

export function normalizeBaseUrl(baseUrl: string): string {
	const raw = (baseUrl || "").trim() || DEFAULT_SOPRO_URL;
	let parsed: URL;
	try {
		parsed = new URL(raw);
	} catch {
		throw new Error(`Invalid Sopro server URL: "${raw}"`);
	}
	if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
		throw new Error(`Unsupported protocol "${parsed.protocol}" in Sopro server URL`);
	}
	return parsed.origin;
}

export function isLoopbackUrl(baseUrl: string): boolean {
	try {
		const parsed = new URL((baseUrl || "").trim() || DEFAULT_SOPRO_URL);
		const host = parsed.hostname.toLowerCase();
		return host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]";
	} catch {
		return false;
	}
}

export function isSafeHttpUrl(url: string): boolean {
	try {
		const parsed = new URL((url || "").trim());
		return parsed.protocol === "https:" || parsed.protocol === "http:";
	} catch {
		return false;
	}
}

/** Moves a saved legacy download link to the current site; any custom link is returned untouched. */
export function migrateDownloadUrl(url: string): string {
	try {
		const parsed = new URL((url || "").trim());
		return parsed.hostname === LEGACY_DOWNLOAD_HOST ? DEFAULT_SOPRO_DOWNLOAD_URL : url;
	} catch {
		return url;
	}
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
	const clamped = Math.max(100, timeoutMs);
	const scheduler = typeof window !== "undefined" ? window : globalThis;
	let timer: ReturnType<typeof globalThis.setTimeout> | undefined;
	const timeoutPromise = new Promise<never>((_, reject) => {
		timer = scheduler.setTimeout(() => {
			reject(new Error(`Request timed out after ${clamped}ms`));
		}, clamped);
	});

	return Promise.race([promise, timeoutPromise]).finally(() => {
		if (timer !== undefined) {
			scheduler.clearTimeout(timer);
		}
	});
}

function toErrorMessage(err: unknown): string {
	if (err instanceof Error && err.message) {
		return err.message;
	}
	return String(err || "Connection failed");
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseStatusPayload(payload: unknown): SoproStatus | null {
	if (!isRecord(payload)) {
		return null;
	}
	if (typeof payload.state !== "string" || typeof payload.model !== "string") {
		return null;
	}
	return {
		state: payload.state,
		device: typeof payload.device === "string" ? payload.device : null,
		device_preference:
			typeof payload.device_preference === "string" ? payload.device_preference : "auto",
		available_gpu: typeof payload.available_gpu === "string" ? payload.available_gpu : null,
		gpu_name: typeof payload.gpu_name === "string" ? payload.gpu_name : null,
		model: payload.model,
		error: typeof payload.error === "string" ? payload.error : null,
	};
}

function parseHistoryItem(raw: unknown): SoproHistoryItem | null {
	if (!isRecord(raw)) {
		return null;
	}
	if (typeof raw.id !== "string" || raw.id.trim().length === 0) {
		return null;
	}
	if (typeof raw.text !== "string") {
		return null;
	}
	return {
		id: raw.id,
		text: raw.text,
		source: typeof raw.source === "string" ? raw.source : "unknown",
		seconds: typeof raw.seconds === "number" && Number.isFinite(raw.seconds) ? raw.seconds : 0,
		created_at: typeof raw.created_at === "string" ? raw.created_at : "",
	};
}

export async function fetchStatus(
	baseUrl: string,
	fetcher: SoproFetcher,
	timeoutMs: number = DEFAULT_TIMEOUT_MS
): Promise<SoproResult<SoproStatus>> {
	let normalized: string;
	try {
		normalized = normalizeBaseUrl(baseUrl);
	} catch (err) {
		return { ok: false, offline: false, error: toErrorMessage(err) };
	}

	if (!isLoopbackUrl(normalized)) {
		return {
			ok: false,
			offline: true,
			error: LOOPBACK_ONLY_ERROR,
		};
	}

	try {
		const res = await withTimeout(fetcher(`${normalized}/api/status`, { timeoutMs }), timeoutMs);
		if (res.status < 200 || res.status >= 300) {
			return {
				ok: false,
				offline: false,
				status: res.status,
				error: `Sopro server returned HTTP ${res.status}`,
			};
		}
		const parsed = parseStatusPayload(res.json);
		if (!parsed) {
			return {
				ok: false,
				offline: false,
				status: res.status,
				error: "Unexpected response from Sopro /api/status",
			};
		}
		return { ok: true, data: parsed };
	} catch (err) {
		return {
			ok: false,
			offline: true,
			error: toErrorMessage(err),
		};
	}
}

export async function fetchHistory(
	baseUrl: string,
	fetcher: SoproFetcher,
	timeoutMs: number = DEFAULT_TIMEOUT_MS
): Promise<SoproResult<SoproHistoryItem[]>> {
	let normalized: string;
	try {
		normalized = normalizeBaseUrl(baseUrl);
	} catch (err) {
		return { ok: false, offline: false, error: toErrorMessage(err) };
	}

	if (!isLoopbackUrl(normalized)) {
		return {
			ok: false,
			offline: true,
			error: LOOPBACK_ONLY_ERROR,
		};
	}

	try {
		const res = await withTimeout(fetcher(`${normalized}/api/history`, { timeoutMs }), timeoutMs);
		if (res.status < 200 || res.status >= 300) {
			return {
				ok: false,
				offline: false,
				status: res.status,
				error: `Sopro server returned HTTP ${res.status}`,
			};
		}
		if (!Array.isArray(res.json)) {
			return {
				ok: false,
				offline: false,
				status: res.status,
				error: "Unexpected response from Sopro /api/history",
			};
		}
		const items: SoproHistoryItem[] = [];
		for (const raw of res.json) {
			const parsed = parseHistoryItem(raw);
			if (parsed) {
				items.push(parsed);
			}
		}
		return { ok: true, data: items };
	} catch (err) {
		return {
			ok: false,
			offline: true,
			error: toErrorMessage(err),
		};
	}
}

/**
 * Returns dictations newer than `lastSeenId` in chronological order (oldest -> newest).
 * Sopro's `/api/history` endpoint returns items newest-first (`history[0]` is newest).
 */
export function getNewDictations(
	history: readonly SoproHistoryItem[],
	lastSeenId: string | null | undefined
): SoproHistoryItem[] {
	if (!Array.isArray(history) || history.length === 0) {
		return [];
	}

	const seen = typeof lastSeenId === "string" ? lastSeenId.trim() : "";
	let unseenNewestFirst: SoproHistoryItem[];

	if (seen.length > 0) {
		const idx = history.findIndex((item) => item && item.id === seen);
		if (idx === 0) {
			return [];
		}
		unseenNewestFirst = idx > 0 ? history.slice(0, idx) : history.slice();
	} else {
		unseenNewestFirst = history.slice();
	}

	return unseenNewestFirst
		.filter((item) => item && typeof item.text === "string" && item.text.trim().length > 0)
		.reverse();
}

export interface SyncCursorState {
	lastSeenId: string;
	syncInitialized: boolean;
}

export interface SyncPollPlan {
	action: "initialize" | "noop" | "append";
	itemsToAppend: SoproHistoryItem[];
	nextCursor: SyncCursorState;
}

/**
 * Computes the initialized auto-sync cursor from current Sopro history.
 * Captures `history[0]?.id ?? ""` and sets `syncInitialized = true` so dictations made
 * while auto-sync was off are never retroactively leaked into the vault.
 */
export function createInitializedSyncCursor(
	history: readonly SoproHistoryItem[]
): SyncCursorState {
	return {
		lastSeenId: history[0]?.id ?? "",
		syncInitialized: true,
	};
}

/**
 * Pure state transition for one auto-sync poll tick.
 * - When `!cursor.syncInitialized`: seeds the cursor to current history head without emitting items.
 * - When `cursor.syncInitialized === true`: emits all unseen dictations, including the very first
 *   dictation when `lastSeenId === ""` (e.g. history was empty when auto-sync was turned on).
 */
export function planSyncPoll(
	history: readonly SoproHistoryItem[],
	cursor: SyncCursorState
): SyncPollPlan {
	if (!cursor.syncInitialized) {
		return {
			action: "initialize",
			itemsToAppend: [],
			nextCursor: createInitializedSyncCursor(history),
		};
	}

	const newItems = getNewDictations(history, cursor.lastSeenId);
	if (newItems.length === 0) {
		return {
			action: "noop",
			itemsToAppend: [],
			nextCursor: cursor,
		};
	}

	return {
		action: "append",
		itemsToAppend: newItems,
		nextCursor: {
			lastSeenId: history[0]?.id ?? newItems[newItems.length - 1].id,
			syncInitialized: true,
		},
	};
}

function pad2(n: number): string {
	return String(n).padStart(2, "0");
}

function parseTimestampParts(createdAt: string): {
	date: string;
	time: string;
	timeSeconds: string;
	datetime: string;
} {
	const trimmed = (createdAt || "").trim();
	const isoMatch = trimmed.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::(\d{2}))?/);
	if (isoMatch) {
		const date = isoMatch[1];
		const time = isoMatch[2];
		const sec = isoMatch[3] || "00";
		return {
			date,
			time,
			timeSeconds: `${time}:${sec}`,
			datetime: `${date} ${time}`,
		};
	}

	if (trimmed) {
		const parsed = new Date(trimmed);
		if (!Number.isNaN(parsed.getTime())) {
			const date = `${parsed.getFullYear()}-${pad2(parsed.getMonth() + 1)}-${pad2(parsed.getDate())}`;
			const time = `${pad2(parsed.getHours())}:${pad2(parsed.getMinutes())}`;
			const sec = pad2(parsed.getSeconds());
			return {
				date,
				time,
				timeSeconds: `${time}:${sec}`,
				datetime: `${date} ${time}`,
			};
		}
	}

	return { date: "", time: "", timeSeconds: "", datetime: "" };
}

/**
 * Formats a Sopro dictation item using single-pass template replacement so tokens
 * inside the dictated text itself are never recursively expanded.
 */
export function formatDictationEntry(
	item: SoproHistoryItem,
	template: string = DEFAULT_ENTRY_TEMPLATE
): string {
	const effectiveTemplate = (template || "").trim() || DEFAULT_ENTRY_TEMPLATE;
	const parts = parseTimestampParts(item.created_at);
	const secondsVal = Number.isFinite(item.seconds) ? String(item.seconds) : "0";

	const tokens: Record<string, string> = {
		text: (item.text || "").trim(),
		time: parts.time,
		time_seconds: parts.timeSeconds,
		date: parts.date,
		datetime: parts.datetime,
		source: item.source || "unknown",
		seconds: secondsVal,
		duration: `${secondsVal}s`,
		id: item.id || "",
	};

	return effectiveTemplate.replace(/\{\{(\w+)\}\}/g, (match, key: string) => {
		return Object.prototype.hasOwnProperty.call(tokens, key) ? tokens[key] : match;
	});
}

export function formatDailyNoteFilename(
	date: Date,
	format: string = DEFAULT_DAILY_NOTE_FORMAT
): string {
	const effectiveFormat = (format || "").trim() || DEFAULT_DAILY_NOTE_FORMAT;
	const year = date.getFullYear();
	const month = date.getMonth() + 1;
	const day = date.getDate();

	const map: Record<string, string> = {
		YYYY: String(year),
		YY: String(year).slice(-2),
		MM: pad2(month),
		M: String(month),
		DD: pad2(day),
		D: String(day),
	};

	return effectiveFormat.replace(/YYYY|YY|MM|M|DD|D/g, (token) => map[token] ?? token);
}

export function buildDailyNotePath(
	folder: string,
	date: Date,
	format: string = DEFAULT_DAILY_NOTE_FORMAT
): string {
	const cleanFolder = (folder || "").trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
	const rawName = formatDailyNoteFilename(date, format)
		.replace(/\\/g, "/")
		.replace(/^\/+|\/+$/g, "");
	const filename = rawName.endsWith(".md") ? rawName : `${rawName}.md`;
	return cleanFolder ? `${cleanFolder}/${filename}` : filename;
}
