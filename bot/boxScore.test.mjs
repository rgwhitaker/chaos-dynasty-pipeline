import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const nodeRequire = createRequire(import.meta.url);

function loadBoxScore({ fetchImpl, env = {} }) {
  const errorsSource = readFileSync(new URL("./errors.ts", import.meta.url), "utf8");
  const errorsMod = { exports: {} };
  vm.runInNewContext(`(function(exports, require, module) {${ts.transpileModule(errorsSource, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText}\n})`, { console })(
    errorsMod.exports, () => { throw new Error("unexpected"); }, errorsMod,
  );

  const source = readFileSync(new URL("./boxScore.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const mod = { exports: {} };
  const deps = {
    "@/bot/errors": errorsMod.exports,
    "@/bot/logger": { logBot: () => {} },
    "@/bot/store/boxScoreStore": { getBoxScoreStore: () => ({}) },
    "@/lib/grok/boxScore": { generateBoxScore: async () => ({}) },
    "@/lib/video/frames": { extractVideoFrames: async () => [] },
  };
  const context = {
    console,
    Buffer,
    Number,
    AbortSignal,
    process: { env },
    fetch: fetchImpl,
  };
  vm.runInNewContext(`(function(exports, require, module) {${compiled}\n})`, context)(
    mod.exports,
    (name) => (name in deps ? deps[name] : nodeRequire(name)),
    mod,
  );
  return { boxScore: mod.exports, UserFacingError: errorsMod.exports.UserFacingError };
}

test("downloadVideo passes an AbortSignal and aborts a hanging fetch with UserFacingError", async () => {
  let receivedSignal;
  const { boxScore, UserFacingError } = loadBoxScore({
    env: { VIDEO_DOWNLOAD_TIMEOUT_MS: "25" },
    fetchImpl: (_url, init) =>
      new Promise((_resolve, reject) => {
        receivedSignal = init.signal;
        init.signal.addEventListener("abort", () => {
          reject(init.signal.reason ?? Object.assign(new Error("aborted"), { name: "TimeoutError" }));
        });
      }),
  });

  await assert.rejects(
    () => boxScore.downloadVideo("https://example.com/game.mp4", "game.mp4", "/tmp"),
    (err) => {
      assert.ok(err instanceof UserFacingError);
      assert.equal(err.message, "Downloading the video timed out. Please try again.");
      return true;
    },
  );
  assert.ok(receivedSignal instanceof AbortSignal);
  assert.equal(receivedSignal.aborted, true);
});
