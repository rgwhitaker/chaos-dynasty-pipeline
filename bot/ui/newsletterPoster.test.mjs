import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import * as fontkit from "fontkit";
import sharp from "sharp";
import ts from "typescript";

function loadTs(relPath, deps = {}) {
  const source = readFileSync(new URL(relPath, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const mod = { exports: {} };
  vm.runInNewContext(`(function(exports, require, module) {${compiled}\n})`, {
    console, process, Buffer, Date, Math, JSON, Map, Set, Array, Object, Number, String, Boolean, RegExp, Error, Promise,
  })(mod.exports, (name) => {
    if (name in deps) return deps[name];
    throw new Error(`Unexpected import: ${name}`);
  }, mod);
  return mod.exports;
}

const teamLogos = loadTs("./teamLogos.ts", {
  "node:fs/promises": await import("node:fs/promises"),
  "node:path": path,
  "@/bot/logger": { logWarn: () => {}, logBot: () => {}, logError: () => {} },
  "./teamLogoManifest.json": JSON.parse(readFileSync(new URL("./teamLogoManifest.json", import.meta.url), "utf8")),
  "./teamLogoData.json": JSON.parse(readFileSync(new URL("./teamLogoData.json", import.meta.url), "utf8")),
});

const { renderNewsletterPoster } = loadTs("./newsletterPoster.ts", {
  "node:fs": await import("node:fs"),
  "node:path": path,
  fontkit,
  sharp,
  "./teamLogos": teamLogos,
});

test("renders a 1200x675 PNG with logos for Ohio State, Miami, Clemson, and North Dakota State", async () => {
  const buf = await renderNewsletterPoster({
    editionBadge: "2026 · WEEK 3",
    editionKind: "weekly",
    headline: "Miami Stuns Ohio State in Chaos Classic",
    subhead: "Tony surges to #1 in Elo while Clemson hosts North Dakota State.",
    leaderCard: { label: "ELO #1", teamName: "Ohio State", coachName: "Rob", metric: "1560 ELO" },
    moverCard: { teamName: "Miami", coachName: "Tony", ratingChange: 24, rankChange: 2 },
    marqueeCard: { awayTeamName: "Clemson", homeTeamName: "North Dakota State", awayProbPct: 48, homeProbPct: 52 },
  });

  const meta = await sharp(buf).metadata();
  assert.equal(meta.format, "png");
  assert.equal(meta.width, 1200);
  assert.equal(meta.height, 675);
});

test("renders cleanly with missing cards and Season Preview mode", async () => {
  const buf = await renderNewsletterPoster({
    editionBadge: "2026 · SEASON PREVIEW",
    editionKind: "season_preview",
    headline: "The Daily Drive: 2026 Season Preview",
    subhead: "Fresh dynasty kickoff outlook across the league.",
  });

  const meta = await sharp(buf).metadata();
  assert.equal(meta.format, "png");
  assert.equal(meta.width, 1200);
  assert.equal(meta.height, 675);
});
