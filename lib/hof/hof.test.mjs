import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function loadTs(relPath, mocks = {}) {
  const source = readFileSync(new URL(relPath, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(`(function(exports, require) {${compiled}\n})`, {
    console,
    Date,
    Math,
    Number,
    String,
    Array,
    Map,
    Set,
    Object,
    Error,
    process: { env: {} },
  })(exports, (name) => {
    if (name in mocks) return mocks[name];
    throw new Error(`Unexpected import: ${name}`);
  });
  return exports;
}

const criteriaMod = loadTs("./criteria.ts");
const storeMod = loadTs("./store.ts", {
  "@/lib/supabase/service": {
    getSupabaseServiceClient: () => { throw new Error("unused"); },
    hasSupabaseServiceCredentials: () => false,
  },
});

test("evaluateSeasonHallOfFameProposals nominates all deterministic criteria accurately", () => {
  const proposals = criteriaMod.evaluateSeasonHallOfFameProposals({
    gameVersion: "CFB 27",
    dynastyId: "default",
    seasonYear: 2026,
    coaches: [
      {
        coachId: "c-rob",
        displayName: "Rob",
        avatarUrl: null,
        schoolName: "Alabama",
        schoolSlug: "alabama",
        seasonWins: 14,
        seasonLosses: 1,
        careerWins: 26,
        isNationalChampion: true,
        championResult: "35-28 vs Oregon",
        weeksAtEloOne: 7,
        totalSeasonWeeks: 12,
        peakElo: 1665,
        recordBookCount: 4,
        recordHighlights: ["Longest PvP Win Streak: 8"],
      },
      {
        coachId: "c-al",
        displayName: "Al",
        avatarUrl: null,
        schoolName: "Oregon",
        schoolSlug: "oregon",
        seasonWins: 9,
        seasonLosses: 4,
        careerWins: 9,
        isNationalChampion: false,
        weeksAtEloOne: 2,
        totalSeasonWeeks: 12,
        peakElo: 1580,
        recordBookCount: 2,
      },
    ],
  });

  const keys = proposals.map((p) => `${p.coachId}:${p.criterionKey}`).sort();
  assert.deepEqual(Array.from(keys), [
    "c-rob:career_milestone",
    "c-rob:elo_reign",
    "c-rob:national_champion",
    "c-rob:record_book_legend",
    "c-rob:season_wins_leader",
  ]);
  /* Al met none of the thresholds (9 wins < 10, 2 records < 3, 2 weeks < 6, peak 1580 < 1650) */
  assert.equal(proposals.some((p) => p.coachId === "c-al"), false);
});

test("Hall of Fame approval gate never auto-publishes and enforces Commissioner review", async () => {
  const store = new storeMod.InMemoryHallOfFameStore();
  const proposals = criteriaMod.evaluateSeasonHallOfFameProposals({
    gameVersion: "CFB 27",
    dynastyId: "default",
    seasonYear: 2026,
    coaches: [
      {
        coachId: "c-tony",
        displayName: "Tony",
        avatarUrl: null,
        schoolName: "Clemson",
        schoolSlug: "clemson",
        seasonWins: 12,
        seasonLosses: 2,
        careerWins: 12,
        isNationalChampion: true,
        weeksAtEloOne: 3,
        totalSeasonWeeks: 12,
        peakElo: 1610,
        recordBookCount: 1,
      },
    ],
  });

  const first = await store.queueAutoProposals(proposals);
  assert.equal(first.inserted, 2);
  assert.equal(first.skipped, 0);

  /* Idempotency on retry */
  const second = await store.queueAutoProposals(proposals);
  assert.equal(second.inserted, 0);
  assert.equal(second.skipped, 2);

  /* Nothing auto-published */
  assert.equal((await store.listInductees({ status: "approved" })).length, 0);
  const pending = await store.listInductees({ status: "pending" });
  assert.equal(pending.length, 2);

  /* Commissioner approves one and rejects the other */
  const approved = await store.reviewProposal({
    id: pending[0].id,
    decision: "approved",
    reviewerDiscordId: "223514170543308800",
    citation: "Dominant inaugural season title run.",
  });
  assert.equal(approved.status, "approved");
  assert.equal(approved.reviewedByDiscordId, "223514170543308800");

  await store.reviewProposal({
    id: pending[1].id,
    decision: "rejected",
    reviewerDiscordId: "223514170543308800",
  });

  assert.equal((await store.listInductees({ status: "approved" })).length, 1);
  assert.equal((await store.listInductees({ status: "rejected" })).length, 1);
  assert.equal((await store.listInductees({ status: "pending" })).length, 0);
});

test("Commissioner manual induction requires a written citation and publishes immediately", async () => {
  const store = new storeMod.InMemoryHallOfFameStore();
  await assert.rejects(
    () =>
      store.createManualInduction({
        coachId: "c-derek",
        gameVersion: "CFB 27",
        yearsLabel: "2026",
        schools: [{ name: "Georgia", slug: "georgia" }],
        headline: "Legendary Run",
        achievements: ["13-0 regular season"],
        citation: "too short",
        snapshotAvatarUrl: null,
        snapshotDisplayName: "Derek",
        commissionerDiscordId: "223514170543308800",
      }),
    /at least 10 characters/,
  );

  const plaque = await store.createManualInduction({
    coachId: "c-derek",
    gameVersion: "CFB 27",
    yearsLabel: "2026",
    schools: [{ name: "Georgia", slug: "georgia" }],
    headline: "Inaugural Defensive Juggernaut",
    achievements: ["Allowed 9.4 PPG in conference play"],
    citation: "Inducted by Commissioner Rob for shutting down the entire league in Season 1.",
    snapshotAvatarUrl: null,
    snapshotDisplayName: "Derek",
    commissionerDiscordId: "223514170543308800",
  });

  assert.equal(plaque.status, "approved");
  assert.equal(plaque.source, "commissioner_manual");
  assert.equal((await store.listInductees({ status: "approved" })).length, 1);
});
