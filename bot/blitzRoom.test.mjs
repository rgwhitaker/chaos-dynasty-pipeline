import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function loadTs(relPath, deps = {}) {
  const source = readFileSync(new URL(relPath, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = { exports: {} };
  vm.runInNewContext("(function(exports, require, module) {" + compiled + "\n})", {
    console, Date, Math, JSON, Map, Set, Array, Object, Number, String, Boolean, RegExp, Error,
    Buffer, Promise, process, Intl,
  })(mod.exports, (name) => deps[name], mod);
  return mod.exports;
}

const speechTagsEarly = loadTs("../lib/blitzRoom/speechTags.ts");
const personalities = loadTs("../lib/commentary/personalities.ts");
const rotation = loadTs("../lib/commentary/rotation.ts");
const elo = loadTs("../lib/elo.ts");
const weekSchedule = loadTs("../lib/weekSchedule.ts");
const mode = loadTs("../lib/blitzRoom/mode.ts", { "@/lib/elo": elo, "@/lib/weekSchedule": weekSchedule });
const xposts = loadTs("../lib/blitzRoom/xposts.ts", {
  "@/lib/commentary/personalities": personalities,
  "@/lib/commentary/rotation": rotation,
  "./mode": mode,
});
const bible = loadTs("../lib/blitzRoom/characterBible.ts");
const disclosure = loadTs("../lib/blitzRoom/disclosure.ts");
const validateCopy = loadTs("../lib/commentary/validateCopy.ts", { "@/lib/blitzRoom/characterBible": bible });
const showNotes = loadTs("../lib/blitzRoom/showNotes.ts", {
  "../lib/blitzRoom/speechTags": speechTagsEarly,
  "@/lib/commentary/validateCopy": validateCopy,
  "./disclosure": disclosure,
});
const perms = loadTs("./permissions.ts", { "@/bot/logger": { logWarn: () => {} } });

test("Option A shared weekly #lobby X-post cap enforces 3/week normal and 4/week on Championship/Draft weeks with +1 reserved for Rumor Mill", () => {
  assert.equal(xposts.getSharedWeeklyXpostCap(4), 3);
  assert.equal(xposts.getSharedWeeklyXpostCap(17), 4);
  assert.equal(xposts.getSharedWeeklyXpostCap(21), 4);
  assert.equal(xposts.getBaseWeeklyNonRumorXpostCap(4), 2);
  assert.equal(xposts.getBaseWeeklyNonRumorXpostCap(17), 3);

  /* 1 Record Book + 1 Blitz + 1 Rumor = 3 -> 0 remaining on regular week */
  assert.equal(
    xposts.getRemainingSharedXpostSlots({
      weekIndex: 4,
      recordBookPostedCount: 1,
      blitzPostedCount: 1,
      rumorPostedCount: 1,
    }),
    0,
  );

  /* 1 Record Book + 1 Blitz = 2 -> 0 non-rumor remaining on regular week (extra slot reserved for Rumor Mill) */
  assert.equal(
    xposts.getRemainingNonRumorXpostSlots({
      weekIndex: 4,
      recordBookPostedCount: 1,
      blitzPostedCount: 1,
    }),
    0,
  );

  /* 1 Record Book + 1 Blitz + 1 Rumor = 3 -> 1 remaining on Conference Championship week */
  assert.equal(
    xposts.getRemainingSharedXpostSlots({
      weekIndex: 17,
      recordBookPostedCount: 1,
      blitzPostedCount: 1,
      rumorPostedCount: 1,
    }),
    1,
  );
});

test("Blitz X-post cooldown (3h) and post-advance quiet window (30m) block premature drops", () => {
  const now = Date.parse("2026-12-23T18:00:00Z");
  const withinCooldown = xposts.isWithinCooldownOrQuietWindow({
    nowMs: now,
    lastBlitzXpostAtMs: now - 60 * 60 * 1000,
  });
  assert.equal(withinCooldown.blocked, true);

  const withinQuiet = xposts.isWithinCooldownOrQuietWindow({
    nowMs: now,
    lastAdvanceOrEpisodeAtMs: now - 10 * 60 * 1000,
  });
  assert.equal(withinQuiet.blocked, true);

  const clear = xposts.isWithinCooldownOrQuietWindow({
    nowMs: now,
    lastBlitzXpostAtMs: now - 4 * 60 * 60 * 1000,
    lastAdvanceOrEpisodeAtMs: now - 45 * 60 * 1000,
  });
  assert.equal(clear.blocked, false);
});

test("Transcript pagination splits long transcripts cleanly under Discord's 2000-char limit", () => {
  const longText = Array.from({ length: 40 }, (_, i) => "**Big Moe:** Turn " + i + " talking about Alabama and Oregon in Week 3.").join("\n\n");
  const pages = showNotes.paginateTranscript(longText, 500);
  assert.ok(pages.length > 2);
  for (const page of pages) {
    assert.ok(page.length <= 500);
  }
});

test("Commissioner role check fails closed when DISCORD_COMMISSIONER_ROLE_ID is unset", () => {
  const fakeMember = { roles: { cache: { has: (id) => id === "role-1" } } };
  assert.equal(perms.hasCommissionerRole(fakeMember, { commissionerRoleId: undefined }), false);
  assert.equal(perms.hasCommissionerRole(fakeMember, { commissionerRoleId: "role-1" }), true);
  assert.equal(perms.hasCommissionerRole(fakeMember, { commissionerRoleId: "role-other" }), false);
});

test("InMemoryBlitzRoomStore idempotent enqueue, claim, dry-run exclusion from archive, and pilot dry-run disk save", async () => {
  const storeMod = loadTs("./store/blitzRoomStore.ts", {
    "node:crypto": { randomUUID },
    "@/lib/supabase/service": { hasSupabaseServiceCredentials: () => false, getSupabaseServiceClient: () => null },
  });
  const store = new storeMod.InMemoryBlitzRoomStore();

  const first = await store.enqueueEpisode({
    dynastyId: "default",
    episodeKey: "2026:0:4:regular",
    seasonYear: 2026,
    stageIndex: 0,
    weekIndex: 4,
    episodeType: "regular",
    weekLabel: "Week 3",
  });
  const dup = await store.enqueueEpisode({
    dynastyId: "default",
    episodeKey: "2026:0:4:regular",
    seasonYear: 2026,
    stageIndex: 0,
    weekIndex: 4,
    episodeType: "regular",
    weekLabel: "Week 3",
  });
  assert.equal(first, true);
  assert.equal(dup, false);

  const claim1 = await store.claimNextEpisode("default", "tok-1");
  const claim2 = await store.claimNextEpisode("default", "tok-2");
  assert.ok(claim1);
  assert.equal(claim2, null);

  /* Dry-run pilot row is never returned by listDeliveredEpisodes */
  await store.enqueueEpisode({
    dynastyId: "default",
    episodeKey: "2026:pilot:dry:abc123",
    seasonYear: 2026,
    stageIndex: 0,
    weekIndex: 0,
    episodeType: "preseason_pilot",
    isDryRun: true,
    weekLabel: "Preseason",
    status: "delivered",
  });
  const delivered = await store.listDeliveredEpisodes();
  assert.equal(delivered.length, 0);

  const tempDir = await mkdtemp(join(tmpdir(), "blitz-dry-check-"));
  try {
    const outPath = join(tempDir, "pilot.mp3");
    const uploaded = await store.uploadEpisodeAudio("pilot/dry-run/test.mp3", Buffer.from("ID3test"));
    assert.ok(uploaded.publicUrl.includes("pilot/dry-run/test.mp3"));
    const buf = store.uploadedFiles.get("pilot/dry-run/test.mp3");
    assert.equal(buf.toString(), "ID3test");
    await rm(outPath, { force: true });
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});
