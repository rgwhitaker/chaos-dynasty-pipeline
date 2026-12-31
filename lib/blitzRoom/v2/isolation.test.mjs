import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createTsLoader } from "./testLoader.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const loader = createTsLoader();
const { readBlitzScriptEngine, isBlitzV2Enabled } = loader.load(join(REPO_ROOT, "lib/blitzRoom/v2/engineFlag.ts"));

function walkFiles(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry === ".next" || entry === ".git") continue;
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) walkFiles(full, out);
    else out.push(full);
  }
  return out;
}

test("1. Flag parsing: only exact v2 selects v2", () => {
  assert.equal(readBlitzScriptEngine({}), "v1");
  assert.equal(readBlitzScriptEngine({ BLITZ_SCRIPT_ENGINE: "v1" }), "v1");
  assert.equal(readBlitzScriptEngine({ BLITZ_SCRIPT_ENGINE: "v2" }), "v2");
  assert.equal(readBlitzScriptEngine({ BLITZ_SCRIPT_ENGINE: "V2" }), "v1");
  assert.equal(readBlitzScriptEngine({ BLITZ_SCRIPT_ENGINE: "garbage" }), "v1");
  assert.equal(isBlitzV2Enabled({ BLITZ_SCRIPT_ENGINE: "v2" }), true);
  assert.equal(isBlitzV2Enabled({ BLITZ_SCRIPT_ENGINE: "v1" }), false);
});

test("2. v1 prompt snapshot hashes match origin/main baseline on packet5.json", () => {
  const scriptPrompt = loader.load(join(REPO_ROOT, "lib/blitzRoom/scriptPrompt.ts"));
  const packet = JSON.parse(readFileSync(new URL("./fixtures/packet5.json", import.meta.url), "utf8"));
  const fallbackOutline = scriptPrompt.buildFallbackBlitzOutline(packet);
  const sha = (s) => createHash("sha256").update(s).digest("hex");

  assert.equal(
    sha(scriptPrompt.buildBlitzOutlineSystemPrompt(packet)),
    "2b6234d06f16448eeca02ca85d04826ef74318e26e158cbf7963ee6dc70c03e4",
  );
  assert.equal(
    sha(scriptPrompt.buildBlitzOutlineUserPrompt(packet)),
    "4a9e52be50cfc7aad3d934bf5cab5826764b8ab978233ffe3e69de1abc512098",
  );
  assert.equal(
    sha(scriptPrompt.buildBlitzScriptSystemPrompt(packet)),
    "e34b7245bf58a86cc4628d49b55a88ca738725ac5b586819ffbb6e69d558be05",
  );
  assert.equal(
    sha(scriptPrompt.buildBlitzScriptUserPrompt(packet, undefined, null, fallbackOutline)),
    "3ba750b6b34745b9a0e0ca42a490454793f5b28ce32047f34e1bb20030db04fa",
  );
});

test("3. Static import isolation: no live module statically imports lib/blitzRoom/v2; only bot/blitzRoom.ts dynamically imports v2/live", () => {
  const roots = ["bot", "app", "components", "lib"];
  const v2Dir = join(REPO_ROOT, "lib", "blitzRoom", "v2");
  const blitzRoomFile = join(REPO_ROOT, "bot", "blitzRoom.ts");
  const offenders = [];

  for (const r of roots) {
    const dir = join(REPO_ROOT, r);
    for (const file of walkFiles(dir)) {
      if (file.startsWith(v2Dir)) continue;
      if (!/\.(?:ts|tsx|js|mjs|cjs)$/.test(file)) continue;
      const content = readFileSync(file, "utf8");
      if (/scripts\/blitz-offline/.test(content)) {
        offenders.push(file);
        continue;
      }
      if (/blitzRoom\/v2/.test(content)) {
        if (file === blitzRoomFile) {
          if (/^\s*import\s+.*blitzRoom\/v2/m.test(content)) {
            offenders.push(file + " (static import)");
          }
        } else {
          offenders.push(file);
        }
      }
    }
  }
  assert.deepEqual(offenders, []);
});

test("4. bot/scheduler.ts does not reference BLITZ_SCRIPT_ENGINE and bot/blitzRoom.ts gates v2 strictly on === v2", () => {
  const sched = readFileSync(join(REPO_ROOT, "bot/scheduler.ts"), "utf8");
  assert.equal(sched.includes("BLITZ_SCRIPT_ENGINE"), false, "bot/scheduler.ts must not reference BLITZ_SCRIPT_ENGINE");
  const blitz = readFileSync(join(REPO_ROOT, "bot/blitzRoom.ts"), "utf8");
  assert.match(blitz, /BLITZ_SCRIPT_ENGINE\?\.trim\(\)\s*===\s*"v2"/);
});

test("8. v2 modules never call buildLivePacketForEpisode, runPilotDryRun, delivery, or memory extraction", () => {
  const v2Dir = join(REPO_ROOT, "lib", "blitzRoom", "v2");
  const forbidden = [
    "buildLivePacketForEpisode",
    "runPilotDryRun",
    "deliverBlitzEpisode",
    "extractAndStoreEpisodeMemory",
    "uploadEpisodeAudio",
    "discord.js",
  ];
  for (const file of walkFiles(v2Dir)) {
    if (!file.endsWith(".ts")) continue;
    const content = readFileSync(file, "utf8");
    for (const sym of forbidden) {
      assert.equal(content.includes(sym), false, file + " must not reference " + sym);
    }
  }
});

test("35. Dash scan: zero double hyphens, em dashes, or en dashes in all v2 files, briefs, fixtures, and CLI", () => {
  const v2Dir = join(REPO_ROOT, "lib", "blitzRoom", "v2");
  const files = [
    ...walkFiles(v2Dir),
    join(REPO_ROOT, "scripts", "blitz-offline.mjs"),
    join(REPO_ROOT, "scripts", "blitz-offline.test.mjs"),
  ];
  const bad = [];
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    if (
      text.includes("-" + "-") ||
      text.includes(String.fromCharCode(0x2014)) ||
      text.includes(String.fromCharCode(0x2013))
    ) {
      bad.push(file);
    }
  }
  assert.deepEqual(bad, []);
});
