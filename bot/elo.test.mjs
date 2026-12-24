import { NotFoundError, ServerError } from "cfb27-dynasty";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function loadModule(path, dependencies = {}) {
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(`(function(exports, require) {${compiled}\n})`, { console, structuredClone })(exports, (name) => {
    if (name in dependencies) return dependencies[name];
    throw new Error(`Unexpected dependency: ${name}`);
  });
  return exports;
}

const rollover = loadModule("../lib/season/rollover.ts");
const elo = loadModule("../lib/elo.ts", { "@/lib/season/rollover": rollover });
const coachName = loadModule("../lib/dynasty/coachName.ts");
const ledger = loadModule("./eloLedger.ts", { "@/lib/elo": elo });

const NAMES = { 1: "alpha", 2: "bravo", 3: "charlie", 4: "delta" };
const LEAGUE = 7;

function side(userId, score) {
  return { team: `Team ${userId}`, team_key: userId * 10, score, user_id: userId, user_name: NAMES[userId] };
}

function game(key, season, week, home, away, overrides = {}) {
  return {
    key, season, week, displayed_week: `Week ${week}`, played: true,
    home: side(...home), away: side(...away), ...overrides,
  };
}

function title(season, winner, loser, overrides = {}) {
  const team = (user, score) => ({ name: `Team ${user}`, team_key: user * 10, user: NAMES[user], score });
  return {
    kind: "national_championship", title: "National Championships", season, conference: "",
    team: team(...winner), opponent: team(...loser), ...overrides,
  };
}

const link = (discordUserId, memberUserId) =>
  ({ discordUserId, leagueId: LEAGUE, memberUserId, teamKey: memberUserId * 10 });
const members = [1, 2, 3, 4].map((id) =>
  ({ user_id: id, user_name: NAMES[id], team_key: id * 10, team_name: `Team ${id}` }));

function fixture({ seasons, schedules, history = [], links, notes = false }) {
  const store = new (loadModule("./store/eloStore.ts", {
    "@/lib/elo": elo, "@/lib/dynasty/coachName": coachName, "@/lib/supabase/service": {},
  }).InMemoryEloStore)();
  const { InMemoryDynastyAdvanceStore } = loadModule("./store/dynastyAdvanceStore.ts", {
    "@/lib/supabase/service": {},
    "@/bot/store/memberUserId": loadModule("./store/memberUserId.ts", {}),
  });
  const advance = new InMemoryDynastyAdvanceStore();
  const data = {
    seasons, schedules, history, links, notes, kFactor: 24, version: 1, failSeason: undefined,
    failHistory: undefined, failSeasons: undefined,
  };
  const requests = [];
  const sent = [];
  const logs = [];
  const wrap = (value) => ({ league_id: LEAGUE, data: value });
  const service = loadModule("./elo.ts", {
    "@/lib/dynasty/coachName": coachName,
    "cfb27-dynasty": { NotFoundError },
    "@/lib/elo": elo,
    "@/bot/eloLedger": ledger,
    "@/bot/channels": { fetchSendableTextChannel: async () => ({ send: async (value) => sent.push(value) }) },
    "@/bot/config": {
      getEloKFactor: () => data.kFactor,
      areEloMovementNotesEnabled: () => data.notes,
      getAnnounceChannelId: () => "announce",
    },
    "@/bot/dynastyStatus": { getDynastyApiClient: () => ({
      listSeasons: async () => {
        if (data.failSeasons) throw data.failSeasons;
        return wrap(data.seasons);
      },
      listSchedule: async ({ season, user_games }) => {
        assert.equal(user_games, true);
        if (season === data.failSeason) throw new Error("offline");
        requests.push(season);
        return wrap(data.schedules[season] ?? []);
      },
      listLeagueHistory: async () => {
        if (data.failHistory) throw data.failHistory;
        return wrap(data.history);
      },
    }) },
    "@/bot/logger": {
      logBot: (value) => logs.push(value), logWarn: () => {}, logError: (_text, error) => { throw error; },
    },
    "@/bot/store/dynastyAdvanceStore": { getDynastyAdvanceStore: () => advance },
    "@/bot/store/dynastyMemberLinks": { getDynastyMemberLinkStore: () => ({ listForLeague: async () => data.links }) },
    "@/bot/store/eloStore": { getEloStore: () => store },
  });
  const sync = (roster = members) => service.syncEloRankings({}, {
    links: data.links,
    response: { league_id: LEAGUE, data_version: data.version++, data: roster },
  });
  return { service, store, data, requests, sent, logs, sync };
}

const rating = (rankings, id) => rankings.rankings.find((entry) => entry.discordUserId === id)?.rating;

test("Elo moves evenly matched coaches by half of K and rewards upsets more", () => {
  assert.equal(elo.eloWinProbability(1500, 1500), 0.5);
  assert.ok(Math.abs(elo.eloWinProbability(1900, 1500) - 10 / 11) < 1e-9);
  const games = ledger.ingestSchedule([], [
    game(1, 2030, 1, [1, 20], [2, 10]),
    game(2, 2030, 2, [2, 20], [1, 10]),
  ]);
  const { history } = elo.replayEloGames(games, [], 24);
  assert.equal(history[0].ratingAfter, 1512);
  assert.equal(history[1].ratingAfter, 1488);
  const upset = history.find((entry) => entry.week === 2 && entry.result === "win");
  assert.ok(upset.ratingAfter - upset.ratingBefore > 12);
});

test("backfill walks every season in order and rates only user-vs-user games", async () => {
  const cpu = { team: "CPU", team_key: 99, score: 3, user_id: -1 };
  const { service, sync, requests } = fixture({
    seasons: [2032, 2030, 2031],
    schedules: {
      2030: [game(5, 2030, 2, [2, 21], [1, 14]), game(9, 2030, 1, [1, 21], [2, 14])],
      2031: [game(1, 2031, 1, [1, 50], [2, 0], { away: cpu })],
      2032: [game(1, 2032, 1, [1, 0], [2, 0], { played: false })],
    },
    links: [link("a", 1), link("b", 2), link("c", 3)],
  });
  await sync();
  assert.deepEqual(requests, [2030, 2031, 2032]);
  const rankings = await service.getEloRankings(LEAGUE);
  assert.equal(rankings.recentChanges.length, 4);
  assert.equal(rankings.recentChanges.at(-1).week, 1);
  assert.equal(rankings.rankings.map((entry) => entry.discordUserId).join(), "b,c,a");
  assert.equal(rating(rankings, "c"), 1500);
  assert.ok(rating(rankings, "b") > 1500 && rating(rankings, "a") < 1500);
  assert.equal(rankings.rankings[0].rankChange, 2);
});

test("history titles need two users and are not counted twice", () => {
  const schedule = [
    game(1, 2030, 1, [1, 30], [2, 20]),
    game(2, 2030, 20, [2, 17], [1, 24], { displayed_week: "National Championship" }),
  ];
  const cpu = title(2028, [1, 10], [2, 7]);
  delete cpu.opponent.user;
  const entries = [
    title(2030, [1, 24], [2, 17], { coach: "Coach Alpha" }), title(2029, [2, 10], [1, 7]), cpu,
    title(2029, [2, 14], [1, 7], { kind: "conference_championship", conference: "SEC" }),
    title(2029, [2, 14], [1, 7], { kind: "award" }),
  ];
  let games = ledger.ingestHistory(ledger.ingestSchedule([], schedule), entries);
  games = ledger.ingestHistory(ledger.ingestSchedule(games, schedule), entries);
  assert.equal(elo.sortEloGames(games).map((entry) => entry.gameKey).join(), [
    "history:2029:conference_championship:sec", "history:2029:national_championship",
    "schedule:2030:1", "schedule:2030:2",
  ].join());
  const final = games.find((entry) => entry.gameKey === "schedule:2030:2");
  assert.equal(final.sideTwo.coachName, "Coach Alpha");
});

test("unmatched history joins a member once they register their coach name", async () => {
  const { service, sync, data } = fixture({
    seasons: [2031], schedules: {},
    history: [title(2029, [1, 28], [2, 21], {
      coach: "Coach T. Smith", team: { name: "Team 1", team_key: 10, user: "old-account" },
    })],
    links: [link("b", 2)],
  });
  await sync();
  let rankings = await service.getEloRankings(LEAGUE);
  assert.equal(rankings.unregistered[0].name, "Coach T. Smith");
  assert.equal(rankings.unregistered[0].rating, 1512);

  data.links = [link("a", 1), link("b", 2)];
  await service.refreshEloCoaches(LEAGUE);
  assert.equal(rating(await service.getEloRankings(LEAGUE), "a"), 1500);
  const registered = await service.registerEloCoach({ leagueId: LEAGUE, discordUserId: "a", coachName: "coach t smith" });
  assert.equal(registered.result, "saved");
  rankings = await service.getEloRankings(LEAGUE);
  assert.equal(rating(rankings, "a"), 1512);
  assert.equal(rankings.unregistered.length, 0);

  const taken = await service.registerEloCoach({ leagueId: LEAGUE, discordUserId: "b", coachName: "Coach T Smith" });
  assert.equal(taken.result, "taken");
  const missing = await service.registerEloCoach({ leagueId: LEAGUE, discordUserId: "z", coachName: "Someone" });
  assert.equal(missing.result, "unregistered");
});

test("ratings follow the Discord member and a replacement starts at 1500", async () => {
  const { service, sync, data, logs } = fixture({
    seasons: [2030], schedules: { 2030: [game(1, 2030, 1, [1, 20], [2, 10])] },
    links: [link("a", 1), link("b", 2)],
  });
  await sync();
  data.links = [link("new", 1), link("b", 2)];
  await service.refreshEloCoaches(LEAGUE);
  let rankings = await service.getEloRankings(LEAGUE);
  assert.equal(rating(rankings, "new"), 1500);
  assert.equal(rating(rankings, "a"), undefined);
  assert.equal(rating(rankings, "b"), 1488);

  await service.registerEloCoach({ leagueId: LEAGUE, discordUserId: "new", confirm: false, transferFromMemberId: 1 });
  rankings = await service.getEloRankings(LEAGUE);
  assert.equal(rating(rankings, "new"), 1512);

  await sync(members.map((member) => member.user_id === 1 ? { ...member, user_id: 5, user_name: "echo" } : member));
  assert.ok(logs.some((entry) => /Team 1 is now coached by echo \(previously alpha\)/.test(entry)));
});

test("renaming a coach keeps earlier titles until a commissioner moves them", async () => {
  const { service, sync, data } = fixture({
    seasons: [2031], schedules: {},
    history: [title(2029, [1, 28], [2, 21], {
      coach: "Smith", team: { name: "Team 1", team_key: 10, user: "old-account" },
    })],
    links: [link("a", 1), link("b", 2)],
  });
  await sync();
  await service.registerEloCoach({ leagueId: LEAGUE, discordUserId: "a", coachName: "Smith" });
  await service.registerEloCoach({ leagueId: LEAGUE, discordUserId: "a", coachName: "Jones" });
  assert.equal(rating(await service.getEloRankings(LEAGUE), "a"), 1512);

  data.links.push(link("c", 3));
  await service.registerEloCoach({
    leagueId: LEAGUE, discordUserId: "c", coachName: "Smith", transferFromMemberId: 3,
  });
  const rankings = await service.getEloRankings(LEAGUE);
  assert.equal(rating(rankings, "a"), 1500);
  assert.equal(rating(rankings, "c"), 1512);
});

test("a member who joined since the last sync is registered under their real name", async () => {
  const { service, sync, data } = fixture({ seasons: [2030], schedules: {}, links: [link("a", 1)] });
  await sync();
  data.links.push(link("z", 9));
  const joined = { user_id: 9, user_name: "zed", team_key: 90, team_name: "Team 9" };
  const { coach } = await service.registerEloCoach({
    leagueId: LEAGUE, discordUserId: "z", members: [...members, joined],
  });
  assert.equal(coach.coachName, "zed");
});

test("an interrupted backfill resumes and stays hidden until it finishes", async () => {
  const { service, sync, data, requests } = fixture({
    seasons: [2028, 2029, 2030, 2031],
    schedules: { 2028: [game(1, 2028, 1, [1, 20], [2, 10])], 2031: [game(1, 2031, 1, [1, 20], [2, 10])] },
    links: [link("a", 1), link("b", 2)],
  });
  data.failSeason = 2030;
  await assert.rejects(sync(), /offline/);
  assert.equal(await service.getEloRankings(LEAGUE), undefined);
  data.failSeason = undefined;
  await sync();
  assert.deepEqual(requests, [2028, 2029, 2030, 2031]);
  assert.equal((await service.getEloRankings(LEAGUE)).recentChanges.length, 4);

  data.kFactor = 48;
  await sync();
  assert.deepEqual(requests.slice(4), [2030, 2031]);
  assert.equal((await service.getEloRankings(LEAGUE)).recentChanges.at(-1).ratingAfter, 1524);
});

test("live results update ratings once, correct mistakes, and post one weekly note", async () => {
  const { service, store, sync, data, sent } = fixture({
    seasons: [2030], schedules: { 2030: [
      game(1, 2030, 1, [1, 20], [2, 10]),
      game(2, 2030, 2, [2, 0], [1, 0], { played: false }),
      game(3, 2030, 2, [3, 0], [4, 0], { played: false }),
    ] },
    links: [link("a", 1), link("b", 2), link("c", 3), link("d", 4)], notes: true,
  });
  await sync();
  assert.equal(sent.length, 0);
  const { revision } = await store.load(LEAGUE);
  await sync();
  assert.equal((await store.load(LEAGUE)).revision, revision);

  data.schedules[2030][1] = game(2, 2030, 2, [2, 10], [1, 30]);
  await sync();
  assert.equal(sent.length, 0);
  data.schedules[2030][1] = game(2, 2030, 2, [2, 30], [1, 10]);
  data.schedules[2030][2] = game(3, 2030, 2, [3, 30], [4, 10]);
  await sync();
  await sync();
  assert.equal(sent.length, 1);
  assert.match(sent[0].content, /Elo movement: 2030 Week 2/);
  assert.equal(sent[0].allowedMentions.parse.length, 0);
  const rankings = await service.getEloRankings(LEAGUE);
  assert.ok(rating(rankings, "b") > rating(rankings, "a"));
});

test("matchups and chat context use current ratings", async () => {
  const { service, sync } = fixture({
    seasons: [2030], schedules: { 2030: [game(1, 2030, 1, [1, 20], [2, 10])] },
    links: [link("a", 1), link("b", 2)],
  });
  await sync();
  const rankings = await service.getEloRankings();
  const matchup = service.getEloMatchup(rankings, "a", "b");
  assert.ok(matchup.coachOneWinProbability > 0.5);
  assert.equal(matchup.coachOneWinProbability + matchup.coachTwoWinProbability, 1);
  assert.equal(service.getEloMatchup(rankings, "a", "missing"), undefined);
  const context = service.formatEloContext(rankings, new Map([[1, "Iowa"]]));
  assert.match(context, /"rank":1,"coach":"alpha".*"current_team":"Iowa","elo":1512,"record":"1-0","rating_change":12/);
});

test("coach-name mentions register only the speaker", async () => {
  const calls = [];
  const registration = loadModule("./coachRegistration.ts", {
    "@/bot/dynastyStatus": { getDynastyStatusSnapshot: async () => ({ response: { league_id: LEAGUE, data: members } }) },
    "@/bot/elo": { registerEloCoach: async (options) => {
      calls.push(options);
      return { result: "saved", coach: { coachName: options.coachName ?? "alpha" } };
    } },
    "@/bot/logger": { logError: (_text, error) => { throw error; } },
  });
  const replies = [];
  const message = { author: { id: "a" }, reply: async (value) => replies.push(value) };
  assert.equal(await registration.handleCoachNameMessage(message, "My coach name is T. O'Neil Jr."), true);
  assert.equal(await registration.handleCoachNameMessage(message, "confirm my coach name"), true);
  assert.equal(await registration.handleCoachNameMessage(message, "my coach name is @everyone"), true);
  assert.equal(await registration.handleCoachNameMessage(message, "what is my coach name?"), false);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].discordUserId, "a");
  assert.equal(calls[0].coachName, "T. O'Neil Jr");
  assert.equal(calls[1].coachName, undefined);
  assert.match(replies[2].content, /just your in-game coach name/);
});

const HISTORY_MISSING_LOG = "Dynasty API has no league history yet; Elo uses schedule results only.";

test("a fresh league without league history still backfills Elo from schedules", async () => {
  const { service, sync, data, logs } = fixture({
    seasons: [2030], schedules: { 2030: [] }, links: [link("a", 1), link("b", 2)],
  });
  data.failHistory = new NotFoundError(404, "not_found", "no league history read yet");
  await sync();
  const rankings = await service.getEloRankings(LEAGUE);
  assert.ok(rankings);
  assert.equal(rating(rankings, "a"), 1500);
  assert.equal(rating(rankings, "b"), 1500);
  assert.equal(logs.filter((entry) => entry === HISTORY_MISSING_LOG).length, 1);
  await sync();
  assert.equal(logs.filter((entry) => entry === HISTORY_MISSING_LOG).length, 1);
  assert.equal(logs.some((entry) => /Elo backfill rated 0/.test(entry)), true);

  // History is read later: titles are ingested and ratings update.
  data.failHistory = undefined;
  data.history = [title(2029, [1, 28], [2, 21])];
  await sync();
  const updated = await service.getEloRankings(LEAGUE);
  assert.equal(rating(updated, "a"), 1512);
  assert.equal(rating(updated, "b"), 1488);
  assert.equal(logs.filter((entry) => entry === HISTORY_MISSING_LOG).length, 1);
});

test("a league history error other than 404 still fails the Elo sync", async () => {
  for (const failure of [new ServerError(503, "unavailable", "history down"), new Error("offline")]) {
    const { service, sync, data } = fixture({ seasons: [2030], schedules: { 2030: [] }, links: [link("a", 1)] });
    data.failHistory = failure;
    await assert.rejects(sync(), (error) => error === failure);
    assert.equal(await service.getEloRankings(LEAGUE), undefined);
  }
});

test("a seasons failure still fails the Elo sync on a fresh league", async () => {
  const { service, sync, data } = fixture({ seasons: [2030], schedules: {}, links: [link("a", 1)] });
  data.failSeasons = new Error("seasons offline");
  data.failHistory = new NotFoundError(404, "not_found", "no league history read yet");
  await assert.rejects(sync(), /seasons offline/);
  assert.equal(await service.getEloRankings(LEAGUE), undefined);
});
