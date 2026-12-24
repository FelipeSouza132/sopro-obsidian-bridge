import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
	buildDailyNotePath,
	createInitializedSyncCursor,
	DEFAULT_SOPRO_DOWNLOAD_URL,
	DEFAULT_SOPRO_URL,
	fetchHistory,
	fetchStatus,
	formatDailyNoteFilename,
	formatDictationEntry,
	getNewDictations,
	isLoopbackUrl,
	isSafeHttpUrl,
	LOOPBACK_ONLY_ERROR,
	migrateDownloadUrl,
	normalizeBaseUrl,
	planSyncPoll,
} from "../src/soproClient.ts";

describe("normalizeBaseUrl & URL helpers", () => {
	it("strips trailing slashes and paths to return origin", () => {
		assert.equal(normalizeBaseUrl("http://127.0.0.1:8765/"), "http://127.0.0.1:8765");
		assert.equal(
			normalizeBaseUrl("  http://localhost:8765/api/status  "),
			"http://localhost:8765"
		);
	});

	it("falls back to default URL when empty", () => {
		assert.equal(normalizeBaseUrl(""), DEFAULT_SOPRO_URL);
		assert.equal(normalizeBaseUrl("   "), DEFAULT_SOPRO_URL);
	});

	it("rejects malformed or non-HTTP protocols", () => {
		assert.throws(() => normalizeBaseUrl("not-a-url"), /Invalid Sopro server URL/);
		assert.throws(() => normalizeBaseUrl("file:///etc/passwd"), /Unsupported protocol/);
	});

	it("correctly identifies loopback and safe HTTP URLs", () => {
		assert.equal(isLoopbackUrl("http://127.0.0.1:8765"), true);
		assert.equal(isLoopbackUrl("http://localhost:8765"), true);
		assert.equal(isLoopbackUrl("https://example.com"), false);

		assert.equal(isSafeHttpUrl("https://sopro.app"), true);
		assert.equal(isSafeHttpUrl("http://127.0.0.1:8765"), true);
		assert.equal(isSafeHttpUrl("javascript:alert(1)"), false);
	});
});

describe("migrateDownloadUrl", () => {
	it("moves the legacy download link to the current site", () => {
		assert.equal(DEFAULT_SOPRO_DOWNLOAD_URL, "https://getsopro.com.br/?utm_source=sopro-bridge");
		for (const legacy of [
			"https://sopro-app-ruddy.vercel.app",
			"https://sopro-app-ruddy.vercel.app/",
			" https://sopro-app-ruddy.vercel.app/#pricing ",
		]) {
			assert.equal(migrateDownloadUrl(legacy), DEFAULT_SOPRO_DOWNLOAD_URL);
		}
	});

	it("keeps current, custom and malformed links untouched", () => {
		for (const url of [
			DEFAULT_SOPRO_DOWNLOAD_URL,
			"https://example.com/sopro",
			"https://example.com/?ref=sopro-app-ruddy.vercel.app",
			"not-a-url",
			"",
		]) {
			assert.equal(migrateDownloadUrl(url), url);
		}
	});
});

describe("fetchStatus", () => {
	it("parses exact Sopro /api/status payload", async () => {
		let requestedUrl = "";
		const fetcher = async (url) => {
			requestedUrl = url;
			return {
				status: 200,
				json: {
					state: "ready",
					device: "vulkan",
					device_preference: "auto",
					available_gpu: "vulkan",
					gpu_name: "AMD Radeon 680M",
					model: "large-v3-turbo",
					error: null,
				},
			};
		};

		const result = await fetchStatus("http://127.0.0.1:8765/", fetcher);
		assert.equal(requestedUrl, "http://127.0.0.1:8765/api/status");
		assert.equal(result.ok, true);
		if (result.ok) {
			assert.equal(result.data.state, "ready");
			assert.equal(result.data.device, "vulkan");
			assert.equal(result.data.gpu_name, "AMD Radeon 680M");
			assert.equal(result.data.model, "large-v3-turbo");
		}
	});

	it("returns offline=true cleanly when connection fails", async () => {
		const fetcher = async () => {
			throw new Error("ECONNREFUSED 127.0.0.1:8765");
		};

		const result = await fetchStatus("http://127.0.0.1:8765", fetcher);
		assert.equal(result.ok, false);
		if (!result.ok) {
			assert.equal(result.offline, true);
			assert.match(result.error, /ECONNREFUSED/);
		}
	});

	it("times out cleanly without hanging", async () => {
		const fetcher = () => new Promise(() => {});
		const result = await fetchStatus("http://127.0.0.1:8765", fetcher, 120);
		assert.equal(result.ok, false);
		if (!result.ok) {
			assert.equal(result.offline, true);
			assert.match(result.error, /timed out/i);
		}
	});

	it("handles non-200 HTTP responses without marking offline", async () => {
		const fetcher = async () => ({ status: 403, json: { error: "origem não permitida" } });
		const result = await fetchStatus("http://127.0.0.1:8765", fetcher);
		assert.equal(result.ok, false);
		if (!result.ok) {
			assert.equal(result.offline, false);
			assert.equal(result.status, 403);
		}
	});

	it("blocks non-loopback URLs without invoking fetcher", async () => {
		let calls = 0;
		const fetcher = async () => {
			calls += 1;
			return { status: 200, json: {} };
		};

		for (const url of [
			"https://example.com",
			"http://192.168.1.42:8765",
			"http://localhost.attacker.com:8765",
			"http://127.0.0.1@evil.com:8765",
		]) {
			const result = await fetchStatus(url, fetcher);
			assert.equal(result.ok, false);
			if (!result.ok) {
				assert.equal(result.offline, true);
				assert.equal(result.error, LOOPBACK_ONLY_ERROR);
			}
		}
		assert.equal(calls, 0);
	});
});

describe("fetchHistory", () => {
	it("parses exact Sopro /api/history items and drops malformed rows", async () => {
		const fetcher = async () => ({
			status: 200,
			json: [
				{
					id: "abc123",
					text: "Deploy the endpoint",
					source: "hotkey",
					seconds: 1.49,
					created_at: "2026-12-13T17:20:05",
				},
				{ broken: true },
				{
					id: "def456",
					text: "Run unit tests",
					source: "web",
					seconds: 0.92,
					created_at: "2026-12-13T17:18:10",
				},
			],
		});

		const result = await fetchHistory("http://127.0.0.1:8765", fetcher);
		assert.equal(result.ok, true);
		if (result.ok) {
			assert.equal(result.data.length, 2);
			assert.equal(result.data[0].id, "abc123");
			assert.equal(result.data[0].seconds, 1.49);
			assert.equal(result.data[1].id, "def456");
		}
	});

	it("rejects non-array payloads gracefully", async () => {
		const fetcher = async () => ({ status: 200, json: { not: "an array" } });
		const result = await fetchHistory("http://127.0.0.1:8765", fetcher);
		assert.equal(result.ok, false);
		if (!result.ok) {
			assert.equal(result.offline, false);
		}
	});

	it("blocks non-loopback URLs without invoking fetcher", async () => {
		let calls = 0;
		const fetcher = async () => {
			calls += 1;
			return { status: 200, json: [] };
		};

		for (const url of [
			"https://remote.example.org/api",
			"http://10.0.0.5:8765",
			"http://evil.local:8765",
		]) {
			const result = await fetchHistory(url, fetcher);
			assert.equal(result.ok, false);
			if (!result.ok) {
				assert.equal(result.offline, true);
				assert.equal(result.error, LOOPBACK_ONLY_ERROR);
			}
		}
		assert.equal(calls, 0);
	});
});

describe("getNewDictations", () => {
	const historyNewestFirst = [
		{
			id: "id-3",
			text: "Third dictation",
			source: "hotkey",
			seconds: 1.2,
			created_at: "2026-12-13T17:22:00",
		},
		{
			id: "id-2",
			text: "Second dictation",
			source: "hotkey",
			seconds: 1.5,
			created_at: "2026-12-13T17:21:00",
		},
		{
			id: "id-1",
			text: "First dictation",
			source: "web",
			seconds: 1.1,
			created_at: "2026-12-13T17:20:00",
		},
	];

	it("returns empty array when lastSeenId is already the newest item", () => {
		assert.deepEqual(getNewDictations(historyNewestFirst, "id-3"), []);
	});

	it("returns unseen items in chronological order (oldest to newest)", () => {
		const result = getNewDictations(historyNewestFirst, "id-1");
		assert.deepEqual(
			result.map((i) => i.id),
			["id-2", "id-3"]
		);
	});

	it("returns all items chronologically when lastSeenId is null/empty or cleared", () => {
		assert.deepEqual(
			getNewDictations(historyNewestFirst, "").map((i) => i.id),
			["id-1", "id-2", "id-3"]
		);
		assert.deepEqual(
			getNewDictations(historyNewestFirst, "missing-old-id").map((i) => i.id),
			["id-1", "id-2", "id-3"]
		);
	});

	it("skips whitespace-only entries while preserving cursor detection", () => {
		const mixed = [
			{
				id: "id-3",
				text: "   ",
				source: "hotkey",
				seconds: 0.4,
				created_at: "2026-12-13T17:22:00",
			},
			{
				id: "id-2",
				text: "Real note",
				source: "hotkey",
				seconds: 1.4,
				created_at: "2026-12-13T17:21:00",
			},
			{
				id: "id-1",
				text: "Seen note",
				source: "hotkey",
				seconds: 1.0,
				created_at: "2026-12-13T17:20:00",
			},
		];
		const result = getNewDictations(mixed, "id-1");
		assert.deepEqual(
			result.map((i) => i.id),
			["id-2"]
		);
	});
});

describe("sync cursor initialization and polling transitions (Bugs #6 & #7)", () => {
	it("captures the very first dictation when syncInitialized=true and lastSeenId is empty", () => {
		// Auto-sync turned on while Sopro history was empty
		const cursor = createInitializedSyncCursor([]);
		assert.deepEqual(cursor, { lastSeenId: "", syncInitialized: true });

		// User records their first dictation
		const firstDictation = {
			id: "first-1",
			text: "My very first dictation",
			source: "hotkey",
			seconds: 1.35,
			created_at: "2026-12-14T19:00:00",
		};
		const plan = planSyncPoll([firstDictation], cursor);
		assert.equal(plan.action, "append");
		assert.deepEqual(
			plan.itemsToAppend.map((i) => i.id),
			["first-1"]
		);
		assert.deepEqual(plan.nextCursor, { lastSeenId: "first-1", syncInitialized: true });

		// Subsequent poll with same history produces no duplicates
		const repeatPlan = planSyncPoll([firstDictation], plan.nextCursor);
		assert.equal(repeatPlan.action, "noop");
		assert.deepEqual(repeatPlan.itemsToAppend, []);
	});

	it("never leaks historical dictations made while auto-sync was off", () => {
		const privateDictations = [
			{
				id: "priv-2",
				text: "Private dictation while sync was off",
				source: "hotkey",
				seconds: 1.8,
				created_at: "2026-12-14T19:02:00",
			},
			{
				id: "priv-1",
				text: "Older private dictation",
				source: "hotkey",
				seconds: 1.1,
				created_at: "2026-12-14T19:01:00",
			},
		];

		// Uninitialized cursor (e.g. re-enabling auto-sync when Sopro came back online)
		const initPlan = planSyncPoll(privateDictations, {
			lastSeenId: "old-before-disable",
			syncInitialized: false,
		});
		assert.equal(initPlan.action, "initialize");
		assert.deepEqual(initPlan.itemsToAppend, []);
		assert.deepEqual(initPlan.nextCursor, { lastSeenId: "priv-2", syncInitialized: true });

		// Next real dictation after re-enabling IS synced, without private ones
		const nextPublic = {
			id: "pub-3",
			text: "New dictation after enabling sync",
			source: "hotkey",
			seconds: 1.4,
			created_at: "2026-12-14T19:03:00",
		};
		const syncPlan = planSyncPoll([nextPublic, ...privateDictations], initPlan.nextCursor);
		assert.equal(syncPlan.action, "append");
		assert.deepEqual(
			syncPlan.itemsToAppend.map((i) => i.id),
			["pub-3"]
		);
		assert.deepEqual(syncPlan.nextCursor, { lastSeenId: "pub-3", syncInitialized: true });
	});
});

describe("formatDictationEntry", () => {
	const item = {
		id: "99a1",
		text: "  Ship Sopro Bridge v0.1.0  ",
		source: "hotkey",
		seconds: 1.49,
		created_at: "2026-12-13T17:20:05",
	};

	it("formats default template cleanly", () => {
		assert.equal(
			formatDictationEntry(item, "- {{time}} {{text}}"),
			"- 17:20 Ship Sopro Bridge v0.1.0"
		);
	});

	it("supports all documented placeholders", () => {
		assert.equal(
			formatDictationEntry(
				item,
				"[{{date}} {{time_seconds}}] ({{source}}, {{duration}}/{{seconds}}) {{text}} #{{id}}"
			),
			"[2026-12-13 17:20:05] (hotkey, 1.49s/1.49) Ship Sopro Bridge v0.1.0 #99a1"
		);
	});

	it("does not expand template tokens contained inside dictated text", () => {
		const tricky = {
			...item,
			text: "Literally write {{time}} and {{date}} in docs",
		};
		assert.equal(
			formatDictationEntry(tricky, "- {{time}} {{text}}"),
			"- 17:20 Literally write {{time}} and {{date}} in docs"
		);
	});
});

describe("daily note path formatting", () => {
	const sampleDate = new Date(2026, 11, 5, 14, 30, 0); // 2026-12-05

	it("formats YYYY-MM-DD and custom formats", () => {
		assert.equal(formatDailyNoteFilename(sampleDate, "YYYY-MM-DD"), "2026-12-05");
		assert.equal(formatDailyNoteFilename(sampleDate, "YY-M-D"), "26-12-5");
		assert.equal(formatDailyNoteFilename(sampleDate, "YYYY/MM/YYYY-MM-DD"), "2026/12/2026-12-05");
	});

	it("builds clean vault paths with or without folder", () => {
		assert.equal(buildDailyNotePath("", sampleDate, "YYYY-MM-DD"), "2026-12-05.md");
		assert.equal(
			buildDailyNotePath("Daily Notes/", sampleDate, "YYYY-MM-DD"),
			"Daily Notes/2026-12-05.md"
		);
		assert.equal(
			buildDailyNotePath("/Journal\\2026/", sampleDate, "YYYY-MM-DD.md"),
			"Journal/2026/2026-12-05.md"
		);
	});
});
