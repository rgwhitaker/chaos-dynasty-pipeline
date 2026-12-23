import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function transpile(url) {
  const source = readFileSync(url, "utf8");
  return ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  }).outputText;
}

function loadChatHarness({ approved = true, view = undefined, throwErr = false } = {}) {
  const namesMod = { exports: {} };
  vm.runInNewContext(`(function(exports, require, module) {${transpile(new URL("../lib/recruiting/names.ts", import.meta.url))}\n})`, { console, Array, Object, Map, Set, Math, Number, Date })(
    namesMod.exports, () => { throw new Error("unexpected"); }, namesMod,
  );
  const newsMod = { exports: {} };
  vm.runInNewContext(`(function(exports, require, module) {${transpile(new URL("../lib/recruiting/news.ts", import.meta.url))}\n})`, { console, Array, Object, Map, Set, Math, Number, Date })(
    newsMod.exports, (name) => name === "./names" ? namesMod.exports : (() => { throw new Error(name); })(), newsMod,
  );

  const errors = [];
  const deps = {
    "@/bot/logger": { logError: (...args) => errors.push(args) },
    "@/bot/memory": { approvedMemoryChannels: () => approved ? ["chan-1"] : [] },
    "@/bot/recruiting": {
      getRecruitingViewData: async () => {
        if (throwErr) throw new Error("API down");
        return view;
      },
    },
    "@/bot/recruitingButtons": { buildRecruitingComponents: () => [] },
    "@/bot/ui/recruitingPoster": {
      renderRecruitingClassPoster: async () => ({ attachment: Buffer.from("png"), name: "class.png" }),
      renderRecruitingCommitPoster: async () => ({ attachment: Buffer.from("png"), name: "commit.png" }),
      renderTeamRecruitingBoardPoster: async () => ({ attachment: Buffer.from("png"), name: "board.png" }),
    },
    "@/lib/grok/roasts": {
      mentionTermsFor: ({ teamName }) => ({ terms: [teamName] }),
      messageMentionsName: (text, name) => text.toLowerCase().includes(name.toLowerCase()),
    },
    "@/lib/recruiting/news": newsMod.exports,
  };

  const mod = { exports: {} };
  vm.runInNewContext(`(function(exports, require, module) {${transpile(new URL("./recruitingChat.ts", import.meta.url))}\n})`, { console, Buffer, Set, Array, Object, Map })(
    mod.exports,
    (name) => {
      if (name in deps) return deps[name];
      throw new Error(`Unexpected dependency: ${name}`);
    },
    mod,
  );

  return { mod: mod.exports, errors };
}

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
    nationalTop: [],
    newEvents: [],
    topCommits: [],
    flips: [],
    battles: [
      {
        prospectKey: 101, name: "Devon Brooks", position: "WR", stars: 5, nationalRank: 7, stage: "Battle",
        leagueSchools: [{ teamKey: 1, teamName: "Ohio State" }, { teamKey: 2, teamName: "Miami" }],
      },
    ],
    teamBoards: {
      1: {
        teamKey: 1,
        commits: [
          { prospect_key: 100, name: "Marcus Vance", position: "QB", stars: 5, national_rank: 3, stage: "Committed", committed: true, signed: false, transfer: false },
          { prospect_key: 102, name: "Portal Star", position: "CB", stars: 4, national_rank: 15, stage: "Signed", committed: true, signed: true, transfer: true, transfer_from: { name: "Georgia" } },
        ],
        targets: [],
      },
    },
  },
  recentEvents: [
    {
      key: "2027:5:100:commit:1", kind: "commit", prospectKey: 100, name: "Marcus Vance",
      position: "QB", stars: 5, nationalRank: 3, teamKey: 1, teamName: "Ohio State",
      isLeagueTeam: true, previousIsLeagueTeam: false, transfer: false, periodId: 5, seasonText: "2027 Wk 4",
    },
    {
      key: "2027:5:102:sign:1", kind: "sign", prospectKey: 102, name: "Portal Star",
      position: "CB", stars: 4, nationalRank: 15, teamKey: 1, teamName: "Ohio State",
      isLeagueTeam: true, previousIsLeagueTeam: false, transfer: true, transferFrom: "Georgia", periodId: 5, seasonText: "2027 Wk 4",
    },
  ],
  allLeagueEvents: [],
};

function makeMessage(authorId = "u1") {
  const replies = [];
  return {
    channelId: "chan-1",
    author: { id: authorId },
    mentions: { users: new Map() },
    reply: async (payload) => { replies.push(payload); },
    replies,
  };
}

const links = [{ discordUserId: "u1", leagueId: 42, memberUserId: 1, teamKey: 1 }];

test("parseRecruitingRequest routes phrasings and ignores non-recruiting text", () => {
  const { mod } = loadChatHarness();
  assert.equal(mod.parseRecruitingRequest("how is recruiting looking?")?.mode, "overview");
  assert.equal(mod.parseRecruitingRequest("any new commits?")?.mode, "commits");
  assert.equal(mod.parseRecruitingRequest("recruiting battles")?.mode, "battles");
  assert.equal(mod.parseRecruitingRequest("transfer portal news")?.mode, "transfers");
  assert.equal(mod.parseRecruitingRequest("what time is the game?"), undefined);
  assert.equal(mod.parseRecruitingRequest("can you commit to a time tonight?"), undefined);
});

test("handleRecruitingRequest handles overview, team, my, commits, battles, portal with disabled mentions", async () => {
  const { mod } = loadChatHarness({ view: sampleView });

  const mOverview = makeMessage();
  const rOverview = await mod.handleRecruitingRequest(mOverview, "how is recruiting looking?", links);
  assert.match(rOverview.content, /Recruiting Update/);
  assert.deepEqual(JSON.parse(JSON.stringify(mOverview.replies[0].allowedMentions)), { parse: [], repliedUser: false });

  const mTeam = makeMessage("other");
  const rTeam = await mod.handleRecruitingRequest(mTeam, "Ohio State recruiting class", links);
  assert.match(rTeam.content, /Ohio State \(Rob\) Recruiting Board/);

  const mMy = makeMessage("u1");
  const rMy = await mod.handleRecruitingRequest(mMy, "my commits", links);
  assert.match(rMy.content, /Ohio State \(Rob\) Recruiting Board/);

  const mCommits = makeMessage();
  const rCommits = await mod.handleRecruitingRequest(mCommits, "any new commits?", links);
  assert.match(rCommits.content, /Marcus Vance/);

  const mBattles = makeMessage();
  const rBattles = await mod.handleRecruitingRequest(mBattles, "recruiting battles", links);
  assert.match(rBattles.content, /Devon Brooks/);

  const mPortal = makeMessage("other");
  const rPortal = await mod.handleRecruitingRequest(mPortal, "transfer portal update", links);
  assert.match(rPortal.content, /Portal Star/);
  assert.doesNotMatch(rPortal.content, /Marcus Vance/);
});

test("handleRecruitingRequest handles non-approved channel and unavailable data cleanly", async () => {
  const unapproved = loadChatHarness({ approved: false, view: sampleView });
  const m1 = makeMessage();
  const r1 = await unapproved.mod.handleRecruitingRequest(m1, "recruiting update", links);
  assert.match(r1.content, /approved memory channel/);

  const noData = loadChatHarness({ approved: true, view: undefined });
  const m2 = makeMessage();
  const r2 = await noData.mod.handleRecruitingRequest(m2, "recruiting update", links);
  assert.match(r2.content, /isn't available yet/);
  assert.equal(noData.errors.length, 0);
});
