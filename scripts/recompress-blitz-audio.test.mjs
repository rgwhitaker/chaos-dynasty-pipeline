import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

test("recompress script defaults to a dry run that lists the plan and exits", () => {
  const source = readFileSync(new URL("./recompress-blitz-audio.mjs", import.meta.url), "utf8");
  assert.match(source, /dryRun: !argv.includes\("apply"\) \|\| argv.includes\("dry-run"\)/);
  assert.match(source, /if \(opts.dryRun\) return;/);
  assert.match(source, /mode: opts.dryRun \? "dry-run" : "apply"/);
});
