import assert from "node:assert/strict";
import test from "node:test";
import { parseOfflineCliArgs, validateOfflineCliOptions } from "./blitz-offline.mjs";

test("6. CLI parses options and refuses out inside repo or BLITZ_SCRIPT_ENGINE=v1", () => {
  const parsed = parseOfflineCliArgs([
    "-mode",
    "week",
    "-week",
    "5",
    "-out",
    "/workspace/blitz-redesign-review/",
    "-no-audio",
  ]);
  assert.equal(parsed.mode, "week");
  assert.equal(parsed.week, 5);
  assert.equal(parsed.noAudio, true);

  const valid = validateOfflineCliOptions(parsed, {}, "/workspace/chaos-dynasty-pipeline");
  assert.equal(valid.episodeDir, "/workspace/blitz-redesign-review/week5-redo");

  assert.throws(
    () => validateOfflineCliOptions({ ...parsed, out: "/workspace/chaos-dynasty-pipeline/tmp-out" }, {}, "/workspace/chaos-dynasty-pipeline"),
    /Refusing to write offline output inside the repository/,
  );

  assert.throws(
    () => validateOfflineCliOptions(parsed, { BLITZ_SCRIPT_ENGINE: "v1" }, "/workspace/chaos-dynasty-pipeline"),
    /explicitly set to v1/,
  );

  assert.throws(
    () => validateOfflineCliOptions({ ...parsed, mode: "week", week: 4 }, {}, "/workspace/chaos-dynasty-pipeline"),
    /week must be 5/,
  );
});
