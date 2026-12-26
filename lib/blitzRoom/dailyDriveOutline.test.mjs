import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function loadTs(relPath, deps = {}) {
  const source = readFileSync(new URL(relPath, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = { exports: {} };
  vm.runInNewContext(`(function(exports, require, module) {${compiled}\n})`, {
    console, process, Date, Math, JSON, Map, Set, Array, Object, Number, String, Boolean, RegExp, Error, Promise, setTimeout, clearTimeout,
  })(mod.exports, (name) => {
    if (name in deps) return deps[name];
    throw new Error(`Unexpected import: ${name}`);
  }, mod);
  return mod.exports;
}

const outlineMod = loadTs("./dailyDriveOutline.ts");
const waitMod = loadTs("./dailyDriveWait.ts");

const edition = {
  leagueId: 5659488,
  season: 2026,
  periodId: 4340,
  status: "published",
  headline: "Clemson Grabs Dramatic Week 0 Victory",
  packet: {
    leagueId: 5659488,
    season: 2026,
    periodId: 4340,
    editionLabel: "Week 1",
    teams: [{ teamName: "Clemson", ownerName: "Tony" }, { teamName: "Oregon", ownerName: "Al" }],
    results: {
      games: [],
      upsets: [],
      userVsCpu: [{
        weekLabel: "Week 0",
        away: { team: { teamName: "Georgia Southern", ownerName: "CPU" }, score: 43 },
        home: { team: { teamName: "Clemson", ownerName: "Tony" }, score: 49 },
      }],
    },
    standouts: [{ source: "heisman", playerName: "Jeremiah Smith", position: "WR", teamName: "Ohio State", statLine: "", heismanRank: 1 }],
    recruiting: { markdown: "### Recruiting Trail\n- #1 Oregon (Al): 20.0 pts" },
    records: { markdown: "**New Marks This Week**\n\u2022 **15-Spot Poll Upset** by Tony (Clemson)" },
    rumors: [{ headline: "Questions growing around Khalid Hood and Clemson", recruitName: "Khalid Hood", subjectTeamName: "Clemson", subjectCoachName: "Tony", rivalTeamName: "Tennessee" }],
    slate: {
      games: [{ gameKey: 1, away: { teamName: "Clemson", ownerName: "Tony" }, home: { teamName: "LSU", ownerName: "CPU" } }],
      marquee: { gameKey: 1, away: { teamName: "Clemson", ownerName: "Tony" }, home: { teamName: "LSU", ownerName: "CPU" } },
    },
    storylines: [{ text: "Clemson (Tony) beat Georgia Southern 49 to 43 in Week 0." }],
  },
  editorial: {
    headline: "Clemson Grabs Dramatic Week 0 Victory",
    sections: { results: "Clemson beat Georgia Southern 49 to 43 in Week 0." },
  },
};

function basePacket() {
  return {
    allowedNames: ["Clemson", "Tony"],
    allowedNumbers: ["0", "1", "2"],
    agenda: {
      version: 1,
      moment: "week1_everyone_back",
      phase: "regular",
      weekIndex: 2,
      weekLabel: "Week 1",
      source: "template",
      segments: [
        { id: "s1", segment: "cold_open", topic: "cold_open", lead: "moe", brief: "Cold open.", requiredMatchupIds: [], requiredComparisonIds: [], requiredInputs: [], devLookup: false, optional: false },
        { id: "s2", segment: "rounds", topic: "week_slate", lead: "ice", brief: "Slate.", requiredMatchupIds: ["a"], requiredComparisonIds: [], requiredInputs: [], devLookup: false, optional: false },
        { id: "s3", segment: "rounds", topic: "lookahead_scout", lead: "moe", brief: "Scout.", requiredMatchupIds: ["b"], requiredComparisonIds: ["c"], requiredInputs: [], devLookup: true, optional: false },
        { id: "s4", segment: "vinny", topic: "vinny_board", lead: "vinny", brief: "Vinny board.", requiredMatchupIds: [], requiredComparisonIds: [], requiredInputs: [], devLookup: false, optional: false },
        { id: "s5", segment: "close", topic: "close", lead: "moe", brief: "Close.", requiredMatchupIds: [], requiredComparisonIds: [], requiredInputs: [], devLookup: false, optional: false },
      ],
    },
  };
}

test("outline maps Daily Drive sections in edition order", () => {
  const outline = outlineMod.buildDailyDriveOutline(edition);
  assert.equal(outline.sections.map((s) => s.id).join(","), ["results", "standouts", "recruiting", "rumors", "records", "slate", "storylines"].join(","));
  assert.equal(outline.headline, "Clemson Grabs Dramatic Week 0 Victory");
  assert.equal(outline.path, "/newsletter/2026/4340");
  const results = outline.sections.find((s) => s.id === "results").facts.join(" ");
  assert.match(results, /Georgia Southern \(CPU\) 43 at Clemson \(Tony\) 49/);
  const slate = outline.sections.find((s) => s.id === "slate").facts.join(" ");
  assert.match(slate, /Spotlight game: Clemson \(Tony\) at LSU \(CPU\)/);
  assert.ok(outline.names.includes("Khalid Hood"));
  assert.ok(outline.names.includes("Jeremiah Smith"));
  assert.ok(outline.names.includes("Tennessee"));
  assert.ok(outline.numbers.includes("49"));
  assert.ok(outline.numbers.includes("43"));
  assert.ok(outline.numbers.includes("20.0"));
  assert.ok(outline.numbers.includes("20"));
  assert.ok(outline.numbers.includes("15"));
});

test("outline folds into cold open, rounds and close, and leaves Vinny untouched", () => {
  const packet = basePacket();
  const outline = outlineMod.buildDailyDriveOutline(edition);
  const merged = outlineMod.applyDailyDriveOutline(packet, outline);
  const segs = merged.agenda.segments;
  assert.equal(segs.map((s) => s.id).join(","), ["s1", "s2", "s3", "s4", "s5"].join(","));
  assert.equal(segs.map((s) => s.topic).join(","), packet.agenda.segments.map((s) => s.topic).join(","));
  assert.match(segs[0].brief, /Daily Drive outline/);
  assert.match(segs[0].brief, /Results and upsets/);
  assert.match(segs[1].brief, /Standouts/);
  assert.match(segs[2].brief, /Rumor Mill highlights/);
  assert.match(segs[2].brief, /Next slate and Game of the Week/);
  assert.equal(segs[3].brief, "Vinny board.");
  assert.match(segs[4].brief, /storylines/);
  assert.equal(segs[2].requiredComparisonIds.join(","), "c");
  assert.equal(merged.dailyDriveOutline.periodId, 4340);
  assert.equal(packet.agenda.segments[0].brief, "Cold open.");
});

test("grounding merge adds edition names and numbers without dropping existing ones", () => {
  const packet = basePacket();
  const merged = outlineMod.applyDailyDriveOutline(packet, outlineMod.buildDailyDriveOutline(edition));
  for (const n of ["Clemson", "Tony", "Khalid Hood", "Jeremiah Smith", "Georgia Southern"]) assert.ok(merged.allowedNames.includes(n), n);
  for (const n of ["0", "1", "2", "49", "43", "20.0"]) assert.ok(merged.allowedNumbers.includes(n), n);
});

test("missing outline leaves the packet unchanged", () => {
  const packet = basePacket();
  assert.equal(outlineMod.applyDailyDriveOutline(packet, null), packet);
});

test("outline text strips dashes", () => {
  const cleaned = outlineMod.cleanOutlineText("Clemson \u2014 Tony " + "-" + "- win 4-star");
  assert.ok(!cleaned.includes("\u2014"));
  assert.ok(!cleaned.includes("\x2d\x2d"));
  assert.equal(outlineMod.cleanOutlineText("Poll-Rank four-star"), "Poll Rank four star");
});

function clock() {
  let t = 0;
  return {
    now: () => t,
    sleep: async (ms) => { t += ms; },
    advance: (ms) => { t += ms; },
  };
}

test("wait picks up an already published edition immediately", async () => {
  waitMod.resetDailyDriveRunsForTests();
  const c = clock();
  const res = await waitMod.waitForDailyDriveEdition({
    key: "1:2026:1",
    loadEdition: async () => ({ status: "published" }),
    now: c.now,
    sleep: c.sleep,
  });
  assert.equal(res.outcome, "published");
  assert.equal(res.waitedMs, 0);
});

test("wait holds while the edition is generating, then returns it once published", async () => {
  waitMod.resetDailyDriveRunsForTests();
  const c = clock();
  let calls = 0;
  waitMod.markDailyDriveRun("1:2026:2", "running", 0);
  const res = await waitMod.waitForDailyDriveEdition({
    key: "1:2026:2",
    loadEdition: async () => (++calls < 4 ? { status: "generating" } : { status: "published" }),
    timeoutMs: 600000,
    pollMs: 5000,
    now: c.now,
    sleep: c.sleep,
  });
  assert.equal(res.outcome, "published");
  assert.equal(res.waitedMs, 15000);
});

test("wait times out after the bounded wait and falls back", async () => {
  waitMod.resetDailyDriveRunsForTests();
  const c = clock();
  waitMod.markDailyDriveRun("1:2026:3", "running", 0);
  const res = await waitMod.waitForDailyDriveEdition({
    key: "1:2026:3",
    loadEdition: async () => ({ status: "generating" }),
    timeoutMs: 600000,
    pollMs: 5000,
    now: c.now,
    sleep: c.sleep,
  });
  assert.equal(res.outcome, "timeout");
  assert.ok(res.waitedMs >= 600000 && res.waitedMs < 610000);
});

test("failed edition falls back immediately", async () => {
  waitMod.resetDailyDriveRunsForTests();
  const c = clock();
  const res = await waitMod.waitForDailyDriveEdition({
    key: "1:2026:4",
    loadEdition: async () => ({ status: "failed" }),
    now: c.now,
    sleep: c.sleep,
  });
  assert.equal(res.outcome, "failed");
  assert.equal(res.waitedMs, 0);
});

test("skipped edition falls back after the short grace, not the full wait", async () => {
  waitMod.resetDailyDriveRunsForTests();
  const c = clock();
  waitMod.markDailyDriveRun("1:2026:5", "running", 0);
  const res = await waitMod.waitForDailyDriveEdition({
    key: "1:2026:5",
    loadEdition: async () => {
      waitMod.markDailyDriveRun("1:2026:5", "skipped", c.now());
      return undefined;
    },
    timeoutMs: 600000,
    graceMs: 20000,
    pollMs: 5000,
    now: c.now,
    sleep: c.sleep,
  });
  assert.equal(res.outcome, "skipped");
});

test("no edition and no run falls back after grace", async () => {
  waitMod.resetDailyDriveRunsForTests();
  const c = clock();
  const res = await waitMod.waitForDailyDriveEdition({
    key: "1:2026:6",
    loadEdition: async () => undefined,
    timeoutMs: 600000,
    graceMs: 20000,
    pollMs: 5000,
    now: c.now,
    sleep: c.sleep,
  });
  assert.equal(res.outcome, "not_started");
  assert.ok(res.waitedMs <= 25000);
});

test("settle records published, failed, generating and skipped", () => {
  waitMod.resetDailyDriveRunsForTests();
  assert.equal(waitMod.settleDailyDriveRun("a", { status: "published" }), "published");
  assert.equal(waitMod.settleDailyDriveRun("b", { status: "failed" }), "failed");
  assert.equal(waitMod.settleDailyDriveRun("c", { status: "generating" }), "running");
  assert.equal(waitMod.settleDailyDriveRun("d", undefined), "skipped");
});

test("run order: gate starts Daily Drive after rumors, and Blitz applies the outline before the quality gate", () => {
  const gate = readFileSync(new URL("../../bot/syncGate.ts", import.meta.url), "utf8");
  const rumorAt = gate.indexOf("Rumor Mill generation on gate release failed");
  const driveAt = gate.indexOf("markDailyDriveRun(driveRunKey, \"running\")");
  const dispatchAt = gate.indexOf("dispatchDue(client)");
  assert.ok(rumorAt > 0 && driveAt > rumorAt, "Daily Drive starts after the Rumor Mill");
  assert.ok(dispatchAt > driveAt, "Blitz dispatch happens after the Daily Drive starts");
  assert.match(gate, /void import\("@\/bot\/newsletter"\)/);

  const blitz = readFileSync(new URL("../../bot/blitzRoom.ts", import.meta.url), "utf8");
  const outlineAt = blitz.indexOf("applyDailyDriveOutlineForEpisode(episode, packet)");
  const gateAt = blitz.indexOf("runScriptWithQualityGate({");
  assert.ok(outlineAt > 0 && gateAt > outlineAt, "outline is applied before the quality gate");
});
