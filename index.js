/**
 * Host half of dsh-opencode-go-panel.
 *
 * Talks to the OpenCode Go usage endpoint with the API key resolved through
 * DSH's credentials seam, then serves a compact same-origin JSON snapshot
 * for the session-panel section. The key never leaves this process.
 */

import {
  createUsageService,
  normalizeConfig,
  statusForError,
  UsageError,
} from "./lib/usage.js";

export const name = "opencode-go-panel";

const ROUTE_PREFIX = "/opencode-go-usage/api";
const ROUTE_PATH = `${ROUTE_PREFIX}/usage`;

function sendJson(res, status, payload, extraHeaders = {}) {
  const encoded = JSON.stringify(payload);
  const headers = {
    "cache-control": "no-store",
    "content-type": "application/json; charset=utf-8",
    "content-length": String(Buffer.byteLength(encoded)),
    ...extraHeaders,
  };
  res.writeHead(status, headers);
  res.end(encoded);
}

export function apply(ctx, rawConfig = {}) {
  const config = normalizeConfig(rawConfig);
  let credentials = null;

  ctx.inject(["credentials"], (scoped) => {
    credentials = scoped.credentials ?? null;
    return () => {
      credentials = null;
    };
  });

  const service = createUsageService({
    config,
    resolveCredential: async () => {
      if (!credentials || typeof credentials.resolve !== "function") {
        throw new UsageError("credential_missing");
      }
      let resolved;
      try {
        resolved = await credentials.resolve(config.credentialRef);
      } catch {
        throw new UsageError("credential_missing");
      }
      const value = resolved && typeof resolved === "object" ? resolved.value : resolved;
      if (typeof value !== "string" || value.length === 0) {
        throw new UsageError("credential_missing");
      }
      return value;
    },
  });

  const handler = async (req, res) => {
    let url;
    try {
      url = new URL(req.url ?? "/", "http://opencode-go-panel.local");
    } catch {
      sendJson(res, 400, { ok: false, code: "bad_request" });
      return;
    }

    if (url.pathname !== ROUTE_PATH) {
      sendJson(res, 404, { ok: false, code: "not_found" });
      return;
    }
    if (req.method !== "GET") {
      sendJson(res, 405, { ok: false, code: "method_not_allowed" }, { allow: "GET" });
      return;
    }

    try {
      const snapshot = await service.getSnapshot(url.searchParams.get("force") === "1");
      sendJson(res, 200, snapshot);
    } catch (error) {
      const code = error instanceof UsageError ? error.code : "unknown";
      const status = statusForError(code);
      const headers = {};
      if (code === "rate_limited" && Number.isFinite(error?.retryAfterSec)) {
        headers["retry-after"] = String(error.retryAfterSec);
      }
      try {
        ctx.logger?.warn?.(`opencode-go-panel: usage request failed (${code})`);
      } catch {
        /* logging must never break the request */
      }
      sendJson(
        res,
        status,
        {
          ok: false,
          code,
          ...(Number.isFinite(error?.retryAfterSec) ? { retryAfterSec: error.retryAfterSec } : {}),
        },
        headers,
      );
    }
  };

  ctx.inject(["webServer"], (webCtx) => {
    webCtx.effect(
      () =>
        webCtx.webServer.register({
          kind: "prefix",
          path: ROUTE_PREFIX,
          auth: "required",
          handler,
        }),
      "opencode-go-panel: usage route",
    );
  });
}
