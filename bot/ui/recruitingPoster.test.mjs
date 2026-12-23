import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const nodeRequire = createRequire(import.meta.url);
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function loadPosterModule() {
  const teamLogosSource = readFileSync(new URL("./teamLogos.ts", import.meta.url), "utf8");
  const teamLogosCompiled = ts.transpileModule(teamLogosSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  }).outputText;
  const teamLogosMod = { exports: {} };
  const logoData = JSON.parse(readFileSync(new URL("./teamLogoData.json", import.meta.url), "utf8"));
  const manifestData = JSON.parse(readFileSync(new URL("./teamLogoManifest.json", import.meta.url), "utf8"));
  vm.runInNewContext(`(function(exports, require, module) {${teamLogosCompiled}\n})`, { console, Buffer, process })(
    teamLogosMod.exports,
    (name) => {
      if (name === "@/bot/logger") return { logWarn: () => {} };
      if (name === "./teamLogoData.json") return logoData;
      if (name === "./teamLogoManifest.json") return manifestData;
      return nodeRequire(name);
    },
    teamLogosMod,
  );

  const posterSource = readFileSync(new URL("./recruitingPoster.ts", import.meta.url), "utf8");
  const posterCompiled = ts.transpileModule(posterSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  }).outputText;
  const posterMod = { exports: {} };
  vm.runInNewContext(`(function(exports, require, module) {${posterCompiled}\n})`, { console, Buffer, process })(
    posterMod.exports,
    (name) => {
      if (name === "./teamLogos") return teamLogosMod.exports;
      return nodeRequire(name);
    },
    posterMod,
  );
  return posterMod.exports;
}

const posterMod = loadPosterModule();

const sampleHighlights = {
  leagueId: 42,
  season: 2027,
  classYear: 2028,
  periodText: "2027 Wk 4",
  dataVersion: 10,
  available: true,
  leagueStandings: [
    {
      teamKey: 1, teamName: "Ohio State", ownerName: "Rob", isLeagueTeam: true,
      rank: 4, conferenceRank: 1, conference: "Big Ten", points: 298.4,
      commits: { five_star: 2, four_star: 8, three_star: 3, two_star: 0, one_star: 0, total: 13 },
      nilCommitted: 450, rankDelta: 2,
    },
    {
      teamKey: 2, teamName: "Unknown Tech State", ownerName: "Pat", isLeagueTeam: true,
      rank: 35, conferenceRank: 5, conference: "Ind", points: 170.2,
      commits: { five_star: 0, four_star: 2, three_star: 9, two_star: 1, one_star: 0, total: 12 },
      nilCommitted: 120, rankDelta: -3,
    },
  ],
  nationalTop: [
    {
      teamKey: 99, teamName: "Georgia", isLeagueTeam: false,
      rank: 1, conferenceRank: 1, conference: "SEC", points: 325.0,
      commits: { five_star: 4, four_star: 10, three_star: 3, two_star: 0, one_star: 0, total: 17 },
      nilCommitted: 500,
    },
  ],
  newEvents: [
    {
      key: "2027:5:100:commit:1", kind: "flip", prospectKey: 100, name: "Marcus Vance",
      position: "QB", stars: 5, nationalRank: 3, teamKey: 1, teamName: "Ohio State",
      previousTeamName: "Unknown Tech State", isLeagueTeam: true, previousIsLeagueTeam: true,
      transfer: false, periodId: 5, seasonText: "2027 Wk 4",
    },
  ],
  topCommits: [],
  flips: [],
  battles: [],
  teamBoards: {
    1: {
      teamKey: 1,
      commits: [
        { prospect_key: 100, name: "Marcus Vance", position: "QB", stars: 5, national_rank: 3, stage: "Committed", committed: true, signed: false, transfer: false },
      ],
      targets: [
        { prospect_key: 101, name: "Devon Brooks", position: "WR", stars: 5, national_rank: 7, stage: "Battle", committed: false, signed: false, transfer: false },
      ],
    },
    2: { teamKey: 2, commits: [], targets: [] },
  },
};

test("all three recruiting posters render valid PNGs including unknown-team initials fallback", async () => {
  const classPoster = await posterMod.renderRecruitingClassPoster(sampleHighlights);
  assert.ok(Buffer.isBuffer(classPoster.attachment));
  assert.deepEqual(classPoster.attachment.subarray(0, 8), PNG_SIG);

  const commitPoster = await posterMod.renderRecruitingCommitPoster(
    sampleHighlights,
    sampleHighlights.newEvents,
  );
  assert.ok(Buffer.isBuffer(commitPoster.attachment));
  assert.deepEqual(commitPoster.attachment.subarray(0, 8), PNG_SIG);

  const boardKnown = await posterMod.renderTeamRecruitingBoardPoster(sampleHighlights, 1);
  assert.deepEqual(boardKnown.attachment.subarray(0, 8), PNG_SIG);

  const boardUnknown = await posterMod.renderTeamRecruitingBoardPoster(sampleHighlights, 2);
  assert.deepEqual(boardUnknown.attachment.subarray(0, 8), PNG_SIG);
});
