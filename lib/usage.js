/**
 * Pure helpers for the OpenCode Go usage section.
 *
 * Deliberately free of Cordis / DSH imports so everything here can be
 * exercised with `node --test`.
 */

export const WINDOW_KEYS = ["rolling", "weekly", "monthly"];

export const DEFAULT_CONFIG = Object.freeze({
  credentialRef: "OPENCODE_GO_API_KEY",
  apiBaseUrl: "https://opencode.ai/zen/go/v1",
  cacheMs: 60_000,
  timeoutMs: 10_000,
});

const CREDENTIAL_REF = /^[A-Za-z_][A-Za-z0-9_]*$/;

const STATUS_BY_ERROR = Object.freeze({
  credential_missing: 424,
  unauthorized: 502,
  rate_limited: 429,
  upstream_error: 502,
  network_error: 504,
  timeout: 504,
  bad_response: 502,
});

export class UsageError extends Error {
  constructor(code, options = {}) {
    super(code);
    this.name = "UsageError";
    this.code = code;
    if (Number.isFinite(options.retryAfterSec)) {
      this.retryAfterSec = options.retryAfterSec;
    }
  }
}

export function normalizeConfig(raw) {
  const config = { ...DEFAULT_CONFIG };
  if (!raw || typeof raw !== "object") return config;

  if (typeof raw.credentialRef === "string" && CREDENTIAL_REF.test(raw.credentialRef.trim())) {
    config.credentialRef = raw.credentialRef.trim();
  }
  if (typeof raw.apiBaseUrl === "string" && raw.apiBaseUrl.trim()) {
    config.apiBaseUrl = raw.apiBaseUrl.trim().replace(/\/+$/, "");
  }
  if (typeof raw.cacheMs === "number" && Number.isFinite(raw.cacheMs) && raw.cacheMs >= 1000) {
    config.cacheMs = raw.cacheMs;
  }
  if (typeof raw.timeoutMs === "number" && Number.isFinite(raw.timeoutMs) && raw.timeoutMs >= 1) {
    config.timeoutMs = raw.timeoutMs;
  }
  return config;
}

/**
 * Project the official `{ usage: { rolling, weekly, monthly } }` payload.
 *
 * Each window only carries what the panel renders: status, used percent
 * (0-100, one decimal) and the reset timestamp. A missing or malformed
 * window is skipped instead of breaking the whole response.
 *
 * @returns Record<string, {status: string, percent: number, resetsAt: string | null}> | null
 */
export function projectUsage(payload) {
  const usage = payload && typeof payload === "object" ? payload.usage : null;
  if (!usage || typeof usage !== "object") return null;

  const out = {};
  for (const key of WINDOW_KEYS) {
    const entry = usage[key];
    if (!entry || typeof entry !== "object") continue;

    const rawPercent = entry.percent;
    if (typeof rawPercent !== "number" || !Number.isFinite(rawPercent)) continue;

    const percent = Math.min(100, Math.max(0, Math.round(rawPercent * 10) / 10));
    const resetsAt =
      typeof entry.resetsAt === "string" && Number.isFinite(Date.parse(entry.resetsAt))
        ? entry.resetsAt
        : null;

    out[key] = {
      status: typeof entry.status === "string" && entry.status ? entry.status : "unknown",
      percent,
      resetsAt,
    };
  }

  return Object.keys(out).length > 0 ? out : null;
}

/**
 * A success is reused for `cacheMs`, unless one of its windows is already
 * past its reset instant (then the next read asks upstream again).
 */
export function isCacheFresh(snapshot, now, cacheMs) {
  if (!snapshot || typeof snapshot !== "object") return false;
  const fetched = Date.parse(snapshot.fetchedAt);
  if (!Number.isFinite(fetched) || now - fetched >= cacheMs) return false;

  for (const window of Object.values(snapshot.usage ?? {})) {
    if (!window || typeof window.resetsAt !== "string") continue;
    const reset = Date.parse(window.resetsAt);
    if (Number.isFinite(reset) && reset <= now) return false;
  }
  return true;
}

export function statusForError(code) {
  return STATUS_BY_ERROR[code] ?? 500;
}

/**
 * Per-plugin-instance usage service: fetch through an injected fetch
 * implementation, cache the last success for cacheMs, coalesce concurrent
 * upstream calls and never cache failures.
 *
 * @param {{
 *   config?: unknown,
 *   resolveCredential?: () => Promise<string | undefined | null | {value?: string}>,
 *   fetchImpl?: typeof fetch,
 *   now?: () => number,
 * }} options
 */
export function createUsageService(options = {}) {
  const config = normalizeConfig(options.config);
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => Date.now());
  const resolveCredential = options.resolveCredential ?? (async () => "");

  let cache = null;
  let pending = null;

  async function fetchUsage(apiKey) {
    const controller = new AbortController();
    let timedOut = false;
    const requestHeaders = {
      accept: "application/json",
      authorization: `Bearer ${apiKey}`,
    };
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, config.timeoutMs);

    try {
      let response;
      try {
        response = await fetchImpl(`${config.apiBaseUrl}/usage`, {
          cache: "no-store",
          method: "GET",
          headers: requestHeaders,
          signal: controller.signal,
        });
      } catch (error) {
        if (timedOut || error?.name === "AbortError" || error?.name === "TimeoutError") {
          throw new UsageError("timeout");
        }
        throw new UsageError("network_error");
      }

      if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
          throw new UsageError("unauthorized");
        }
        if (response.status === 429) {
          const header =
            typeof response.headers?.get === "function" ? response.headers.get("retry-after") : null;
          const seconds = header !== null && /^\d+$/.test(header.trim()) ? Number(header.trim()) : undefined;
          throw new UsageError("rate_limited", { retryAfterSec: seconds });
        }
        throw new UsageError("upstream_error");
      }

      let payload;
      try {
        payload = await response.json();
      } catch {
        throw new UsageError("bad_response");
      }

      const usage = projectUsage(payload);
      if (!usage) throw new UsageError("bad_response");
      return usage;
    } finally {
      clearTimeout(timer);
    }
  }

  async function loadSnapshot() {
    let resolved;
    try {
      resolved = await resolveCredential();
    } catch {
      resolved = undefined;
    }
    const apiKey =
      resolved && typeof resolved === "object" ? resolved.value : resolved;
    if (typeof apiKey !== "string" || apiKey.length === 0) {
      throw new UsageError("credential_missing");
    }

    const usage = await fetchUsage(apiKey.trim());
    return { ok: true, fetchedAt: new Date(now()).toISOString(), usage };
  }

  async function getSnapshot(force = false) {
    const at = now();
    if (!force && cache && isCacheFresh(cache.snapshot, at, config.cacheMs)) {
      return cache.snapshot;
    }
    if (pending) return pending;

    pending = (async () => {
      try {
        const snapshot = await loadSnapshot();
        cache = { snapshot, at: now() };
        return snapshot;
      } finally {
        pending = null;
      }
    })();

    return pending;
  }

  return { config, getSnapshot, fetchUsage };
}
