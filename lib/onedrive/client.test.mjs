import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function loadOnedriveClient(fetchImpl) {
  const source = readFileSync(new URL("./client.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const mod = { exports: {} };
  const context = {
    console,
    Buffer,
    URLSearchParams,
    Date,
    Math,
    Map,
    AbortSignal,
    encodeURIComponent,
    decodeURIComponent,
    fetch: fetchImpl,
  };
  context.globalThis = context;
  vm.runInNewContext(`(function(exports, require, module) {${compiled}\n})`, context)(
    mod.exports,
    (name) => { throw new Error(`Unexpected dependency: ${name}`); },
    mod,
  );
  return mod.exports;
}

const config = {
  clientId: "cid",
  clientSecret: "csec",
  tenantId: "tid",
  monitoredPath: "Xbox",
  pollIntervalMs: 60_000,
};

test("Graph calls pass an AbortSignal and 410 throws OnedriveHttpError with status 410", async () => {
  const signals = [];
  const client = loadOnedriveClient(async (url, init) => {
    signals.push({ url, signal: init?.signal });
    if (String(url).includes("/oauth2/v2.0/token")) {
      return {
        ok: true,
        status: 200,
        statusText: "OK",
        json: async () => ({ access_token: "tok", expires_in: 3600 }),
      };
    }
    return {
      ok: false,
      status: 410,
      statusText: "Gone",
      text: async () => "resyncRequired",
    };
  });

  await assert.rejects(
    () => client.fetchDelta(config, "https://graph.microsoft.com/v1.0/delta?token=old"),
    (err) => {
      assert.ok(err instanceof client.OnedriveHttpError);
      assert.equal(err.status, 410);
      return true;
    },
  );
  assert.equal(signals.length, 2);
  assert.ok(signals[0].signal instanceof AbortSignal);
  assert.ok(signals[1].signal instanceof AbortSignal);
});
