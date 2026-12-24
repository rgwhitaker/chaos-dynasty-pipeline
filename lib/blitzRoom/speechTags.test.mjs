import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function loadSpeechTags() {
  const fileUrl = new URL("./speechTags.ts", import.meta.url);
  const source = readFileSync(fileUrl, "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const mod = { exports: {} };
  vm.runInNewContext(outputText, {
    module: mod,
    exports: mod.exports,
  });
  return mod.exports;
}

test("prepareTextForTts rewrites JPATT and JPATT possessive to Jay Pat for TTS only", () => {
  const { prepareTextForTts, stripAllSpeechTags } = loadSpeechTags();
  const line = "JPATT [chuckle] has JPATT's offense rolling while JPATT’s defense holds strong.";

  assert.equal(
    prepareTextForTts(line, "xai"),
    "Jay Pat [chuckle] has Jay Pat's offense rolling while Jay Pat’s defense holds strong.",
  );
  assert.equal(
    prepareTextForTts(line, "elevenlabs"),
    "Jay Pat has Jay Pat's offense rolling while Jay Pat’s defense holds strong.",
  );
  assert.equal(
    stripAllSpeechTags(line),
    "JPATT has JPATT's offense rolling while JPATT’s defense holds strong.",
  );
});

test("prepareTextForTts respects word boundaries when rewriting JPATT", () => {
  const { prepareTextForTts } = loadSpeechTags();
  assert.equal(
    prepareTextForTts("JPATT beats JPATTON and AJPATT.", "xai"),
    "Jay Pat beats JPATTON and AJPATT.",
  );
});

test("prepareTextForTts rewrites JPATT case-insensitively while stripAllSpeechTags preserves JPATT", () => {
  const { prepareTextForTts, stripAllSpeechTags } = loadSpeechTags();
  assert.equal(prepareTextForTts("JPATT, jpatt, JPatT, JPATT's, and JPATT’s", "xai"), "Jay Pat, Jay Pat, Jay Pat, Jay Pat's, and Jay Pat’s");
  assert.equal(stripAllSpeechTags("[laugh] JPATT leads Texas."), "JPATT leads Texas.");
});
