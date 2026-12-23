import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import sharp from "sharp";
import * as fontkit from "fontkit";
import path from "node:path";
import { createRequire } from "node:module";

function loadPosterModule(textRuns = []) {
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
    if (name === "fontkit") return {
      ...fontkit,
      create: (...args) => {
        const font = fontkit.create(...args);
        return new Proxy(font, {
          get(target, key) {
            if (key === "layout") {
              return (text) => {
                textRuns.push(text);
                return target.layout(text);
              };
            }
            return Reflect.get(target, key, target);
          },
        });
      },
    };
    if (name === "sharp") return sharp;
    if (name === "./teamLogos") {
      const logosSource = readFileSync(new URL("./teamLogos.ts", import.meta.url), "utf8");
      const logosCompiled = ts.transpileModule(logosSource, {
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2020,
          esModuleInterop: true,
        },
      }).outputText;
      const logosExports = {};
      const manifestJson = JSON.parse(
        readFileSync(new URL("./teamLogoManifest.json", import.meta.url), "utf8"),
      );
      vm.runInNewContext(`(function(exports, require) {${logosCompiled}\n})`, {
        Buffer,
        console,
        process,
      })(logosExports, (dep) => {
        if (dep === "node:fs/promises") return require(dep);
        if (dep === "node:path") return path;
        if (dep === "./teamLogoManifest.json") return manifestJson;
        if (dep === "./teamLogoData.json") return JSON.parse(readFileSync(new URL("./teamLogoData.json", import.meta.url), "utf8"));
        if (dep === "@/bot/logger") return { logWarn: () => {} };
        throw new Error(`Unexpected teamLogos dependency: ${dep}`);
      });
      return logosExports;
    }
    throw new Error(`Unexpected dependency: ${name}`);
  });
  return exports;
}

test("status poster renders supplied WebP logos as a Discord-ready PNG", async () => {
  const textRuns = [];
  const poster = loadPosterModule(textRuns);
  const input = {
    leagueId: 582658,
    periodDisplayName: "Week 0",
    season: 2026,
    dataVersion: 7,
    pulledAt: "2026-12-22T18:27:00.000Z",
    firstSeenAt: "2026-12-22T17:22:00.000Z",
    lastSeenAt: "2026-12-22T18:27:00.000Z",
    deadline: "2026-12-24T18:27:00.000Z",
    members: [
      {
        teamName: "Iowa",
        userName: "Alonius38",
        role: "User",
        ready: true,
        declaredReady: false,
        gameResult: "",
        opponent: "Bye",
        recruitingHours: 0,
        autoPilot: "Off",
      },
      {
        teamName: "Stanford",
        userName: "Dodgerblue2544",
        role: "User",
        ready: false,
        declaredReady: true,
        gameResult: "",
        opponent: "Bye",
        recruitingHours: 0,
        autoPilot: "Off",
      },
    ],
  };
  const image = await poster.renderDynastyStatusPoster(input);
  assert.ok(textRuns.includes("Advance deadline: Thu, Dec 24, 2026, 1:27 PM EST"));
  assert.ok(textRuns.includes("Snapshot pulled Tue, Dec 22, 2026, 1:27 PM EST · API v7"));
  assert.ok(textRuns.every((text) => !text.includes("UTC")));
  assert.ok(textRuns.includes("Discord ready"));
  assert.ok(!textRuns.includes("Online") && !textRuns.includes("Offline"));
  const metadata = await sharp(image).metadata();
  const { data: pixels, info } = await sharp(image)
    .raw()
    .toBuffer({ resolveWithObject: true });

  assert.equal(metadata.format, "png");
  assert.equal(metadata.width, 1000);
  assert.ok(metadata.height >= 330);
  assert.ok(metadata.height < 450, "two member cards share one poster row");
  assert.ok(image.length > 1000);
  const withoutDeadline = await poster.renderDynastyStatusPoster({ ...input, deadline: undefined });
  assert.ok(textRuns.includes("Advance deadline: unavailable"));
  assert.notDeepEqual(image, withoutDeadline, "the deadline changes the rendered poster");
  await poster.renderDynastyStatusPoster({ ...input, deadline: "2026-07-04T18:27:00.000Z" });
  assert.ok(textRuns.includes("Advance deadline: Sat, Jul 4, 2026, 2:27 PM EDT"));
  const withOnlineFields = await poster.renderDynastyStatusPoster({
    ...input,
    members: input.members.map((member) => ({ ...member, online: true })),
  });
  assert.deepEqual(image, withOnlineFields, "online status does not affect the poster");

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

  let highlightedDeadlinePixels = 0;
  for (let y = 77; y < 112; y += 1) {
    for (let x = 34; x < 930; x += 1) {
      const offset = (y * info.width + x) * info.channels;
      if (pixels[offset] > 200 && pixels[offset + 1] > 150 && pixels[offset + 2] < 160) {
        highlightedDeadlinePixels += 1;
      }
    }
  }
  assert.ok(highlightedDeadlinePixels > 200, "the deadline is visibly highlighted");

  let yellowLogoPixels = 0;
  for (let y = 200; y < 260; y += 1) {
    for (let x = 36; x < 96; x += 1) {
      const offset = (y * info.width + x) * info.channels;
      if (pixels[offset] > 180 && pixels[offset + 1] > 120 && pixels[offset + 2] < 80) {
        yellowLogoPixels += 1;
      }
    }
  }
  assert.ok(yellowLogoPixels > 20, "the supplied Iowa logo is composited into the poster");

  for (let y = 260; y < 275; y += 1) {
    for (let x = 36; x < 96; x += 1) {
      const offset = (y * info.width + x) * info.channels;
      assert.ok(
        !(pixels[offset] > 180 && pixels[offset + 1] > 120 && pixels[offset + 2] < 80),
        "the logo stays above the card divider",
      );
    }
  }

  const fullRoster = await poster.renderDynastyStatusPoster({
    ...input,
    members: Array.from({ length: 7 }, (_, index) => input.members[index % 2]),
  });
  const fullRosterMetadata = await sharp(fullRoster).metadata();
  assert.ok(fullRosterMetadata.height <= 770, "seven members fit in a compact one-page poster");
});

test("status poster composites logos for all FBS teams including aliases and converted PNGs", async () => {
  const textRuns = [];
  const poster = loadPosterModule(textRuns);
  const makeMember = (teamName, userName) => ({
    teamName,
    userName,
    role: "User",
    ready: true,
    declaredReady: false,
    gameResult: "",
    opponent: "Bye",
    recruitingHours: 0,
    autoPilot: "Off",
  });
  const baseInput = {
    leagueId: 582658,
    periodDisplayName: "Preseason",
    season: 2027,
    dataVersion: 1,
    pulledAt: "2026-12-22T18:27:00.000Z",
    firstSeenAt: "2026-12-22T17:22:00.000Z",
    lastSeenAt: "2026-12-22T18:27:00.000Z",
    deadline: "2026-12-24T18:27:00.000Z",
  };
  const teams = [
    "Ohio State",
    "Miami",
    "Clemson",
    "Alabama",
    "North Dakota State",
    "Sacramento State",
  ];
  const knownImage = await poster.renderDynastyStatusPoster({
    ...baseInput,
    members: teams.map((team, idx) => makeMember(team, `Coach${idx + 1}`)),
  });

  // None of the 6 teams should render the 3-letter initials fallback badge.
  for (const team of teams) {
    assert.equal(
      textRuns.includes(team.slice(0, 3).toUpperCase()),
      false,
      `${team} should render its logo, not initials badge`,
    );
  }

  // Compare against a poster with an unknown team that falls back to the initials badge.
  const unknownRuns = [];
  const unknownPoster = loadPosterModule(unknownRuns);
  const unknownImage = await unknownPoster.renderDynastyStatusPoster({
    ...baseInput,
    members: [makeMember("Unknown U", "CoachX")],
  });
  assert.equal(unknownRuns.includes("UNK"), true, "unknown team falls back to initials badge");

  // Verify the first card's logo box (x=36..96, y=200..260) does not use the #26313d badge fill.
  const { data: knownPixels, info } = await sharp(knownImage).raw().toBuffer({ resolveWithObject: true });
  let badgeBgPixels = 0;
  for (let y = 200; y < 260; y += 1) {
    for (let x = 36; x < 96; x += 1) {
      const offset = (y * info.width + x) * info.channels;
      if (knownPixels[offset] === 0x26 && knownPixels[offset + 1] === 0x31 && knownPixels[offset + 2] === 0x3d) {
        badgeBgPixels += 1;
      }
    }
  }
  assert.equal(badgeBgPixels, 0, "Ohio State logo box should not contain initials badge background");
  assert.notDeepEqual(knownImage, unknownImage);
});
