import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function loadTsModule(relativePath, mocks = {}) {
  const source = readFileSync(new URL(relativePath, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(`(function(exports, require) {${compiled}\n})`, { console, Intl, Date })(
    exports,
    (name) => {
      if (name in mocks) return mocks[name];
      throw new Error(`Unexpected import in ${relativePath}: ${name}`);
    },
  );
  return exports;
}

const weekScheduleExports = loadTsModule("../weekSchedule.ts");
const seasonLabelsExports = loadTsModule("../season/labels.ts", {
  "@/lib/weekSchedule": weekScheduleExports,
});
const coachNameExports = loadTsModule("../dynasty/coachName.ts");
const helpers = loadTsModule("./dashboardHelpers.ts", {
  "@/lib/dynasty/coachName": coachNameExports,
  "@/lib/season/labels": seasonLabelsExports,
});

test("formatInGameWeekLabel maps Preseason, Week 0, and raw API strings canonically", () => {
  assert.equal(helpers.formatInGameWeekLabel("Week 0"), "Week 0");
  assert.equal(helpers.formatInGameWeekLabel("2026 REG Wk 1"), "Week 0");
  assert.equal(helpers.formatInGameWeekLabel("2026 PRE Wk 1"), "Preseason Setup");
  assert.equal(helpers.formatInGameWeekLabel("PRE"), "Preseason Setup");
  assert.equal(helpers.formatInGameWeekLabel(""), "Preseason Setup");
  assert.equal(helpers.formatInGameWeekLabel(null), "Preseason Setup");
  assert.equal(helpers.formatInGameWeekLabel("2026 REG Wk 2"), "Week 1");
  assert.equal(helpers.formatInGameWeekLabel("2026 REG Wk 5"), "Week 4");
  assert.equal(helpers.formatInGameWeekLabel("Conference Championships"), "Conference Championships");
  assert.equal(helpers.formatInGameWeekLabel("National Championship"), "National Championship");
});

test("buildCoachPowerRows strictly excludes pc-sync-01 and resolves preferred coach names", () => {
  const rows = helpers.buildCoachPowerRows({
    members: [
      { user_id: 1, user_name: "pc-sync-01", team_key: 100, team_name: "North Dakota State", ready_to_advance: true },
      { user_id: 2, user_name: "RibFalcon", team_key: 200, team_name: "Alabama", ready_to_advance: true },
      { user_id: 3, user_name: "Dodgerblue2544", team_key: 300, team_name: "Miami", ready_to_advance: false },
      { user_id: 4, user_name: "Alonius38", team_key: 400, team_name: "Oregon", ready_to_advance: false },
    ],
    links: [
      { memberUserId: 2, teamKey: 200, displayName: "Rob", discordUserId: "d-rob" },
      { memberUserId: 3, teamKey: 300, displayName: "Grice", discordUserId: "d-grice" },
      { memberUserId: 4, teamKey: 400, displayName: "Al", discordUserId: "d-al" },
    ],
    standings: [
      { team_key: 200, name: "Alabama", conference: "SEC", overall: 92, offense: 91, defense: 94, rank: 13, record: "0-0", conference_record: "0-0", wins: 0, losses: 0, points_for: 0, points_against: 0 },
      { team_key: 300, name: "Miami", conference: "ACC", overall: 89, offense: 89, defense: 91, rank: 6, record: "0-0", conference_record: "0-0", wins: 0, losses: 0, points_for: 0, points_against: 0 },
      { team_key: 400, name: "Oregon", conference: "Big Ten", overall: 91, offense: 91, defense: 91, rank: 2, record: "0-0", conference_record: "0-0", wins: 0, losses: 0, points_for: 0, points_against: 0 },
    ],
    eloByDiscordId: new Map(),
    discordReadyMemberIds: new Set([4]),
    resolveLogoSlug: (name) => name.toLowerCase(),
  });

  assert.equal(rows.length, 3);
  assert.equal(rows.some((r) => r.teamName === "North Dakota State"), false);
  // Tied at 1500 Elo: breaks ties by AP rank (#2 Al, #6 Grice, #13 Rob)
  assert.deepEqual(rows.map((r) => r.coachName), ["Al", "Grice", "Rob"]);
  assert.deepEqual(rows.map((r) => r.readyStatus), ["discord", "not", "ready"]);
  assert.deepEqual(rows.map((r) => r.rank), [1, 2, 3]);
});

test("buildCoachPowerRows sorts by Elo first when ratings differ and marks unranked teams as undefined", () => {
  const rows = helpers.buildCoachPowerRows({
    members: [
      { user_id: 2, user_name: "RibFalcon", team_key: 200, team_name: "Alabama", ready_to_advance: true },
      { user_id: 5, user_name: "vAutoBoard", team_key: 500, team_name: "Clemson", ready_to_advance: true },
    ],
    links: [
      { memberUserId: 2, teamKey: 200, displayName: "Rob", discordUserId: "d-rob" },
      { memberUserId: 5, teamKey: 500, displayName: "Tony", discordUserId: "d-tony" },
    ],
    standings: [
      { team_key: 200, name: "Alabama", conference: "SEC", overall: 92, offense: 91, defense: 94, rank: 13, record: "1-0", conference_record: "0-0", wins: 1, losses: 0, points_for: 35, points_against: 14 },
      { team_key: 500, name: "Clemson", conference: "ACC", overall: 87, offense: 86, defense: 89, rank: 31, record: "1-0", conference_record: "0-0", wins: 1, losses: 0, points_for: 28, points_against: 24 },
    ],
    eloByDiscordId: new Map([
      ["d-rob", { rating: 1524, delta: 24 }],
      ["d-tony", { rating: 1538, delta: 38 }],
    ]),
    discordReadyMemberIds: new Set(),
  });

  assert.equal(rows[0].coachName, "Tony");
  assert.equal(rows[0].elo, 1538);
  assert.equal(rows[0].eloDelta, 38);
  assert.equal(rows[0].apRank, undefined);
  assert.equal(rows[1].coachName, "Rob");
  assert.equal(rows[1].apRank, 13);
});

test("formatEtDeadline and formatEtTimestamp format America/New_York ET and handle empty inputs", () => {
  assert.equal(helpers.formatEtDeadline(undefined), undefined);
  assert.equal(helpers.formatEtDeadline("not-a-date"), undefined);
  const deadline = helpers.formatEtDeadline("2026-12-24T05:03:12.792Z");
  assert.ok(deadline && deadline.includes("12:03 AM ET"), `Unexpected deadline: ${deadline}`);
  const tsLabel = helpers.formatEtTimestamp("2026-12-23T21:59:39Z");
  assert.ok(tsLabel && tsLabel.includes("4:59 PM ET"), `Unexpected timestamp: ${tsLabel}`);
});

test("buildDataFeedStatuses returns all 9 feeds cleanly for Preseason empty state", () => {
  const feeds = helpers.buildDataFeedStatuses({
    hasLeague: true,
    hasStandings: true,
    hasElo: true,
    hasReady: true,
    hasBlitzRoom: true,
    hasRosters: false,
    hasSchedule: false,
    hasRecruits: false,
    hasRecords: false,
  });
  assert.equal(feeds.length, 9);
  assert.equal(feeds.filter((f) => f.live).length, 5);
  assert.equal(feeds.filter((f) => !f.live).length, 4);
});
