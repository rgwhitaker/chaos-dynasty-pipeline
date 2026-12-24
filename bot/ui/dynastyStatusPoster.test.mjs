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
    if (name === "@/lib/season/labels") {
      const wsSrc = readFileSync(new URL("../../lib/weekSchedule.ts", import.meta.url), "utf8");
      const wsMod = { exports: {} };
      vm.runInThisContext(`(function(exports, require, module) {${ts.transpileModule(wsSrc, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText}\n})`)(wsMod.exports, () => {}, wsMod);
      const lblSrc = readFileSync(new URL("../../lib/season/labels.ts", import.meta.url), "utf8");
      const lblMod = { exports: {} };
      vm.runInThisContext(`(function(exports, require, module) {${ts.transpileModule(lblSrc, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText}\n})`)(lblMod.exports, (d) => d === "@/lib/weekSchedule" ? wsMod.exports : {}, lblMod);
      return lblMod.exports;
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
  assert.ok(textRuns.includes("Thu, Dec 24 \u00b7 1:27 PM EST"));
  assert.ok(textRuns.some((text) => text.startsWith("Snapshot pulled Tue, Dec 22, 2026, 1:27 PM EST · API v7")));
  assert.ok(textRuns.every((text) => !text.includes("UTC")));
  assert.ok(textRuns.includes("DISCORD READY"));
  assert.ok(!textRuns.includes("Online") && !textRuns.includes("Offline"));
  const metadata = await sharp(image).metadata();
  const { data: pixels, info } = await sharp(image)
    .raw()
    .toBuffer({ resolveWithObject: true });

  assert.equal(metadata.format, "png");
  assert.equal(metadata.width, 1200);
  assert.ok(metadata.height >= 330);
  assert.ok(metadata.height < 700, "two coaches (featured slot plus one grid card) stay compact");
  assert.ok(image.length > 1000);
  const withoutDeadline = await poster.renderDynastyStatusPoster({ ...input, deadline: undefined });
  assert.ok(textRuns.includes("Not set"));
  assert.notDeepEqual(image, withoutDeadline, "the deadline changes the rendered poster");
  await poster.renderDynastyStatusPoster({ ...input, deadline: "2026-07-04T18:27:00.000Z" });
  assert.ok(textRuns.includes("Sat, Jul 4 \u00b7 2:27 PM EDT"));
  const withOnlineFields = await poster.renderDynastyStatusPoster({
    ...input,
    members: input.members.map((member) => ({ ...member, online: true })),
  });
  assert.deepEqual(image, withOnlineFields, "online status does not affect the poster");

  let visibleHeaderPixels = 0;
  // The big white in-game week label in the hero.
  for (let y = 60; y < 116; y += 1) {
    for (let x = 40; x < 560; x += 1) {
      const offset = (y * info.width + x) * info.channels;
      if (pixels[offset] > 200 && pixels[offset + 1] > 200 && pixels[offset + 2] > 200) {
        visibleHeaderPixels += 1;
      }
    }
  }
  assert.ok(visibleHeaderPixels > 100, "poster text renders using bundled fonts without system fonts");

  let highlightedDeadlinePixels = 0;
  // Gold deadline text inside the hero deadline box (y 172 to 272).
  for (let y = 215; y < 258; y += 1) {
    for (let x = 60; x < 560; x += 1) {
      const offset = (y * info.width + x) * info.channels;
      if (pixels[offset] > 200 && pixels[offset + 1] > 150 && pixels[offset + 2] < 160) {
        highlightedDeadlinePixels += 1;
      }
    }
  }
  assert.ok(highlightedDeadlinePixels > 200, "the deadline is visibly highlighted");

  let yellowLogoPixels = 0;
  for (let y = 386; y < 454; y += 1) {
    for (let x = 210; x < 278; x += 1) {
      const offset = (y * info.width + x) * info.channels;
      if (pixels[offset] > 180 && pixels[offset + 1] > 120 && pixels[offset + 2] < 80) {
        yellowLogoPixels += 1;
      }
    }
  }
  assert.ok(yellowLogoPixels > 20, "the supplied Iowa logo is composited into the poster");

  // Below the featured card (ends at 472) is the grid row, which has no Iowa logo.
  for (let y = 476; y < 484; y += 1) {
    for (let x = 210; x < 278; x += 1) {
      const offset = (y * info.width + x) * info.channels;
      assert.ok(
        !(pixels[offset] > 180 && pixels[offset + 1] > 120 && pixels[offset + 2] < 80),
        "the featured logo stays inside the featured card",
      );
    }
  }

  const fullRoster = await poster.renderDynastyStatusPoster({
    ...input,
    members: Array.from({ length: 7 }, (_, index) => input.members[index % 2]),
  });
  const fullRosterMetadata = await sharp(fullRoster).metadata();
  assert.ok(fullRosterMetadata.height <= 860, "seven members fit in a compact one-page poster");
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
  assert.equal(unknownRuns.includes("UU"), true, "unknown team falls back to initials badge");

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

function makeStatusMember(index, overrides = {}) {
  return {
    teamName: `Team ${index}`,
    userName: `Coach ${index}`,
    role: "User",
    ready: false,
    declaredReady: false,
    gameResult: "",
    opponent: "",
    recruitingHours: 0,
    autoPilot: "Off",
    elo: 1500,
    eloPosition: index,
    apRank: index <= 25 ? index : undefined,
    overall: 95 - index,
    ...overrides,
  };
}

const statusBaseInput = {
  leagueId: 582658,
  periodDisplayName: "Preseason",
  season: 2026,
  dataVersion: 7,
  pulledAt: "2026-12-23T18:27:00.000Z",
  firstSeenAt: "2026-12-22T17:22:00.000Z",
  lastSeenAt: "2026-12-23T18:27:00.000Z",
  weekIndex: 0,
  dynastyName: "Chaos Two",
};

test("status card renders all 7+ Elo-ranked coaches with per-coach ready badges and a ready summary", async () => {
  const textRuns = [];
  const poster = loadPosterModule(textRuns);
  const members = Array.from({ length: 8 }, (_, i) => makeStatusMember(i + 1, {
    ready: i % 3 === 0,
    declaredReady: i === 1,
  }));
  const image = await poster.renderDynastyStatusPoster({
    ...statusBaseInput,
    deadline: "2026-12-26T01:00:00.000Z",
    readyCount: 4,
    coachCount: 8,
    members,
  });
  for (let pos = 1; pos <= 8; pos += 1) {
    assert.ok(textRuns.includes(`ELO #${pos}`), `ELO #${pos} is rendered (no truncation)`);
    assert.ok(textRuns.includes(`Team ${pos}`), `Team ${pos} is rendered`);
  }
  assert.ok(textRuns.includes("READY"));
  assert.ok(textRuns.includes("DISCORD READY"));
  assert.ok(textRuns.includes("NOT READY"));
  assert.ok(textRuns.includes("4 / 8 READY"));
  assert.ok(textRuns.includes("4 waiting \u00b7 1 Discord ready"));
  assert.ok(textRuns.includes("SORTED BY ELO \u00b7 AP RANK \u00b7 TEAM OVR \u00b7 ELO RATING"));
  const metadata = await sharp(image).metadata();
  assert.equal(metadata.width, 1200);
  // Featured slot plus three grid rows for 8 coaches.
  assert.ok(metadata.height > 860, "8 coaches expand the card instead of being cut off");
});

test("status card shows the active deadline and the commissioner DEADLINE PAUSED state", async () => {
  const textRuns = [];
  const poster = loadPosterModule(textRuns);
  const members = Array.from({ length: 7 }, (_, i) => makeStatusMember(i + 1));
  await poster.renderDynastyStatusPoster({
    ...statusBaseInput,
    deadline: "2026-12-26T01:00:00.000Z",
    readyCount: 0,
    coachCount: 7,
    members,
  });
  assert.ok(textRuns.includes("PRESEASON SETUP ENDS"));
  assert.ok(textRuns.includes("Fri, Dec 25 \u00b7 8:00 PM EST"));
  assert.ok(!textRuns.includes("DEADLINE PAUSED"));

  const pausedRuns = [];
  const pausedPoster = loadPosterModule(pausedRuns);
  await pausedPoster.renderDynastyStatusPoster({
    ...statusBaseInput,
    deadline: "2026-12-26T01:00:00.000Z",
    deadlinePaused: true,
    readyCount: 0,
    coachCount: 7,
    members,
  });
  assert.ok(pausedRuns.includes("DEADLINE PAUSED"));
  assert.ok(pausedRuns.includes("Clock held by commissioner"));
  assert.ok(!pausedRuns.includes("Fri, Dec 25 \u00b7 8:00 PM EST"));

  const commissionerRuns = [];
  await loadPosterModule(commissionerRuns).renderDynastyStatusPoster({
    ...statusBaseInput,
    periodDisplayName: "Week 3",
    weekIndex: 4,
    deadline: "2026-12-26T01:00:00.000Z",
    deadlineByCommissioner: true,
    members,
  });
  assert.ok(commissionerRuns.includes("GAME WEEK ENDS \u00b7 SET BY COMMISSIONER"));
});

test("status card mirrors the in-game week label and never renders dashes", async () => {
  const textRuns = [];
  const poster = loadPosterModule(textRuns);
  await poster.renderDynastyStatusPoster({
    ...statusBaseInput,
    periodDisplayName: "2026 PRE Wk 1",
    deadline: "2026-12-26T01:00:00.000Z",
    members: Array.from({ length: 7 }, (_, i) => makeStatusMember(i + 1)),
  });
  assert.ok(textRuns.includes("PRESEASON SETUP"));
  assert.ok(!textRuns.some((text) => /PRE Wk/i.test(text)));
  assert.ok(textRuns.includes("PRESEASON SETUP ENDS"));
  for (const text of textRuns) {
    assert.ok(!text.includes("-" + "-"), `no double hyphen in "${text}"`);
    assert.ok(!text.includes("\u2014"), `no em dash in "${text}"`);
  }
  assert.equal(poster.toInGameWeekLabel("2026 PRE Wk 1"), "Preseason Setup");
  assert.equal(poster.toInGameWeekLabel("Preseason"), "Preseason Setup");

  const source = readFileSync(new URL("./dynastyStatusPoster.ts", import.meta.url), "utf8");
  const membersSource = readFileSync(new URL("./dynastyMembers.ts", import.meta.url), "utf8");
  for (const file of [source, membersSource]) {
    assert.ok(!file.includes("-" + "-"), "source has no double hyphen");
    assert.ok(!file.includes("\u2014"), "source has no em dash");
  }
});
