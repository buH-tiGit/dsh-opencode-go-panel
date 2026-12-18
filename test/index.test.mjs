import test from "node:test";
import assert from "node:assert/strict";

import { apply } from "../index.js";

function makePayload(percent = 12) {
  const resetsAt = new Date(Date.now() + 3_600_000).toISOString();
  return {
    usage: {
      rolling: { status: "ok", percent, resetsAt },
      weekly: { status: "ok", percent: 34, resetsAt },
      monthly: { status: "ok", percent: 80, resetsAt },
    },
  };
}

function makeContext(credentialValue) {
  if (arguments.length === 0) credentialValue = "test-key";
  const routes = [];
  const credentialRefs = [];
  const effects = [];

  const ctx = {
    logger: { warn() {} },
    inject(deps, callback) {
      if (deps.includes("credentials")) {
        const disposable = callback({
          credentials: {
            async resolve(ref) {
              credentialRefs.push(ref);
              if (credentialValue === null) throw new Error("not configured");
              if (credentialValue === undefined) return undefined;
              return { value: credentialValue };
            },
          },
        });
        if (typeof disposable === "function") effects.push(disposable);
      }
      if (deps.includes("webServer")) {
        callback({
          effect(fn) {
            const disposable = fn();
            effects.push(typeof disposable === "function" ? disposable : () => {});
            return disposable;
          },
          webServer: {
            register(route) {
              routes.push(route);
              return () => {
                route.disposed = true;
              };
            },
          },
        });
      }
    },
  };

  return { ctx, routes, credentialRefs, effects };
}

function makeResponse() {
  return {
    status: 0,
    headers: {},
    body: "",
    writeHead(status, headers = {}) {
      this.status = status;
      this.headers = headers;
    },
    end(body) {
      if (typeof body === "string") this.body += body;
    },
  };
}

async function invoke(route, method, path) {
  const res = makeResponse();
  await route.handler({ method, url: path }, res);
  return { status: res.status, headers: res.headers, body: res.body ? JSON.parse(res.body) : null };
}

async function withFetch(stub, callback) {
  const original = globalThis.fetch;
  globalThis.fetch = stub;
  try {
    return await callback();
  } finally {
    globalThis.fetch = original;
  }
}

test("apply registers the authenticated session-panel API route", async () => {
  const { ctx, routes, credentialRefs } = makeContext();
  let fetchCalls = 0;

  await withFetch(
    async () => {
      fetchCalls += 1;
      return new Response(JSON.stringify(makePayload()), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
    async () => {
      apply(ctx, { cacheMs: 60_000 });
      assert.equal(routes.length, 1);
      assert.equal(routes[0].kind, "prefix");
      assert.equal(routes[0].path, "/opencode-go-usage/api");
      assert.equal(routes[0].auth, "required");
      assert.equal(typeof routes[0].handler, "function");

      const first = await invoke(routes[0], "GET", "/opencode-go-usage/api/usage");
      assert.equal(first.status, 200);
      assert.equal(first.body.ok, true);
      assert.equal(first.body.usage.rolling.percent, 12);
      assert.equal(first.headers["cache-control"], "no-store");
      assert.equal(credentialRefs[0], "OPENCODE_GO_API_KEY");
      assert.equal(fetchCalls, 1);

      // same cache window: no upstream call
      const second = await invoke(routes[0], "GET", "/opencode-go-usage/api/usage");
      assert.equal(second.status, 200);
      assert.equal(fetchCalls, 1);

      // force bypasses the cache
      const forced = await invoke(routes[0], "GET", "/opencode-go-usage/api/usage?force=1");
      assert.equal(forced.status, 200);
      assert.equal(fetchCalls, 2);
    },
  );
});

test("apply rejects other methods and unknown paths", async () => {
  const { ctx, routes } = makeContext();
  apply(ctx, {});

  const post = await invoke(routes[0], "POST", "/opencode-go-usage/api/usage");
  assert.equal(post.status, 405);
  assert.equal(post.body.code, "method_not_allowed");

  const other = await invoke(routes[0], "GET", "/opencode-go-usage/api/other");
  assert.equal(other.status, 404);
  assert.equal(other.body.code, "not_found");
});

test("apply reports missing credentials with 424 and never calls upstream", async () => {
  for (const value of [undefined, null, ""]) {
    const { ctx, routes } = makeContext(value);
    let calls = 0;

    await withFetch(
      async () => {
        calls += 1;
        return new Response(JSON.stringify(makePayload()), { status: 200 });
      },
      async () => {
        apply(ctx, {});
        const result = await invoke(routes[0], "GET", "/opencode-go-usage/api/usage");
        assert.equal(result.status, 424);
        assert.equal(result.body.code, "credential_missing");
        assert.equal(calls, 0);
      },
    );
  }
});

test("apply maps an upstream 401 to an opaque 502 body", async () => {
  const { ctx, routes } = makeContext();

  await withFetch(
    async () => new Response("upstream body with detail", { status: 401 }),
    async () => {
      apply(ctx, {});
      const result = await invoke(routes[0], "GET", "/opencode-go-usage/api/usage");
      assert.equal(result.status, 502);
      assert.equal(result.body.ok, false);
      assert.equal(result.body.code, "unauthorized");
      assert.equal(JSON.stringify(result.body).includes("upstream body"), false);
    },
  );
});
