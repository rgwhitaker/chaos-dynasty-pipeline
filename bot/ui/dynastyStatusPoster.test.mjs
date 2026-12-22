import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import sharp from "sharp";
import * as fontkit from "fontkit";
import path from "node:path";
import { createRequire } from "node:module";

function loadPosterModule() {
  const source = readFileSync(new URL("./dynastyStatusPoster.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText;
  const exports = {};
  const require = createRequire(import.meta.url);
  vm.runInNewContext(
    `(function(exports, require) {${compiled}\n})`,
    { Buffer, console, process },
  )(exports, (name) => {
    if (name === "node:fs") return require(name);
    if (name === "node:fs/promises") return require(name);
    if (name === "node:path") return path;
    if (name === "fontkit") return fontkit;
    if (name === "sharp") return sharp;
    throw new Error(`Unexpected dependency: ${name}`);
  });
  return exports;
}

test("status poster renders supplied WebP logos as a Discord-ready PNG", async () => {
  const poster = loadPosterModule();
  const image = await poster.renderDynastyStatusPoster({
    leagueId: 582658,
    periodDisplayName: "Week 0",
    season: 2026,
    dataVersion: 7,
    pulledAt: "2026-12-22T18:27:00.000Z",
    firstSeenAt: "2026-12-22T17:22:00.000Z",
    lastSeenAt: "2026-12-22T18:27:00.000Z",
    members: [
      {
        teamName: "Iowa",
        userName: "Alonius38",
        role: "User",
        online: true,
        ready: true,
        gameResult: "",
        opponent: "Bye",
        recruitingHours: 0,
        autoPilot: "Off",
        discordName: "Albert 🏆",
        linked: true,
      },
      {
        teamName: "Stanford",
        userName: "Dodgerblue2544",
        role: "User",
        online: false,
        ready: true,
        gameResult: "",
        opponent: "Bye",
        recruitingHours: 0,
        autoPilot: "Off",
        discordName: "afrog rice8113",
        linked: true,
      },
    ],
  });
  const metadata = await sharp(image).metadata();
  const { data: pixels, info } = await sharp(image)
    .raw()
    .toBuffer({ resolveWithObject: true });

  assert.equal(metadata.format, "png");
  assert.equal(metadata.width, 1200);
  assert.ok(metadata.height >= 330);
  assert.ok(metadata.height < 450, "two member cards share one poster row");
  assert.ok(image.length > 1000);

  let visibleHeaderPixels = 0;
  for (let y = 18; y < 55; y += 1) {
    for (let x = 25; x < 500; x += 1) {
      const offset = (y * info.width + x) * info.channels;
      if (pixels[offset] > 200 && pixels[offset + 1] > 200 && pixels[offset + 2] > 200) {
        visibleHeaderPixels += 1;
      }
    }
  }
  assert.ok(visibleHeaderPixels > 100, "poster text renders using bundled fonts without system fonts");

  let yellowLogoPixels = 0;
  for (let y = 223; y < 311; y += 1) {
    for (let x = 42; x < 130; x += 1) {
      const offset = (y * info.width + x) * info.channels;
      if (pixels[offset] > 180 && pixels[offset + 1] > 120 && pixels[offset + 2] < 80) {
        yellowLogoPixels += 1;
      }
    }
  }
  assert.ok(yellowLogoPixels > 20, "the supplied Iowa logo is composited into the poster");
});
