import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import * as crypto from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import * as discord from "discord.js";
import ts from "typescript";
import { createTsLoader } from "../lib/season/testLoader.mjs";

function loadModule(path, dependencies) {
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const exports = {};
  const load = (name) => {
    if (name in dependencies) return dependencies[name];
    throw new Error(`Unexpected dependency: ${name}`);
  };
  vm.runInNewContext(`(function(exports, require) {${compiled}\n})`,
    { console, setTimeout, clearTimeout })(exports, load);
  return exports;
}

const identityHelpers = createTsLoader().load("lib/coaches/identity.ts");
const roastHelpers = loadModule("../lib/grok/roasts.ts", {
  "@/lib/grok/client": {},
  "@/lib/coaches/identity": identityHelpers,
});
const weekSchedule = loadModule("../lib/weekSchedule.ts", {});

test("extractor resolves known teams and rejects missing or invalid fields", async () => {
  let output = {
    isReport: true, year: 2032, week: "Week 2", teamOneId: "iowa", teamOneScore: 38,
    teamTwoId: "indiana", teamTwoScore: 7, homeTeamId: "iowa",
  };
  const extractor = loadModule("../lib/grok/scoreReport.ts", {
    "@/lib/grok/client": { generateNarrative: async () => JSON.stringify(output) },
    "@/lib/grok/roasts": roastHelpers,
    "@/lib/weekSchedule": weekSchedule,
  });
  const teams = [{ id: "iowa", name: "Iowa", owner: "Rob" }, { id: "indiana", name: "Indiana", owner: "Jpatt" }];
  const result = await extractor.extractScoreReport("Rob beat Jpatt at home 38-7 in Week 2 2032", "1", teams);
  assert.equal(result.details.teamOneName, "Iowa");
  assert.equal(result.details.teamOneScore, 38);
  assert.equal(result.details.teamTwoName, "Indiana");
  assert.equal(result.details.teamTwoScore, 7);
  assert.equal(result.details.homeTeamId, "iowa");

  output = { ...output, year: null, week: "Week 80", teamTwoId: "unknown", teamOneScore: -1 };
  const invalid = await extractor.extractScoreReport("incomplete", "1", teams);
  assert.equal(invalid.details.year, undefined);
  assert.equal(invalid.details.week, undefined);
  assert.equal(invalid.details.teamTwoId, undefined);
  assert.equal(invalid.details.teamOneScore, undefined);
  output = { isReport: false };
  assert.equal((await extractor.extractScoreReport("who won?", "1", teams)).isReport, false);

  const history = [...teams, { id: "michigan", name: "Michigan", owner: "Rob", season: 2032 },
    { id: "indiana", name: "Indiana", owner: "Jpatt", season: 2032 }];
  output = { isReport: true, year: 2032, week: "Week 2", teamOneId: "michigan", teamOneScore: 38,
    teamTwoId: "indiana", teamTwoScore: 7 };
  assert.equal((await extractor.extractScoreReport("Rob beat Jpatt", "1", history)).details.teamOneName, "Michigan");
  output.teamOneId = "iowa";
  assert.equal((await extractor.extractScoreReport("Rob beat Jpatt", "1", history)).details.teamOneId, undefined);
});

test("explicit reports retain coaches and scores even when a season roster is incomplete", async () => {
  const extractor = loadModule("../lib/grok/scoreReport.ts", {
    "@/lib/grok/client": { generateNarrative: async () => JSON.stringify({
      isReport: true, year: 2026, week: "Week 0", teamOneId: null, teamTwoId: null,
      teamOneScore: null, teamTwoScore: null, homeTeamId: null,
    }) },
    "@/lib/grok/roasts": roastHelpers,
    "@/lib/weekSchedule": weekSchedule,
  });
  const text = "in 2026 Week 0, Al beat Jpatt 38 to 16. Al was at home.";
  const teams = [
    { id: "al-old", name: "Michigan", owner: "Al", season: 2026 },
    { id: "jpatt-old", name: "Indiana", owner: "Jpatt", season: 2026 },
  ];
  const result = await extractor.extractScoreReport(text, "123", teams);
  assert.equal(result.details.teamOneId, "al-old");
  assert.equal(result.details.teamTwoId, "jpatt-old");
  assert.equal(result.details.teamOneScore, 38);
  assert.equal(result.details.teamTwoScore, 16);
  assert.equal(result.details.homeTeamId, "al-old");
  const partial = await extractor.extractScoreReport(text, "123", [teams[1]]);
  assert.equal(partial.details.teamOneId, undefined);
  assert.equal(partial.details.teamOneCoach, "Al");
  assert.equal(partial.details.teamOneScore, 38);
  assert.equal(partial.details.teamTwoScore, 16);
  assert.equal(partial.details.homeCoach, "Al");
  const reversed = await extractor.extractScoreReport("Al beat Jpatt 16 to 38", "123", teams);
  assert.equal(reversed.details.teamOneScore, undefined);
  assert.equal(reversed.details.teamTwoScore, undefined);
});

test("score timing uses the advance schedule and accepts explicitly named postseason games", async () => {
  let week = null;
  let systemPrompt;
  const extractor = loadModule("../lib/grok/scoreReport.ts", {
    "@/lib/grok/client": { generateNarrative: async (_usage, _prompt, system) => {
      systemPrompt = system;
      return JSON.stringify({ isReport: true, year: 2032, week });
    } },
    "@/lib/grok/roasts": roastHelpers,
    "@/lib/weekSchedule": weekSchedule,
  });
  const extract = async (text, previous) => (await extractor.extractScoreReport(text, "1", [], previous)).details.week;

  week = "Week 2";
  assert.equal(await extract("In 2032 Week 1, Al beat Grice 41 to 10"), "Week 1");
  assert.equal(await extract("In week zero, Al beat Grice"), "Week 0");
  assert.equal(await extract("in Bowl Week 3"), "Bowl Week 3");
  assert.equal(await extract("Week 99"), undefined);
  assert.equal(await extract("Week 1 or Week 2"), undefined);
  assert.match(systemPrompt, /Week 0, Week 1, Week 2/);
  assert.match(systemPrompt, /Conference Championships, Bowl Week 1, Bowl Week 2, Bowl Week 3, National Championship/);

  week = "Rose Bowl";
  assert.equal(await extract("Al beat Grice in the rose bowl"), "Rose Bowl");
  assert.equal(await extract("The score was 41-10", { week: "Rose Bowl" }), "Rose Bowl");
  assert.equal(await extract("Al beat Grice in Week 1 at the Rose Bowl"), "Week 1");
  assert.equal(await extract("Al beat Grice in a bowl game"), undefined);
  week = "Fiesta Bowl";
  assert.equal(await extract("Al beat Grice in the Fiesta Bowl"), "Fiesta Bowl");
  week = "Big10 Championshiop";
  assert.equal(await extract("Al beat Grice in the Big10 Championshiop game"), "Big10 Championship");
  week = "Big10 Championship";
  assert.equal(await extract("Al beat Grice in the Big10 Championshiop game"), "Big10 Championship");
  assert.equal(await extract("Al beat Grice in the Big12 Championship game"), undefined);
  week = "Big10 Championship game";
  assert.equal(await extract("Al beat Grice in the Big10 Championshiop game"), "Big10 Championship");
  week = "CFP Quarterfinal";
  assert.equal(await extract("in the cfp quarterfinal"), "CFP Quarterfinal");
  week = "playoff semifinal";
  assert.equal(await extract("in the playoff semifinal"), "Playoff Semifinal");
  week = "Bowl Week 1";
  assert.equal(await extract("in the Rose Bowl"), undefined);
  week = null;
  assert.equal(await extract("in the national championship game"), "National Championship");
  assert.equal(await extract("in the National Championshiop"), "National Championship");
  assert.equal(await extract("in the natty"), "National Championship");
  assert.equal(await extract("in the conference championship"), "Conference Championships");
});

function setup(extractReport) {
  const { InMemoryPvpScoreStore } = loadModule("./store/pvpScoreStore.ts", {
    "@/lib/supabase/service": {},
  });
  const store = new InMemoryPvpScoreStore();
  let response = { isReport: true, details: {} };
  let seasons = [];
  let rosterPassed;
  let members = { "123": "Rob", "456": "Jpatt" };
  const scores = loadModule("./pvpScores.ts", {
    "node:crypto": crypto,
    "discord.js": discord,
    "@/bot/logger": { logError: (...args) => { throw new Error(args.join(" ")); }, logWarn: () => {} },
    "@/bot/coachHistory": {
      loadCoachSeasons: async (_guild, channel) => ["10", "20"].includes(channel) ? seasons : [],
      normalizeHistoryName: (value) => value.trim().replace(/\s+/g, " ").toLowerCase(),
      canonicalCoachName: (value) => roastHelpers.findLeagueOwnerByName(value)?.owner ?? value.trim(),
      sameProgram: (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase(),
    },
    "@/bot/memory": {
      approvedMemoryChannels: (channel) => ["10", "20"].includes(channel) ? ["10", "20"] : [],
      withMemoryLock: async (operation) => operation(),
    },
    "@/bot/store/pvpScoreStore": { getPvpScoreStore: () => store },
    "@/lib/grok/scoreReport": { extractScoreReport: async (text, user, teams, previous) => {
      rosterPassed = teams;
      return extractReport ? extractReport(text, user, teams, previous) : response;
    } },
    "@/lib/grok/roasts": roastHelpers,
  });
  const entries = [
    { id: "z-iowa", name: "Iowa", userId: "123" },
    { id: "a-indiana", name: "Indiana", userId: "456" },
  ];
  function message(channelId = "10", userId = "123") {
    return {
      guildId: "guild", channelId, author: { id: userId },
      guild: { members: { fetch: async (id) => ({
        displayName: members[id], user: { username: members[id], globalName: null },
      }) } },
      reply: async function (payload) { this.payload = payload; },
    };
  }
  function click(customId, userId = "123") {
    return {
      customId, user: { id: userId }, guildId: "guild", channelId: "10",
      reply: async function (payload) { this.replyPayload = payload; },
      deferUpdate: async () => {},
      editReply: async function (payload) { this.payload = payload; },
    };
  }
  return {
    ...scores, store, entries, message, click, setResponse: (value) => { response = value; },
    setSeasons: (value) => { seasons = value; }, getRoster: () => rosterPassed,
    setMembers: (value) => { members = value; },
  };
}

test("full ledger, standings, and head-to-head include older pages and exclude other channels", async () => {
  const f = setup();
  for (let i = 0; i < 526; i++) {
    const id = `game-${i}`;
    await f.store.saveDraft({
      id, guildId: "guild", channelId: "10", reporterId: "123", updatedAt: new Date().toISOString(),
      details: {
        year: i === 0 ? 2027 : 2028, week: `Week ${i}`,
        teamOneId: "a-indiana", teamOneName: "Indiana", teamOneCoach: "Jpatt",
        teamOneScore: i === 1 ? 30 : i === 2 ? 20 : 10,
        teamTwoId: "z-iowa", teamTwoName: "Iowa", teamTwoCoach: "Rob",
        teamTwoScore: i === 1 ? 10 : i === 2 ? 20 : 30,
        homeTeamId: "a-indiana",
      },
    });
    assert.equal(await f.store.confirmDraft(id, "123", false, ["10"]), "saved");
  }
  await f.store.saveDraft({
    id: "private", guildId: "guild", channelId: "30", reporterId: "123", updatedAt: new Date().toISOString(),
    details: {
      year: 2030, week: "Week 1", teamOneId: "a-indiana", teamOneName: "Indiana", teamOneCoach: "Jpatt", teamOneScore: 50,
      teamTwoId: "z-iowa", teamTwoName: "Iowa", teamTwoCoach: "Rob", teamTwoScore: 0,
    },
  });
  assert.equal(await f.store.confirmDraft("private", "123", false, ["30"]), "saved");
  const listScores = f.store.listScores.bind(f.store);
  f.store.listScores = (guild, channels, limit, offset = 0) =>
    listScores(guild, channels, Math.min(limit, 137), offset);
  const ledger = loadModule("./pvpLedger.ts", {
    "node:buffer": { Buffer },
    "@/bot/memory": { approvedMemoryChannels: (channel) => ["10", "20"].includes(channel) ? ["10", "20"] : [] },
    "@/bot/coachHistory": {
      canonicalCoachName: (name) => roastHelpers.findLeagueOwnerByName(name)?.owner ?? name.trim(),
      normalizeHistoryName: (name) => name.trim().replace(/\s+/g, " ").toLowerCase(),
    },
    "@/bot/pvpScores": { loadAllPvpScores: f.loadAllPvpScores },
    "@/lib/grok/roasts": roastHelpers,
  });
  const msg = f.message();
  const summary = ledger.summarizePvpScores(await f.loadAllPvpScores("guild", "10"));
  assert.equal(summary.confirmedGames, 526);
  assert.equal(summary.coachRecords.find((record) => record.name === "Rob").wins, 524);
  const matchup = summary.headToHead.find((record) => record.coachOne === "JPATT" && record.coachTwo === "Rob");
  assert.equal(matchup.coachOneWins, 1);
  assert.equal(matchup.coachTwoWins, 524);
  assert.equal(matchup.ties, 1);
  assert.equal(await ledger.handlePvpLedgerRequest(msg, "who is better, Rob or Jpatt?", []), undefined);
  assert.equal(await ledger.handlePvpLedgerRequest(msg, "Rob wins against Jpatt 41 to 10", []), undefined);
  for (const question of [
    "What is Al's average win differential?",
    "What is Al's average winning margin against Grice?",
    "Compare Al and Grice's wins and average point differential",
    "Rank every member by winning percentage and average winning margin",
    "Show all games and analyze scoring trends",
  ]) {
    assert.equal(await ledger.handlePvpLedgerRequest(msg, question, []), undefined, question);
  }
  assert.ok(await ledger.handlePvpLedgerRequest(msg, "rank each member by winning percentage", ["Iowa", "Indiana"]));
  assert.match(msg.payload.content, /526 confirmed game/);
  assert.match(msg.payload.content, /Rob: 99\.7% \(524-1-1\)/);
  assert.match(msg.payload.content, /JPATT: 0\.3% \(1-524-1\)/);
  assert.ok(await ledger.handlePvpLedgerRequest(msg, "tell me the winning percentage for each team", ["Iowa", "Indiana"]));
  assert.match(msg.payload.content, /Iowa: 99\.7% \(524-1-1\)/);
  assert.ok(await ledger.handlePvpLedgerRequest(msg, "tell me the wins and losses between Rob and Jpatt", []));
  assert.match(msg.payload.content, /526 confirmed game/);
  assert.match(msg.payload.content, /Rob 524 wins, JPATT 1 wins, 1 ties/);
  assert.ok(await ledger.handlePvpLedgerRequest(msg, "print out all the logged games in a table", []));
  const table = msg.payload.files[0].attachment.toString("utf8");
  assert.match(table, /2027 \| Week 0 \| JPATT \(Indiana\) \| 10 \| Rob \(Iowa\) \| 30 \| Indiana/);
  assert.doesNotMatch(table, /2030 \| Week 1/);
  assert.ok(await ledger.handlePvpLedgerRequest(f.message("30"), "print all games", []));
  const denied = f.message("30");
  await ledger.handlePvpLedgerRequest(denied, "print all games", []);
  assert.match(denied.payload.content, /approved memory channel/);
  assert.equal(await ledger.handlePvpLedgerRequest(msg, "show all 2028 games", []), undefined);
});

test("head-to-head uses coach aliases and warns about games with unknown coaches", async () => {
  const scores = [
    { teamOneCoach: "Albert", teamOneScore: 21, teamTwoCoach: "Rob", teamTwoScore: 14 },
    { teamOneCoach: "Rob", teamOneScore: 7, teamTwoScore: 3 },
  ];
  const ledger = loadModule("./pvpLedger.ts", {
    "node:buffer": { Buffer },
    "@/bot/memory": { approvedMemoryChannels: () => ["10"] },
    "@/bot/coachHistory": {
      canonicalCoachName: (name) => roastHelpers.findLeagueOwnerByName(name)?.owner ?? name.trim(),
      normalizeHistoryName: (name) => name.trim().replace(/\s+/g, " ").toLowerCase(),
    },
    "@/bot/pvpScores": { loadAllPvpScores: async () => scores },
    "@/lib/grok/roasts": roastHelpers,
  });
  const msg = { guildId: "guild", channelId: "10", reply: async function (payload) { this.payload = payload; } };
  await ledger.handlePvpLedgerRequest(msg, "What's the record between Rob and Al?", []);
  assert.match(msg.payload.content, /Rob 0 wins, Al 1 wins/);
  assert.match(msg.payload.content, /1 confirmed game\(s\) have an unknown coach/);
  assert.equal(ledger.summarizePvpScores(scores).gamesWithUnattributedMatchup, 1);
  await ledger.handlePvpLedgerRequest(msg, "What's the record between Rob and an unknown coach?", []);
  assert.match(msg.payload.content, /couldn't uniquely identify two coaches/);
});

test("Supabase score pagination applies a stable order and requested range", async () => {
  const { SupabasePvpScoreStore } = loadModule("./store/pvpScoreStore.ts", {
    "@/lib/supabase/service": {},
  });
  const calls = [];
  const query = {
    select: () => query,
    eq: (field, value) => { calls.push(["eq", field, value]); return query; },
    in: (field, value) => { calls.push(["in", field, value]); return query; },
    order: (field, options) => { calls.push(["order", field, options.ascending]); return query; },
    range: (start, end) => { calls.push(["range", start, end]); return query; },
    returns: async () => ({ data: [], error: null }),
  };
  const store = new SupabasePvpScoreStore({ from: () => query });
  await store.listScores("guild", ["10"], 500, 137);
  assert.ok(calls.some((call) => call.join(",") === "eq,guild_id,guild"));
  assert.ok(calls.some((call) => call.join(",") === "in,channel_id,10"));
  assert.ok(calls.some((call) => call.join(",") === "order,confirmed_at,false"));
  assert.ok(calls.some((call) => call.join(",") === "order,id,true"));
  assert.ok(calls.some((call) => call.join(",") === "range,137,636"));
  query.returns = async () => ({ data: null, error: null });
  await assert.rejects(() => store.listScores("guild", ["10"], 500), /no data returned/);
});

test("a named postseason score can be confirmed and used as context", async () => {
  const extractor = loadModule("../lib/grok/scoreReport.ts", {
    "@/lib/grok/client": { generateNarrative: async () => JSON.stringify({
      isReport: true, year: 2032, week: "Rose Bowl", teamOneId: null, teamTwoId: null,
    }) },
    "@/lib/grok/roasts": roastHelpers,
    "@/lib/weekSchedule": weekSchedule,
  });
  const f = setup(extractor.extractScoreReport);
  const msg = f.message();
  await f.handleScoreMessage(msg, "In the 2032 Rose Bowl, Rob beat Jpatt 38 to 7.", f.entries);
  assert.match(msg.payload.content, /2032 Rose Bowl/);
  await f.handleScoreButton(f.click(msg.payload.components[0].toJSON().components[0].custom_id));
  const [stored] = await f.store.listScores("guild", ["10"], 20);
  assert.equal(stored.week, "Rose Bowl");
  const [context] = await f.loadAllPvpScores("guild", "20");
  assert.equal(context.week, "Rose Bowl");
});

test("the reported 2026 Week 0 game is confirmed and saved with the correct home team", async () => {
  const extractor = loadModule("../lib/grok/scoreReport.ts", {
    "@/lib/grok/client": { generateNarrative: async () => JSON.stringify({
      isReport: true, year: 2026, week: "Week 0", teamOneId: null, teamTwoId: null,
      teamOneScore: null, teamTwoScore: null, homeTeamId: null,
    }) },
    "@/lib/grok/roasts": roastHelpers,
    "@/lib/weekSchedule": weekSchedule,
  });
  const f = setup(extractor.extractScoreReport);
  f.setMembers({ "123": "Albert", "456": "Jpatt" });
  f.setSeasons([{
    year: 2026, revisionId: "history-one",
    assignments: [{ coach: "Albert", program: "UNLV" }, { coach: "Jpatt", program: "Indiana" }],
  }]);
  const entries = [
    { id: "unlv", name: "UNLV", userId: "123" },
    { id: "indiana", name: "Indiana", userId: "456" },
  ];
  const msg = f.message();
  await f.handleScoreMessage(msg, "in 2026 Week 0, Al beat Jpatt 38 to 16. Al was at home.", entries);
  assert.match(msg.payload.content, /Al \(UNLV\): \*\*38\*\*/);
  assert.match(msg.payload.content, /JPATT \(Indiana\): \*\*16\*\*/);
  assert.match(msg.payload.content, /Home: Al \(UNLV\)/);
  await f.handleScoreButton(f.click(msg.payload.components[0].toJSON().components[0].custom_id));
  const [stored] = await f.store.listScores("guild", ["10"], 20);
  assert.equal(stored.teamOneScore, 16);
  assert.equal(stored.teamTwoScore, 38);
  assert.equal(stored.homeTeamId, "unlv");
  const [context] = await f.loadAllPvpScores("guild", "20");
  assert.equal(context.teamTwoCoach, "Al");
  f.setSeasons([{
    year: 2026, revisionId: "history-two",
    assignments: [
      { coach: "Albert", program: "UNLV" }, { coach: "Al", program: "Michigan" },
      { coach: "Jpatt", program: "Indiana" },
    ],
  }]);
  const [ambiguous] = await f.loadAllPvpScores("guild", "20");
  assert.equal(ambiguous.teamTwoCoach, undefined);
  const conflicting = f.message();
  await f.handleScoreMessage(conflicting, "in 2026 Week 0, Al beat Jpatt 38 to 16. Al was at home.", entries);
  assert.match(conflicting.payload.content, /couldn't determine Al's 2026 program/);
});

test("a missing historical assignment uses the registered user's current team without overriding history", async () => {
  const extractor = loadModule("../lib/grok/scoreReport.ts", {
    "@/lib/grok/client": { generateNarrative: async () => JSON.stringify({
      isReport: true, year: 2026, week: "Week 0", teamOneId: null, teamTwoId: null,
    }) },
    "@/lib/grok/roasts": roastHelpers,
    "@/lib/weekSchedule": weekSchedule,
  });
  const f = setup(extractor.extractScoreReport);
  f.setMembers({ "123": "Albert", "456": "Jpatt" });
  f.setSeasons([{
    year: 2026, revisionId: "history-one", assignments: [{ coach: "Jpatt", program: "Florida" }],
  }]);
  const entries = [
    { id: "michigan", name: "Michigan", userId: "123" },
    { id: "indiana", name: "Indiana", userId: "456" },
  ];
  const msg = f.message();
  await f.handleScoreMessage(msg, "in 2026 Week 0, Al beat Jpatt 38 to 16. Al was at home.", entries);
  assert.match(msg.payload.content, /Al \(Michigan\): \*\*38\*\*/);
  assert.match(msg.payload.content, /JPATT \(Florida\): \*\*16\*\*/);
  assert.match(msg.payload.content, /currently registered teams/);
  await f.handleScoreButton(f.click(msg.payload.components[0].toJSON().components[0].custom_id));
  const [stored] = await f.store.listScores("guild", ["10"], 20);
  assert.equal(stored.teamOneCoach, "JPATT");
  assert.equal(stored.teamTwoCoach, "Al");
  const [context] = await f.loadAllPvpScores("guild", "20");
  assert.equal(context.teamOneCoach, "JPATT");
  assert.equal(context.teamTwoCoach, "Al");
  f.setSeasons([{
    year: 2026, revisionId: "history-two",
    assignments: [{ coach: "Jpatt", program: "Florida" }, { coach: "Al", program: "Oregon" }],
  }]);
  const [changed] = await f.loadAllPvpScores("guild", "20");
  assert.equal(changed.teamTwoCoach, undefined);
});

test("a registered program already assigned to another historical coach is not used as a fallback", async () => {
  const extractor = loadModule("../lib/grok/scoreReport.ts", {
    "@/lib/grok/client": { generateNarrative: async () => JSON.stringify({
      isReport: true, year: 2026, week: "Week 0", teamOneId: null, teamTwoId: null,
    }) },
    "@/lib/grok/roasts": roastHelpers,
    "@/lib/weekSchedule": weekSchedule,
  });
  const f = setup(extractor.extractScoreReport);
  f.setMembers({ "123": "Albert", "456": "Jpatt" });
  f.setSeasons([{
    year: 2026, revisionId: "history-one",
    assignments: [{ coach: "Derek", program: "Michigan" }, { coach: "Jpatt", program: "Florida" }],
  }]);
  const entries = [
    { id: "michigan", name: "Michigan", userId: "123" },
    { id: "indiana", name: "Indiana", userId: "456" },
  ];
  const msg = f.message();
  await f.handleScoreMessage(msg, "in 2026 Week 0, Al beat Jpatt 38 to 16. Al was at home.", entries);
  assert.match(msg.payload.content, /couldn't determine Al's 2026 program/);
  assert.equal((await f.store.listScores("guild", ["10"], 20)).length, 0);
});

test("without any season history the linked users' current teams are confirmed and remembered", async () => {
  const extractor = loadModule("../lib/grok/scoreReport.ts", {
    "@/lib/grok/client": { generateNarrative: async () => JSON.stringify({
      isReport: true, year: 2026, week: "Week 0", teamOneId: null, teamTwoId: null,
    }) },
    "@/lib/grok/roasts": roastHelpers,
    "@/lib/weekSchedule": weekSchedule,
  });
  const f = setup(extractor.extractScoreReport);
  f.setMembers({ "123": "Albert", "456": "Jpatt" });
  const entries = [
    { id: "michigan", name: "Michigan", userId: "123" },
    { id: "indiana", name: "Indiana", userId: "456" },
  ];
  const msg = f.message();
  await f.handleScoreMessage(msg, "in 2026 Week 0, Al beat Jpatt 38 to 16. Al was at home.", entries);
  assert.match(msg.payload.content, /Al \(Michigan\): \*\*38\*\*/);
  assert.match(msg.payload.content, /currently registered teams/);
  await f.handleScoreButton(f.click(msg.payload.components[0].toJSON().components[0].custom_id));
  const [context] = await f.loadAllPvpScores("guild", "20");
  assert.equal(context.teamTwoCoach, "Al");
});

test("identical legacy scores gain confirmed coach names without hiding conflicts", async () => {
  const f = setup();
  const details = {
    year: 2032, week: "Week 2", teamOneId: "a", teamOneName: "Indiana", teamOneScore: 16,
    teamTwoId: "z", teamTwoName: "Michigan", teamTwoScore: 38,
  };
  const draft = (id, reporterId, data) => ({
    id, reporterId, guildId: "guild", channelId: "10", details: data, updatedAt: new Date().toISOString(),
  });
  await f.store.saveDraft(draft("first", "123", details));
  assert.equal(await f.store.confirmDraft("first", "123", false, ["10"]), "saved");
  await f.store.saveDraft(draft("second", "456", { ...details, teamOneCoach: "Jpatt", teamTwoCoach: "Al" }));
  assert.equal(await f.store.confirmDraft("second", "456", false, ["10"]), "duplicate");
  const [enriched] = await f.store.listScores("guild", ["10"], 20);
  assert.equal(enriched.teamOneCoach, "Jpatt");
  assert.equal(enriched.teamTwoCoach, "Al");
  assert.equal(enriched.revisionId, "second");
  await f.store.saveDraft(draft("third", "456", { ...details, teamOneCoach: "Jpatt", teamTwoCoach: "Derek" }));
  assert.equal(await f.store.confirmDraft("third", "456", false, ["10"]), "conflict");
  assert.equal(await f.store.confirmDraft("third", "456", true, ["10"], "first"), "conflict");
});

test("Al and Albert both resolve to an Albert historical entry without matching unrelated names", async () => {
  const extractor = loadModule("../lib/grok/scoreReport.ts", {
    "@/lib/grok/client": { generateNarrative: async () => JSON.stringify({
      isReport: true, year: 2026, week: "Week 0", teamOneId: null, teamTwoId: null,
    }) },
    "@/lib/grok/roasts": roastHelpers,
    "@/lib/weekSchedule": weekSchedule,
  });
  const teams = [
    { id: "al-old", name: "Michigan", owner: "Albert", season: 2026 },
    { id: "jpatt-old", name: "Indiana", owner: "Jpatt", season: 2026 },
  ];
  for (const name of ["Al", "Albert"]) {
    const report = await extractor.extractScoreReport(`${name} beat Jpatt 38 to 16. ${name} was at home.`, "123", teams);
    assert.equal(report.details.teamOneId, "al-old");
    assert.equal(report.details.teamOneCoach, "Al");
    assert.equal(report.details.homeTeamId, "al-old");
  }
  const unknown = await extractor.extractScoreReport("All beat Jpatt 38 to 16", "123", teams);
  assert.equal(unknown.details.teamOneId, undefined);
  const same = await extractor.extractScoreReport("Al beat Albert 38 to 16", "123", teams);
  assert.equal(same.details.teamOneId, undefined);
});

const partial = {
  week: "Week 2", teamOneId: "z-iowa", teamOneName: "Iowa", teamOneCoach: "Rob", teamOneScore: 38,
  teamTwoId: "a-indiana", teamTwoName: "Indiana", teamTwoCoach: "Jpatt", teamTwoScore: 7, homeTeamId: "z-iowa",
};

test("historical assignments resolve old programs and prevent stale score confirmations", async () => {
  const f = setup();
  f.setSeasons([{
    year: 2032, revisionId: "history-one",
    assignments: [{ coach: "Rob", program: "Michigan" }, { coach: "Jpatt", program: "Indiana" }],
  }]);
  f.setResponse({ isReport: true, details: partial });
  const preliminary = f.message();
  await f.handleScoreMessage(preliminary, "Rob beat Jpatt", f.entries);
  const oldTeam = f.getRoster().find((team) => team.name === "Michigan");
  assert.equal(oldTeam.owner, "Rob");
  assert.equal(oldTeam.season, 2032);
  f.setResponse({ isReport: true, details: {
    year: 2032, week: "Week 2", teamOneId: oldTeam.id, teamOneName: "Michigan", teamOneScore: 38,
    teamTwoId: "a-indiana", teamTwoName: "Indiana", teamTwoScore: 7,
  } });
  const msg = f.message();
  await f.handleScoreMessage(msg, "Rob beat Jpatt 38-7 in 2032", f.entries);
  assert.match(msg.payload.content, /Rob \(Michigan\): \*\*38\*\*/);
  const confirmId = msg.payload.components[0].toJSON().components[0].custom_id;
  f.setSeasons([{ year: 2032, revisionId: "history-two", assignments: [{ coach: "Derek", program: "Michigan" }] }]);
  const stale = f.click(confirmId);
  await f.handleScoreButton(stale);
  assert.match(stale.payload.content, /coach history.*changed/);
  assert.equal((await f.store.listScores("guild", ["10"], 20)).length, 0);
  f.setSeasons([{
    year: 2032, revisionId: "history-one",
    assignments: [{ coach: "Rob", program: "Michigan" }, { coach: "Jpatt", program: "Indiana" }],
  }]);
  const fresh = f.message();
  await f.handleScoreMessage(fresh, "Rob beat Jpatt", f.entries);
  await f.handleScoreButton(f.click(fresh.payload.components[0].toJSON().components[0].custom_id));
  const [context] = await f.loadAllPvpScores("guild", "20");
  assert.equal(context.teamOneCoach, "JPATT");
  assert.equal(context.teamTwoCoach, "Rob");
});

test("missing historical programs are requested without asking for scores already given", async () => {
  const f = setup();
  f.setSeasons([{ year: 2026, revisionId: "history-one", assignments: [{ coach: "Jpatt", program: "Indiana" }] }]);
  f.setResponse({ isReport: true, details: {
    year: 2026, week: "Week 0", teamOneCoach: "Al", teamOneScore: 38,
    teamTwoId: "a-indiana", teamTwoName: "Indiana", teamTwoCoach: "Jpatt", teamTwoScore: 16,
  } });
  const msg = f.message();
  await f.handleScoreMessage(msg, "Al beat Jpatt 38 to 16", f.entries);
  assert.match(msg.payload.content, /couldn't determine Al's 2026 program/);
  assert.doesNotMatch(msg.payload.content, /each team's score/);
  const draft = await f.store.getDraft("guild", "10", "123");
  assert.equal(draft.details.teamOneScore, 38);
  assert.equal(draft.details.teamTwoScore, 16);
});

test("score reports gather missing details and save only after the reporter confirms", async () => {
  const f = setup();
  f.setResponse({ isReport: true, details: partial });
  const first = f.message();
  assert.equal(await f.handleScoreMessage(first, "Rob beat Jpatt at home 38-7 in Week 2", f.entries), true);
  assert.match(first.payload.content, /season year/);
  assert.equal((await f.store.listScores("guild", ["10"], 20)).length, 0);

  f.setResponse({ isReport: true, details: { ...partial, year: 2032 } });
  const second = f.message();
  await f.handleScoreMessage(second, "2032", f.entries);
  assert.match(second.payload.content, /2032 Week 2/);
  assert.match(second.payload.content, /Rob \(Iowa\): \*\*38\*\*/);
  assert.match(second.payload.content, /Home: Rob/);
  const confirmId = second.payload.components[0].toJSON().components[0].custom_id;
  const other = f.click(confirmId, "456");
  await f.handleScoreButton(other);
  assert.equal(other.replyPayload.ephemeral, true);
  assert.equal((await f.store.listScores("guild", ["10"], 20)).length, 0);

  const confirm = f.click(confirmId);
  await f.handleScoreButton(confirm);
  assert.match(confirm.payload.content, /confirmed and recorded/);
  const [stored] = await f.store.listScores("guild", ["10"], 20);
  assert.equal(stored.year, 2032);
  assert.equal(stored.teamOneId, "a-indiana");
  assert.equal(stored.teamOneScore, 7);
  assert.equal(stored.teamTwoId, "z-iowa");
  assert.equal(stored.teamTwoScore, 38);
  assert.equal(stored.homeTeamId, "z-iowa");
  assert.equal((await f.loadAllPvpScores("guild", "20")).length, 1);
  assert.equal((await f.loadAllPvpScores("guild", "30")).length, 0);
});

test("conflicting results require a second confirmation and duplicate reports do not multiply", async () => {
  const f = setup();
  async function report(details) {
    f.setResponse({ isReport: true, details });
    const msg = f.message();
    await f.handleScoreMessage(msg, "Rob beat Jpatt", f.entries);
    const click = f.click(msg.payload.components[0].toJSON().components[0].custom_id);
    await f.handleScoreButton(click);
    return click;
  }
  await report({ ...partial, year: 2032 });
  const conflict = await report({ ...partial, year: 2032, teamOneScore: 40 });
  assert.match(conflict.payload.content, /different score/);
  assert.match(conflict.payload.content, /\*\*Current:\*\*[\s\S]*Rob \(Iowa\): \*\*38\*\*/);
  assert.match(conflict.payload.content, /\*\*Proposed:\*\*[\s\S]*Rob \(Iowa\): \*\*40\*\*/);
  assert.match(conflict.payload.content, /Home: Rob \(Iowa\)/);
  assert.equal((await f.store.listScores("guild", ["10"], 20))[0].teamTwoScore, 38);
  const replace = f.click(conflict.payload.components[0].toJSON().components[0].custom_id);
  await f.handleScoreButton(replace);
  assert.equal((await f.store.listScores("guild", ["10"], 20))[0].teamTwoScore, 40);
  const duplicate = await report({ ...partial, year: 2032, teamOneScore: 40 });
  assert.match(duplicate.payload.content, /already recorded/);
  assert.equal((await f.store.listScores("guild", ["10"], 20)).length, 1);
  const noHome = await report({ ...partial, year: 2032, teamOneScore: 40, homeTeamId: undefined });
  assert.match(noHome.payload.content, /already recorded/);
  assert.equal((await f.store.listScores("guild", ["10"], 20))[0].homeTeamId, "z-iowa");
});

test("stale replacement buttons require confirmation of the newly recorded score", async () => {
  const f = setup();
  async function report(score, reporter) {
    f.setResponse({ isReport: true, details: { ...partial, year: 2032, teamOneScore: score } });
    const msg = f.message("10", reporter);
    await f.handleScoreMessage(msg, "Rob beat Jpatt", f.entries);
    const interaction = f.click(msg.payload.components[0].toJSON().components[0].custom_id, reporter);
    await f.handleScoreButton(interaction);
    return interaction;
  }
  await report(38, "123");
  const firstConflict = await report(40, "123");
  const staleId = firstConflict.payload.components[0].toJSON().components[0].custom_id;
  const secondConflict = await report(42, "456");
  const secondReplace = f.click(secondConflict.payload.components[0].toJSON().components[0].custom_id, "456");
  await f.handleScoreButton(secondReplace);
  const stale = f.click(staleId);
  await f.handleScoreButton(stale);
  assert.match(stale.payload.content, /\*\*Current:\*\*[\s\S]*Rob \(Iowa\): \*\*42\*\*/);
  assert.match(stale.payload.content, /\*\*Proposed:\*\*[\s\S]*Rob \(Iowa\): \*\*40\*\*/);
  assert.equal((await f.store.listScores("guild", ["10"], 20))[0].teamTwoScore, 42);
  await f.handleScoreButton(f.click(stale.payload.components[0].toJSON().components[0].custom_id));
  assert.equal((await f.store.listScores("guild", ["10"], 20))[0].teamTwoScore, 40);
});

test("store atomically rejects a replacement against an outdated revision", async () => {
  const f = setup();
  const details = {
    year: 2032, week: "Week 2", teamOneId: "a-indiana", teamOneName: "Indiana",
    teamOneScore: 7, teamTwoId: "z-iowa", teamTwoName: "Iowa", teamTwoScore: 38,
  };
  const draft = (id, reporterId, score) => ({
    id, reporterId, guildId: "guild", channelId: "10",
    details: { ...details, teamTwoScore: score }, updatedAt: new Date().toISOString(),
  });
  await f.store.saveDraft(draft("first", "123", 38));
  assert.equal(await f.store.confirmDraft("first", "123", false, ["10"]), "saved");
  await f.store.saveDraft(draft("second", "456", 40));
  await f.store.saveDraft(draft("third", "789", 42));
  assert.equal(await f.store.confirmDraft("second", "456", true, ["10"], "first"), "saved");
  assert.equal(await f.store.confirmDraft("third", "789", true, ["10"], "first"), "conflict");
  assert.equal((await f.store.listScores("guild", ["10"], 20))[0].teamTwoScore, 40);
});

test("correcting, cancelling, and expiring drafts invalidates old confirmation buttons", async () => {
  const f = setup();
  f.setResponse({ isReport: true, details: { ...partial, year: 2032 } });
  const first = f.message();
  await f.handleScoreMessage(first, "Rob beat Jpatt 38-7", f.entries);
  const oldId = first.payload.components[0].toJSON().components[0].custom_id;
  f.setResponse({ isReport: true, details: { ...partial, year: 2032, teamOneScore: 39 } });
  const correction = f.message();
  await f.handleScoreMessage(correction, "actually 39", f.entries);
  const old = f.click(oldId);
  await f.handleScoreButton(old);
  assert.match(old.payload.content, /expired or been replaced/);
  assert.match(correction.payload.content, /Rob \(Iowa\): \*\*39\*\*/);
  const cancel = f.click(correction.payload.components[0].toJSON().components[1].custom_id);
  await f.handleScoreButton(cancel);
  assert.match(cancel.payload.content, /cancelled/);
  assert.equal((await f.store.listScores("guild", ["10"], 20)).length, 0);

  const next = f.message();
  await f.handleScoreMessage(next, "Rob beat Jpatt", f.entries);
  const draft = await f.store.getDraft("guild", "10", "123");
  await f.store.saveDraft({ ...draft, updatedAt: new Date(Date.now() - 25 * 3600000).toISOString() });
  const expired = f.click(next.payload.components[0].toJSON().components[0].custom_id);
  await f.handleScoreButton(expired);
  assert.match(expired.payload.content, /expired/);
  assert.equal((await f.store.listScores("guild", ["10"], 20)).length, 0);
});

test("unapproved channels cannot save reports and reset clears confirmed results", async () => {
  const f = setup();
  f.setResponse({ isReport: true, details: { ...partial, year: 2032 } });
  const denied = f.message("30");
  await f.handleScoreMessage(denied, "Rob beat Jpatt 38-7", f.entries);
  assert.match(denied.payload.content, /approved memory channel/);
  assert.equal((await f.store.listScores("guild", ["10", "30"], 20)).length, 0);

  const allowed = f.message();
  await f.handleScoreMessage(allowed, "Rob beat Jpatt 38-7", f.entries);
  await f.handleScoreButton(f.click(allowed.payload.components[0].toJSON().components[0].custom_id));
  f.store.clearMemory("123");
  assert.equal((await f.store.listScores("guild", ["10"], 20)).length, 1);
  f.store.clearMemory();
  assert.equal((await f.store.listScores("guild", ["10"], 20)).length, 0);
});
