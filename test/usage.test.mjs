import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_CONFIG,
  WINDOW_KEYS,
  UsageError,
  createUsageService,
  isCacheFresh,
  normalizeConfig,
  projectUsage,
  statusForError,
} from "../lib/usage.js";

const BASE_NOW = Date.parse("2026-12-18T04:00:00.000Z");

function makePayload() {
  return {
    usage: {
      rolling: {
        status: "ok",
        percent: 12,
        resetsAt: "2026-12-18T06:00:00.000Z",
      },
      weekly: {
        status: "ok",
        percent: 34.56,
        resetsAt: "2026-12-21T00:00:00.000Z",
      },
      monthly: {
        status: "limited",
        percent: 80,
        resetsAt: "2026-12-19T10:42:46.000Z",
      },
    },
  };
}

function jsonResponse(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

test("projectUsage keeps the three windows and normalizes numbers", () => {
  const usage = projectUsage(makePayload());
  assert.deepEqual(Object.keys(usage), WINDOW_KEYS);
  assert.equal(usage.rolling.percent, 12);
  assert.equal(usage.weekly.percent, 34.6);
  assert.equal(usage.monthly.status, "limited");
  assert.equal(usage.monthly.resetsAt, "2026-12-19T10:42:46.000Z");
});

test("projectUsage skips malformed windows but keeps usable ones", () => {
  const usage = projectUsage({
    usage: {
      rolling: { percent: 140, resetsAt: "not-a-date" },
      weekly: { percent: "12" },
      monthly: {},
    },
  });
  assert.deepEqual(Object.keys(usage), ["rolling"]);
  assert.equal(usage.rolling.percent, 100);
  assert.equal(usage.rolling.resetsAt, null);
  assert.equal(usage.rolling.status, "unknown");
});

test("projectUsage returns null when nothing usable is present", () => {
  assert.equal(projectUsage(null), null);
  assert.equal(projectUsage({}), null);
  assert.equal(projectUsage({ usage: {} }), null);
  assert.equal(projectUsage({ usage: { rolling: { percent: null } } }), null);
});

test("normalizeConfig applies defaults and rejects invalid overrides", () => {
  assert.deepEqual(normalizeConfig(undefined), { ...DEFAULT_CONFIG });
  assert.deepEqual(normalizeConfig({}), { ...DEFAULT_CONFIG });

  const config = normalizeConfig({
    credentialRef: "MY_OPENCODE_KEY",
    apiBaseUrl: "https://example.test/zen/",
    cacheMs: 30000,
    timeoutMs: 500,
  });
  assert.equal(config.credentialRef, "MY_OPENCODE_KEY");
  assert.equal(config.apiBaseUrl, "https://example.test/zen");
  assert.equal(config.cacheMs, 30000);
  assert.equal(config.timeoutMs, 500);

  const invalid = normalizeConfig({
    credentialRef: "not a shell identifier",
    apiBaseUrl: "   ",
    cacheMs: 100,
    timeoutMs: 0,
  });
  assert.deepEqual(invalid, { ...DEFAULT_CONFIG });
});

test("isCacheFresh respects ttl and window reset times", () => {
  const snapshot = {
    fetchedAt: new Date(BASE_NOW).toISOString(),
    usage: {
      rolling: { percent: 1, resetsAt: new Date(BASE_NOW + 10_000).toISOString() },
    },
  };
  assert.equal(isCacheFresh(snapshot, BASE_NOW + 1_000, 60_000), true);
  assert.equal(isCacheFresh(snapshot, BASE_NOW + 60_000, 60_000), false);
  assert.equal(isCacheFresh(snapshot, BASE_NOW + 10_000, 60_000), false);
  assert.equal(isCacheFresh(null, BASE_NOW, 60_000), false);
});

test("statusForError maps known codes and falls back to 500", () => {
  assert.equal(statusForError("credential_missing"), 424);
  assert.equal(statusForError("unauthorized"), 502);
  assert.equal(statusForError("rate_limited"), 429);
  assert.equal(statusForError("timeout"), 504);
  assert.equal(statusForError("something_else"), 500);
});

test("service fetches with the resolved credential and caches a success", async () => {
  let now = BASE_NOW;
  const calls = [];
  const service = createUsageService({
    config: { cacheMs: 60_000 },
    resolveCredential: async () => ({ value: "test-key" }),
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return jsonResponse(makePayload());
    },
    now: () => now,
  });

  const first = await service.getSnapshot();
  assert.equal(first.ok, true);
  assert.equal(first.fetchedAt, new Date(BASE_NOW).toISOString());
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://opencode.ai/zen/go/v1/usage");
  assert.equal(calls[0].init.headers.authorization, "Bearer test-key");
  assert.equal(calls[0].init.method, "GET");

  const second = await service.getSnapshot();
  assert.equal(second, first);
  assert.equal(calls.length, 1);

  now += 60_000;
  await service.getSnapshot();
  assert.equal(calls.length, 2);

  await service.getSnapshot(true);
  assert.equal(calls.length, 3);
});

test("service coalesces concurrent upstream calls", async () => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  let calls = 0;
  const service = createUsageService({
    config: { cacheMs: 60_000 },
    resolveCredential: async () => "test-key",
    fetchImpl: async () => {
      calls += 1;
      await gate;
      return jsonResponse(makePayload());
    },
    now: () => BASE_NOW,
  });

  const first = service.getSnapshot();
  const second = service.getSnapshot();
  release();
  const [a, b] = await Promise.all([first, second]);
  assert.equal(calls, 1);
  assert.equal(a, b);
});

test("a window past its reset instant invalidates the cache", async () => {
  let now = BASE_NOW;
  let calls = 0;
  const service = createUsageService({
    config: { cacheMs: 60_000 },
    resolveCredential: async () => "test-key",
    fetchImpl: async () => {
      calls += 1;
      return jsonResponse({
        usage: {
          rolling: { percent: 1, resetsAt: new Date(BASE_NOW + 10_000).toISOString() },
        },
      });
    },
    now: () => now,
  });

  await service.getSnapshot();
  assert.equal(calls, 1);
  now += 10_000;
  await service.getSnapshot();
  assert.equal(calls, 2);
});

test("service maps upstream failures to stable codes", async () => {
  const cases = [
    { response: () => jsonResponse({}, 401), code: "unauthorized" },
    { response: () => jsonResponse({}, 403), code: "unauthorized" },
    { response: () => jsonResponse({}, 500), code: "upstream_error" },
    { response: () => new Response("no json", { status: 200 }), code: "bad_response" },
    { response: () => jsonResponse({}), code: "bad_response" },
  ];

  for (const item of cases) {
    const service = createUsageService({
      resolveCredential: async () => "test-key",
      fetchImpl: async () => item.response(),
      now: () => BASE_NOW,
    });
    await assert.rejects(
      service.getSnapshot(),
      (error) => error instanceof UsageError && error.code === item.code,
    );
  }
});

test("429 keeps Retry-After and network errors use network_error", async () => {
  const limited = createUsageService({
    resolveCredential: async () => "test-key",
    fetchImpl: async () => jsonResponse({}, 429, { "retry-after": "7" }),
    now: () => BASE_NOW,
  });
  await assert.rejects(
    limited.getSnapshot(),
    (error) => error.code === "rate_limited" && error.retryAfterSec === 7,
  );

  const offline = createUsageService({
    resolveCredential: async () => "test-key",
    fetchImpl: async () => {
      throw new Error("offline");
    },
    now: () => BASE_NOW,
  });
  await assert.rejects(
    offline.getSnapshot(),
    (error) => error instanceof UsageError && error.code === "network_error",
  );
});

test("timeout aborts the upstream request and reports timeout", async () => {
  const service = createUsageService({
    config: { timeoutMs: 10 },
    resolveCredential: async () => "test-key",
    fetchImpl: (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener("abort", () => {
          const error = new Error("aborted");
          error.name = "AbortError";
          reject(error);
        });
      }),
    now: () => BASE_NOW,
  });

  await assert.rejects(
    service.getSnapshot(),
    (error) => error instanceof UsageError && error.code === "timeout",
  );
});

test("missing credential never hits upstream", async () => {
  let calls = 0;
  const empty = createUsageService({
    resolveCredential: async () => "",
    fetchImpl: async () => {
      calls += 1;
      return jsonResponse(makePayload());
    },
    now: () => BASE_NOW,
  });
  await assert.rejects(
    empty.getSnapshot(),
    (error) => error instanceof UsageError && error.code === "credential_missing",
  );
  assert.equal(calls, 0);

  const broken = createUsageService({
    resolveCredential: async () => {
      throw new Error("credentials unavailable");
    },
    fetchImpl: async () => jsonResponse(makePayload()),
    now: () => BASE_NOW,
  });
  await assert.rejects(
    broken.getSnapshot(),
    (error) => error instanceof UsageError && error.code === "credential_missing",
  );
});

test("failures are not cached; the next call tries again", async () => {
  let calls = 0;
  const service = createUsageService({
    resolveCredential: async () => "test-key",
    fetchImpl: async () => {
      calls += 1;
      if (calls === 1) return jsonResponse({}, 500);
      return jsonResponse(makePayload());
    },
    now: () => BASE_NOW,
  });

  await assert.rejects(service.getSnapshot(), (error) => error.code === "upstream_error");
  const snapshot = await service.getSnapshot();
  assert.equal(snapshot.ok, true);
  assert.equal(calls, 2);
});
