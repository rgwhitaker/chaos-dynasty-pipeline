import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import vm from "node:vm";
import ts from "typescript";
import sharp from "sharp";

function loadTs(relPath, deps = {}) {
  const fullUrl = new URL(relPath, import.meta.url);
  const localRequire = createRequire(fullUrl);
  const source = readFileSync(fullUrl, "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const mod = { exports: {} };
  vm.runInNewContext(
    "(function(exports, require, module) {" + compiled + "\n})",
    { console, process, Buffer, Intl, Date, URL, Set, Map, Math },
  )(mod.exports, (name) => (name in deps ? deps[name] : localRequire(name)), mod);
  return mod.exports;
}

const validateCopy = loadTs("../../lib/commentary/validateCopy.ts", {
  "@/lib/blitzRoom/characterBible": loadTs("../../lib/blitzRoom/characterBible.ts"),
});
const personalities = loadTs("../../lib/commentary/personalities.ts");
const card = loadTs("./commentaryCard.ts", {
  "@/lib/commentary/validateCopy": validateCopy,
});

const rumorInput = {
  personality: personalities.getCommentaryPersonalityById("paul_finebaum"),
  headerPill: "CHAOS RUMOR MILL  \u00b7  RECRUITING BUZZ",
  timestampLabel: "Dec 26, 9:35 AM EST",
  copyText:
    "Sources tell me: 4-star ATH Khalid Hood is hearing doubts inside his camp about whether that program can contend soon at Clemson under Tony. Tennessee is lurking.",
  comparisonLeft: "4-star ATH Khalid Hood",
  comparisonRight: "Clemson (Tony)",
  weekLabel: "Week 1",
};

test("commentary card SVG draws text as bundled font outlines, never SVG text or font families", () => {
  const svg = card.buildCommentaryCardSvg(rumorInput);
  assert.equal(/<text[\s>]/.test(svg), false, "card SVG must not use <text>, which needs system fonts");
  assert.equal(/font-family/i.test(svg), false, "card SVG must not reference font families");
  assert.equal(/@font-face/i.test(svg), false);
  assert.ok((svg.match(/<path /g) || []).length > 150, "card SVG should contain glyph outline paths");
});

test("every bot image renderer avoids SVG text and system font families", () => {
  const dir = new URL("./", import.meta.url);
  const files = readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
  const offenders = [];
  for (const file of files) {
    const source = readFileSync(new URL(file, dir), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, "");
    if (/<text[\s>]/.test(source) || /font-family\s*=/.test(source)) offenders.push(file);
  }
  assert.deepEqual(offenders, [], "these renderers rely on fonts that production may not have: " + offenders.join(", "));
});

test("commentary card renders readable text with no system fonts installed", async () => {
  const dir = mkdtempSync(join(tmpdir(), "commentary-card-nofonts-"));
  const conf = join(dir, "fonts.conf");
  writeFileSync(
    conf,
    '<?xml version="1.0"?>\n<!DOCTYPE fontconfig SYSTEM "fonts.dtd">\n<fontconfig><cachedir>' +
      join(dir, "cache") +
      "</cachedir></fontconfig>\n",
  );
  const withFonts = await card.renderCommentaryCardPng(rumorInput);
  const child = spawnSync(process.execPath, [new URL(import.meta.url).pathname], {
    env: { ...process.env, COMMENTARY_CARD_RENDER_CHILD: join(dir, "child.png"), FONTCONFIG_FILE: conf },
    encoding: "utf8",
  });
  assert.equal(child.status, 0, child.stderr);
  const withoutFonts = readFileSync(join(dir, "child.png"));
  const a = await sharp(withFonts).raw().toBuffer();
  const b = await sharp(withoutFonts).raw().toBuffer();
  assert.ok(a.equals(b), "card pixels changed when system fonts were unavailable");

  // Text must actually be drawn: count light pixels in the body copy band.
  const { data, info } = await sharp(withoutFonts).greyscale().raw().toBuffer({ resolveWithObject: true });
  let light = 0;
  for (let y = 200; y < 380; y++) {
    for (let x = 50; x < 930; x++) {
      if (data[y * info.width + x] > 170) light++;
    }
  }
  assert.ok(light > 1500, "expected body text pixels, found " + light);
});

test("commentary card drops emoji and replaces disallowed dashes instead of drawing boxes", () => {
  const svg = card.buildCommentaryCardSvg({
    ...rumorInput,
    copyText: "Big win \ud83d\udd25 for Clemson \u2014 huge \u00e9 statement",
  });
  const plain = card.buildCommentaryCardSvg({
    ...rumorInput,
    copyText: "Big win for Clemson, huge \u00e9 statement",
  });
  assert.equal(svg, plain);
});

if (process.env.COMMENTARY_CARD_RENDER_CHILD) {
  const png = await card.renderCommentaryCardPng(rumorInput);
  writeFileSync(process.env.COMMENTARY_CARD_RENDER_CHILD, png);
  process.exit(0);
}
