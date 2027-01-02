const aiUsageMeteringStub = {
  meteredFetch: async (_usage, _info, send) => send(),
  withMeteredStream: async (_usage, _info, run) => run({ capture() {}, fail() {} }),
  withAiUsageScope: (_scope, fn) => fn(),
};
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function loadGrokClient({ fetchImpl, env = {}, setTimeoutImpl } = {}) {
  const source = readFileSync(new URL("./client.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const mod = { exports: {} };
  const context = {
    console,
    Buffer,
    URL,
    Date,
    Math,
    Set,
    Number,
    AbortSignal, Array, Object, Error, TypeError, Promise,
    process: { env: { XAI_API_KEY: "test-key", ...env } },
    fetch: fetchImpl,
    setTimeout: setTimeoutImpl ?? ((fn) => { fn(); return 0; }),
  };
  vm.runInNewContext(`(function(exports, require, module) {${compiled}\n})`, context)(
    mod.exports,
    (name) => { if (name === "@/lib/ai/metering") return aiUsageMeteringStub; throw new Error(`Unexpected dependency: ${name}`); },
    mod,
  );
  return mod.exports;
}

function makeResp(status, body, headers = {}) {
  const headerMap = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? "OK" : "ERR",
    headers: { get: (k) => headerMap.get(k.toLowerCase()) ?? null },
    text: async () => typeof body === "string" ? body : JSON.stringify(body),
    json: async () => typeof body === "string" ? JSON.parse(body) : body,
  };
}

test("request carries an abort signal and succeeds on 200", async () => {
  let seenSignal;
  const client = loadGrokClient({
    fetchImpl: async (_url, init) => {
      seenSignal = init.signal;
      return makeResp(200, { choices: [{ message: { content: "hello" } }] });
    },
  });
  const out = await client.generateNarrative({ feature: "discord_chat" }, "hi");
  assert.equal(out, "hello");
  assert.ok(seenSignal instanceof AbortSignal);
});

test("429 then 200 succeeds after one retry; 503 twice then 200 succeeds; three 500s throw", async () => {
  let calls = 0;
  const client429 = loadGrokClient({
    fetchImpl: async () => {
      calls++;
      if (calls === 1) return makeResp(429, "rate limited");
      return makeResp(200, { choices: [{ message: { content: "ok-429" } }] });
    },
  });
  assert.equal(await client429.generateNarrative({ feature: "discord_chat" }, "p"), "ok-429");
  assert.equal(calls, 2);

  calls = 0;
  const client503 = loadGrokClient({
    fetchImpl: async () => {
      calls++;
      if (calls <= 2) return makeResp(503, "busy");
      return makeResp(200, { choices: [{ message: { content: "ok-503" } }] });
    },
  });
  assert.equal(await client503.generateNarrative({ feature: "discord_chat" }, "p"), "ok-503");
  assert.equal(calls, 3);

  calls = 0;
  const client500 = loadGrokClient({
    fetchImpl: async () => {
      calls++;
      return makeResp(500, "boom");
    },
  });
  await assert.rejects(() => client500.generateNarrative({ feature: "discord_chat" }, "p"), /Grok API error \(500 ERR\): boom/);
  assert.equal(calls, 3);
});

test("400, 401, and 404 are not retried", async () => {
  for (const status of [400, 401, 404]) {
    let calls = 0;
    const client = loadGrokClient({
      fetchImpl: async () => {
        calls++;
        return makeResp(status, "bad");
      },
    });
    await assert.rejects(() => client.generateNarrative({ feature: "discord_chat" }, "p"), new RegExp(`Grok API error \\(${status}`));
    assert.equal(calls, 1);
  }
});

test("Retry-After: 1 is respected and Retry-After: 120 is not retried", async () => {
  const delays = [];
  let calls = 0;
  const client1 = loadGrokClient({
    setTimeoutImpl: (fn, ms) => {
      delays.push(ms);
      fn();
      return 0;
    },
    fetchImpl: async () => {
      calls++;
      if (calls === 1) return makeResp(429, "slow down", { "Retry-After": "1" });
      return makeResp(200, { choices: [{ message: { content: "after-1" } }] });
    },
  });
  assert.equal(await client1.generateNarrative({ feature: "discord_chat" }, "p"), "after-1");
  assert.equal(calls, 2);
  assert.deepEqual(delays, [1000]);

  calls = 0;
  const client120 = loadGrokClient({
    fetchImpl: async () => {
      calls++;
      return makeResp(429, "too long", { "Retry-After": "120" });
    },
  });
  await assert.rejects(() => client120.generateNarrative({ feature: "discord_chat" }, "p"), /Grok API error \(429/);
  assert.equal(calls, 1);
});

test("timeout rejects with the timeout message", async () => {
  const client = loadGrokClient({
    env: { GROK_TEXT_TIMEOUT_MS: "25" },
    fetchImpl: async () => {
      const err = new Error("timed out");
      err.name = "TimeoutError";
      throw err;
    },
  });
  await assert.rejects(
    () => client.generateNarrative({ feature: "discord_chat" }, "p"),
    /Grok API request timed out after 25ms/,
  );
});
