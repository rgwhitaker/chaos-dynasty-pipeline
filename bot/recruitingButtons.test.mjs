import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const nodeRequire = createRequire(import.meta.url);

function transpile(url) {
  const source = readFileSync(url, "utf8");
  return ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  }).outputText;
}

function loadButtonsHarness(view) {
  const namesMod = { exports: {} };
  vm.runInNewContext(`(function(exports, require, module) {${transpile(new URL("../lib/recruiting/names.ts", import.meta.url))}\n})`, { console, Array, Object, Map, Set, Math, Number, Date })(
    namesMod.exports, () => { throw new Error("unexpected"); }, namesMod,
  );
  const newsMod = { exports: {} };
  vm.runInNewContext(`(function(exports, require, module) {${transpile(new URL("../lib/recruiting/news.ts", import.meta.url))}\n})`, { console, Array, Object, Map, Set, Math, Number, Date })(
    newsMod.exports, (name) => name === "./names" ? namesMod.exports : (() => { throw new Error(name); })(), newsMod,
  );

  const deps = {
    "discord.js": nodeRequire("discord.js"),
    "@/bot/logger": { logError: () => {} },
    "@/bot/recruiting": { getRecruitingViewData: async () => view },
    "@/bot/ui/recruitingPoster": {
      renderRecruitingClassPoster: async () => ({ attachment: Buffer.from("png"), name: "class.png" }),
      renderRecruitingCommitPoster: async () => ({ attachment: Buffer.from("png"), name: "commit.png" }),
      renderTeamRecruitingBoardPoster: async () => ({ attachment: Buffer.from("png"), name: "board.png" }),
    },
    "@/lib/recruiting/news": newsMod.exports,
  };

  const mod = { exports: {} };
  const context = { console, Buffer, Date, Math, Map, Number, Array, Object };
  context.globalThis = context;
  vm.runInNewContext(`(function(exports, require, module) {${transpile(new URL("./recruitingButtons.ts", import.meta.url))}\n})`, context)(
    mod.exports,
    (name) => {
      if (name === "@/lib/website/siteLinks") return { siteUrl: (p = "/") => "https://chaos-dynasty-pipeline-production.up.railway.app" + (p === "/" ? "" : p) };
      if (name in deps) return deps[name];
      throw new Error(`Unexpected dependency: ${name}`);
    },
    mod,
  );
  return mod.exports;
}

const makeEvents = (count) =>
  Array.from({ length: count }, (_, i) => ({
    key: `2027:5:${i}:commit:1`, kind: "commit", prospectKey: i, name: `Player ${i}`,
    position: "WR", stars: 4, nationalRank: i + 1, teamKey: 1, teamName: "Ohio State",
    isLeagueTeam: true, previousIsLeagueTeam: false, transfer: false, periodId: 5, seasonText: "2027 Wk 4",
  }));

const sampleView = {
  highlights: {
    leagueId: 42, season: 2027, classYear: 2028, periodText: "2027 Wk 4", dataVersion: 10, available: true,
    leagueStandings: [
      {
        teamKey: 1, teamName: "Ohio State", ownerName: "Rob", isLeagueTeam: true,
        rank: 5, conferenceRank: 1, conference: "Big Ten", points: 290,
        commits: { five_star: 2, four_star: 6, three_star: 2, two_star: 0, one_star: 0, total: 10 },
        nilCommitted: 400,
      },
    ],
    nationalTop: [], newEvents: [], topCommits: [], flips: [], battles: [],
    teamBoards: { 1: { teamKey: 1, commits: [], targets: [] } },
  },
  recentEvents: makeEvents(10),
  allLeagueEvents: makeEvents(10),
};

function makeInteraction(customId, messageId = "msg-1") {
  const calls = [];
  return {
    id: "int-1",
    customId,
    message: { id: messageId },
    values: ["1"],
    deferReply: async (opts) => calls.push(["deferReply", opts]),
    deferUpdate: async () => calls.push(["deferUpdate"]),
    reply: async (opts) => calls.push(["reply", opts]),
    editReply: async (opts) => calls.push(["editReply", opts]),
    followUp: async (opts) => calls.push(["followUp", opts]),
    calls,
  };
}

test("recruiting buttons ignore other prefixes, clamp pagination bounds, and rate-limit refresh", async () => {
  const mod = loadButtonsHarness(sampleView);

  const other = makeInteraction("dynasty:refresh");
  assert.equal(await mod.handleRecruitingButton(other), false);

  // Commits pagination clamps out-of-bounds page (page 99 -> page 2/2)
  const commitsOut = makeInteraction("recruiting:commits:99");
  assert.equal(await mod.handleRecruitingButton(commitsOut), true);
  assert.equal(commitsOut.calls[0][0], "deferReply");
  assert.equal(commitsOut.calls[0][1].ephemeral, true);
  assert.match(commitsOut.calls[1][1].content, /Page 2\/2/);

  // Refresh works once, then is rate-limited within 30s for the same message
  const r1 = makeInteraction("recruiting:refresh", "msg-99");
  assert.equal(await mod.handleRecruitingButton(r1), true);
  assert.equal(r1.calls[0][0], "deferUpdate");
  assert.equal(r1.calls[1][0], "editReply");
  assert.ok(Array.isArray(r1.calls[1][1].attachments), "refresh editReply must clear old attachments");
  assert.equal(r1.calls[1][1].attachments.length, 0);
  assert.equal(r1.calls[1][1].files.length, 1);

  const r2 = makeInteraction("recruiting:refresh", "msg-99");
  assert.equal(await mod.handleRecruitingButton(r2), true);
  assert.equal(r2.calls[0][0], "reply");
  assert.equal(r2.calls[0][1].ephemeral, true);
  assert.match(r2.calls[0][1].content, /Try again in/);

  // Select menu handler
  const sel = makeInteraction("recruiting:team-select");
  assert.equal(await mod.handleRecruitingSelectMenu(sel), true);
  assert.match(sel.calls[1][1].content, /Ohio State/);
});
