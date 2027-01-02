import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import ts from "typescript";
import { AuthenticationError, ConnectionError, NotFoundError, RateLimitError, ServerError } from "cfb27-dynasty";

const nodeRequire = createRequire(import.meta.url);

/** Load real modules recursively, replacing only the given dependencies. */
function createLoader(overrides) {
  const modules = new Map();
  const loadFrom = (name, fromDir = null) => {
    if (name in overrides) return overrides[name];
    let resolved = name;
    if (name.startsWith("./") || name.startsWith("../")) {
      if (!fromDir) return nodeRequire(name);
      const joined = new URL(name, new URL(`../${fromDir}/`, import.meta.url));
      const root = new URL("../", import.meta.url);
      if (joined.pathname.endsWith(".json")) {
        return JSON.parse(readFileSync(joined, "utf8"));
      }
      resolved = "@/" + joined.pathname.slice(root.pathname.length).replace(/\.ts$/, "");
    } else if (!name.startsWith("@/")) {
      return nodeRequire(name);
    }
    if (resolved in overrides) return overrides[resolved];
    if (!modules.has(resolved)) {
      const exports = {};
      modules.set(resolved, exports);
      const rel = resolved.slice(2);
      const dir = rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "";
      const source = readFileSync(new URL(`../${rel}.ts`, import.meta.url), "utf8");
      const compiled = ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
      }).outputText;
      new Function("exports", "require", compiled)(exports, (child) => loadFrom(child, dir));
    }
    return modules.get(resolved);
  };
  return (name) => loadFrom(name, null);
}

let nextKey = 1;
function player(teamKey, position, overall, extra = {}) {
  const key = nextKey++;
  return {
    player_key: key, team_key: teamKey, name: `Player ${key}`, position, overall,
    class_year: "JR", redshirt: "", dev_trait: "Normal", period_id: 7, ...extra,
  };
}

function member(teamKey, teamName, userName = `user${teamKey}`) {
  return { team_key: teamKey, team_name: teamName, user_name: userName, user_id: teamKey };
}

const MEMBERS = [member(1, "Iowa"), member(2, "Oregon"), member(3, "Boise State", "TeamKiller")];
function rosters() {
  return [
    player(1, "QB", 90, { dev_trait: "Elite" }), player(1, "WR", 95), player(1, "WR", 70),
    player(2, "QB", 80, { dev_trait: "Star" }), player(2, "WR", 86), player(2, "WR", 85), player(2, "WR", 84),
    player(3, "QB", 70, { dev_trait: "Impact" }), player(3, "WR", 60),
  ];
}

function fixture({ players = rosters(), members = MEMBERS, image, channelId = "roster-channel" } = {}) {
  const state = { rosterCalls: 0, errors: [], logs: [], images: [], players, careersError: new Error("careers offline") };
  const { InMemoryDynastyAdvanceStore } = createLoader({ "@/lib/supabase/service": {} })("@/bot/store/dynastyAdvanceStore");
  const advanceStore = new InMemoryDynastyAdvanceStore();
  const load = createLoader({
    // The real accessor keeps one store per process, which would leak between tests.
    "@/bot/store/dynastyAdvanceStore": { getDynastyAdvanceStore: () => advanceStore },
    "@/bot/store/dynastyMemberLinks": {
      getDynastyMemberLinkStore: () => ({
        listForLeague: async () => [
          { discordUserId: "u1", leagueId: 5, memberUserId: 101, teamKey: 1, displayName: "Rob" },
          { discordUserId: "u2", leagueId: 5, memberUserId: 102, teamKey: 2, displayName: "Tony" },
        ],
      }),
    },
    "@/lib/supabase/service": { hasSupabaseServiceCredentials: () => false },
    "@/bot/config": {
      getDynastyApiKey: () => "key",
      getMemoryChannelIds: () => ["10"],
      getRosterAnalysisChannelId: () => channelId,
    },
    "@/bot/logger": { logBot: (...args) => state.logs.push(args), logWarn() {}, logError: (...args) => state.errors.push(args) },
    "@/bot/dynastyStatus": {
      getDynastyMembersResponse: async () => ({ league_id: 5, data: members }),
      getDynastyApiClient: () => ({
        listRosters: async () => {
          state.rosterCalls++;
          if (state.rosterError) throw state.rosterError;
          return { league_id: 5, season: 2030, data_version: 1, data: state.players };
        },
        listCareers: async () => { if (state.careersError) throw state.careersError; return { league_id: 5, data: [] }; },
      }),
    },
    "@/bot/channels": { fetchSendableTextChannel: async () => state.channel },
    "@/lib/grok/rosterTalent": { generateRosterTalentImage: async (...args) => {
      state.images.push(args);
      return image ? image() : Buffer.from("jpg");
    } },
  });
  return { state, load };
}

const { buildRosterTalentReport } = createLoader({ "@/lib/grok/client": {} })("@/lib/roster/talent");
const build = (extra) => buildRosterTalentReport({
  leagueId: 5, season: 2030, dataVersion: 1, members: MEMBERS, players: rosters(),
  links: [{ memberUserId: 101, teamKey: 1, displayName: "Rob" }],
  ...extra,
});

test("aggregates traits, averages, and cumulative depth and ranks teams", () => {
  const report = build();
  const [iowa, oregon] = report.teams;
  assert.deepEqual(report.teams.map((team) => team.teamName), ["Iowa", "Oregon", "Boise State"]);
  assert.equal(iowa.ownerName, "Rob");
  assert.deepEqual(iowa.devTraits, { elite: 1, star: 0, impact: 0, normal: 2, other: 0 });
  assert.equal(iowa.positionGroups.WR.averageOverall, 82.5);
  assert.equal(iowa.positionGroups.TE.averageOverall, null);
  assert.deepEqual(oregon.positionGroups.WR.depth, { atLeast85: 2, atLeast80: 3, atLeast75: 3 });
  assert.deepEqual(report.positionRankings.WR, [2, 1, 3]);
});

test("reports missing rosters and unknown positions, and skips the sync account", () => {
  const report = build({
    members: [...MEMBERS, member(4, "Florida"), member(9, "Sync", "pc-sync-01")],
    players: [...rosters(), player(1, "XYZ", 99), player(9, "QB", 99)],
  });
  assert.deepEqual(report.teamsWithoutRoster, [{ teamKey: 4, teamName: "Florida" }]);
  assert.deepEqual(report.unmappedPositions, ["XYZ"]);
  assert.equal(report.teams.find((team) => team.teamKey === 1).playerCount, 4);
  assert.equal(report.teams.some((team) => team.teamKey === 9), false);
});

test("returning notes count only players who appeared for the same school last season", () => {
  const players = [
    player(1, "QB", 90, { class_year: "SR" }), player(1, "WR", 85), player(1, "WR", 82),
    player(1, "TE", 81, { class_year: "SR", redshirt: "CU" }),
  ];
  const career = (index, school, games) => ({
    player_key: players[index].player_key, seasons: [{ season: 2029, school, games_played: games }],
  });
  const [team] = build({ players, careers: [career(0, "Iowa", 12), career(1, "Texas", 12), career(2, "Iowa", 0)] }).teams;
  assert.equal(team.returning.returningContributors, 1);
  assert.equal(team.returning.seniors, 1);
  assert.equal(build({ players }).teams[0].returning.returningContributors, null);
});

test("roster reports are cached, shared between callers, and not cached on failure", async () => {
  const { state, load } = fixture();
  const { getRosterTalentReport } = load("@/bot/rosterTalent");
  state.rosterError = new Error("offline");
  await assert.rejects(getRosterTalentReport(), /offline/);
  state.rosterError = undefined;
  const [one, two] = await Promise.all([getRosterTalentReport(), getRosterTalentReport()]);
  assert.equal(one, two);
  assert.equal(await getRosterTalentReport(), one);
  assert.equal(state.rosterCalls, 2);
  await getRosterTalentReport({ cacheMaxAgeMs: 0 });
  assert.equal(state.rosterCalls, 3);
});

test("intent detection accepts roster questions and leaves other chat alone", () => {
  const { parseRosterTalentRequest } = fixture().load("@/bot/rosterTalentChat");
  for (const text of [
    "compare rosters", "roster compare", "talent comparison", "talent breakdown", "positional strength",
    "who's deepest at WR", "who’s deepest at WR?", "which team has the best secondary", "who has the most elite players",
    "how does my roster stack up", "rank the offensive lines by strength", "compare the QBs",
  ]) assert.ok(parseRosterTalentRequest(text), text);
  for (const text of [
    "Iowa beat Oregon 35-14", "who will win, the best roster or the best coach?", "rank each member by winning percentage",
    "who has the best recruiting class", "who is the best coach", "best QB of all time", "hello there",
    "who has the most wins", "Derek coached Iowa in 2030", "how does Iowa compare to Oregon", "compare the odds for Iowa and Oregon",
    "what's the best way to beat cover 2", "my QB threw 4 picks",
  ]) assert.equal(parseRosterTalentRequest(text), undefined, text);
  assert.deepEqual(parseRosterTalentRequest("who's deepest at WR"), { groups: ["WR"], by: "depth", wantsVisual: false });
});

function chatMessage(channelId = "10") {
  const replies = [];
  return {
    replies, channelId, author: { id: "u2" }, mentions: { users: new Map([["bot", {}]]) },
    reply: async (payload) => { replies.push(payload); },
  };
}
const LINKS = [{ discordUserId: "u2", leagueId: 5, memberUserId: 2, teamKey: 2 }];

test("chat answers by reply in approved channels only", async () => {
  const { state, load } = fixture();
  const { handleRosterTalentRequest } = load("@/bot/rosterTalentChat");
  const denied = chatMessage("99");
  await handleRosterTalentRequest(denied, "compare rosters", LINKS);
  assert.match(denied.replies[0].content, /approved memory channel/);
  assert.equal(state.rosterCalls, 0);

  const ignored = chatMessage();
  assert.equal(await handleRosterTalentRequest(ignored, "hello", LINKS), undefined);
  assert.equal(ignored.replies.length, 0);

  const allowed = chatMessage();
  await handleRosterTalentRequest(allowed, "who's deepest at WR", LINKS);
  assert.match(allowed.replies[0].content, /Deepest: Oregon \(Tony\)\. Thinnest: Boise State/);
  assert.deepEqual(allowed.replies[0].allowedMentions.parse, []);
  assert.match(allowed.replies[0].files[0].attachment.toString(), /## Team breakdowns/);
});

test("chat narrows to named or linked teams without misreading ordinary words", async () => {
  const { handleRosterTalentRequest } = fixture().load("@/bot/rosterTalentChat");
  const ask = async (text) => (await handleRosterTalentRequest(chatMessage(), text, LINKS)).content;
  for (const text of ["give me a talent breakdown", "can i see a team roster comparison"]) {
    const content = await ask(text);
    for (const team of ["Iowa", "Oregon", "Boise State"]) assert.ok(content.includes(`**${team} (`), `${text}: ${team}`);
  }
  const mine = await ask("how does my roster stack up");
  assert.match(mine, /#2 Oregon/);
  assert.doesNotMatch(mine, /Iowa/);
  assert.match(await ask("break down TeamKiller's roster"), /#3 Boise State/);
  assert.match(await ask("compare 2028 rosters"), /only compare the latest rosters \(2030\)/);
});

test("requested visuals follow the answer's ranking and failures are reported", async () => {
  const { state, load } = fixture({ image: () => { throw new Error("image offline"); } });
  const { handleRosterTalentRequest, sendRosterTalentVisual } = load("@/bot/rosterTalentChat");
  const message = chatMessage();
  assert.equal((await handleRosterTalentRequest(message, "compare rosters", LINKS)).visual, undefined);
  const { visual } = await handleRosterTalentRequest(message, "who's deepest at WR? make a graphic", LINKS);
  await sendRosterTalentVisual(message, visual);
  assert.deepEqual(state.images[0][1].map((team) => team.teamName), ["Oregon", "Iowa", "Boise State"]);
  assert.match(message.replies.at(-1).content, /couldn't create the image/);
});

test("a roster API failure gets a clear reply", async () => {
  const { state, load } = fixture();
  state.rosterError = new Error("offline");
  const message = chatMessage();
  await load("@/bot/rosterTalentChat").handleRosterTalentRequest(message, "compare rosters", LINKS);
  assert.match(message.replies[0].content, /couldn't load roster data/);
  assert.equal(state.errors.some(([, error]) => error.message === "offline"), true);
});

function weekSnapshot(text, { id = 7, ageHours = 0 } = {}) {
  return {
    periodDisplayName: text,
    response: { league_id: 5, period: {
      id, season: 2030, season_text: `2030 ${text}`,
      first_seen_at: new Date(Date.now() - ageHours * 3_600_000).toISOString(),
    } },
  };
}

function recordingChannel(state) {
  const posts = [];
  const replies = [];
  state.channel = { send: async (payload) => {
    if (state.sendError) throw state.sendError;
    posts.push(payload);
    return { reply: async (reply) => { replies.push(reply); } };
  } };
  return { posts, replies };
}

test("the Week 0 report posts once per season, only in Preseason or Week 0", async () => {
  const { state, load } = fixture();
  const { posts, replies } = recordingChannel(state);
  const { processRosterAnalysis } = load("@/bot/rosterAnalysis");
  await processRosterAnalysis({}, weekSnapshot("Wk 5"));
  assert.equal(posts.length, 0);
  await processRosterAnalysis({}, weekSnapshot("Preseason"));
  await processRosterAnalysis({}, weekSnapshot("Wk 1"));
  assert.equal(posts.length, 1);
  assert.equal(replies.length, 1);
  for (const team of ["Iowa", "Oregon", "Boise State"]) {
    assert.ok(posts[0].embeds[0].fields.some((field) => field.name.includes(team)), team);
  }
});

test("a fresh dynasty's preseason stage posts the season roster report", async () => {
  const { state, load } = fixture();
  const { posts } = recordingChannel(state);
  const { processRosterAnalysis } = load("@/bot/rosterAnalysis");
  await processRosterAnalysis({}, weekSnapshot("PRE Wk 1"));
  assert.equal(posts.length, 1);
  await processRosterAnalysis({}, weekSnapshot("PRE Wk 2", { id: 8 }));
  assert.equal(posts.length, 1);
});

test("the Week 0 report waits for current rosters, then posts naming outdated teams", async () => {
  const players = rosters().map((item) => item.team_key === 2 ? { ...item, period_id: 6 } : item);
  const { state, load } = fixture({ players });
  const { posts } = recordingChannel(state);
  const { processRosterAnalysis } = load("@/bot/rosterAnalysis");
  await processRosterAnalysis({}, weekSnapshot("Wk 1"));
  assert.equal(posts.length, 0);
  await processRosterAnalysis({}, weekSnapshot("Wk 1", { ageHours: 13 }));
  assert.match(posts[0].embeds[0].description, /not yet updated for Wk 1: Oregon\./);
});

test("the Week 0 report retries failed posts but not failed images", async () => {
  const { state, load } = fixture({ image: () => { throw new Error("image offline"); } });
  const { posts } = recordingChannel(state);
  const { processRosterAnalysis } = load("@/bot/rosterAnalysis");
  state.sendError = new Error("discord offline");
  await assert.rejects(processRosterAnalysis({}, weekSnapshot("Wk 1")), /discord offline/);
  state.sendError = undefined;
  await processRosterAnalysis({}, weekSnapshot("Wk 1"));
  await processRosterAnalysis({}, weekSnapshot("Wk 1"));
  assert.equal(posts.length, 1);
  assert.equal(state.images.length, 1);
});

test("an unset channel disables the Week 0 report", async () => {
  const { state, load } = fixture({ channelId: "" });
  await load("@/bot/rosterAnalysis").processRosterAnalysis({}, weekSnapshot("Wk 1"));
  assert.equal(state.rosterCalls, 0);
});

test("a full league stays within Discord limits and the attachment keeps every team", () => {
  const members = Array.from({ length: 32 }, (_, i) => member(i + 1, `Very Long University Name ${i + 1}`));
  const positions = ["QB", "RB", "WR", "TE", "LT", "DT", "MLB", "CB", "K"];
  const report = build({ members, players: members.flatMap((m) => positions.map((p) => player(m.team_key, p, 80))) });
  const ui = fixture().load("@/bot/ui/rosterTalentMessage");
  const groups = Object.keys(report.positionRankings);
  for (const content of [
    ui.formatLeagueTalent(report), ui.formatPositionTalent(report, groups, "depth"), ui.formatTeamTalent(report, report.teams),
  ]) assert.ok(content.length <= 1_900, `${content.length}`);
  const { embeds: [embed], files } = ui.buildRosterAnalysisMessage(report, "Week 0");
  const total = embed.title.length + embed.description.length + embed.footer.text.length +
    embed.fields.reduce((sum, field) => sum + field.name.length + field.value.length, 0);
  assert.ok(total <= 6_000 && embed.description.length <= 4_096 && embed.fields.length <= 25);
  assert.ok(embed.fields.every((field) => field.value.length <= 1_024));
  const text = files[0].attachment.toString();
  for (const m of members) assert.match(text, new RegExp(`### \\d+\\. ${m.team_name} \\(`));
});

test("Grok Imagine requests go to the configured host and decode the image", async (t) => {
  const saved = { ...process.env };
  t.after(() => { process.env = saved; });
  process.env.XAI_API_KEY = "test-key";
  process.env.XAI_API_BASE_URL = "https://grok.example/v1/chat/completions";
  delete process.env.XAI_IMAGE_API_URL;
  const fetchMock = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ data: [{ b64_json: Buffer.from("image").toString("base64") }] }));
  const { generateImage } = createLoader({})("@/lib/grok/client");
  assert.equal((await generateImage({ feature: "roster_talent" }, "prompt", "16:9")).buffer.toString(), "image");
  assert.equal(String(fetchMock.mock.calls[0].arguments[0]), "https://grok.example/v1/images/generations");
  assert.equal(JSON.parse(fetchMock.mock.calls[0].arguments[1].body).aspect_ratio, "16:9");
  process.env.XAI_IMAGE_API_URL = "https://images.example/v1/images/generations";
  const explicitClient = createLoader({})("@/lib/grok/client");
  await explicitClient.generateImage({ feature: "roster_talent" }, "prompt");
  assert.equal(String(fetchMock.mock.calls[1].arguments[0]), process.env.XAI_IMAGE_API_URL);
  fetchMock.mock.mockImplementation(async () => new Response("no", { status: 500 }));
  await assert.rejects(generateImage({ feature: "roster_talent" }, "prompt"), /Grok image API error \(500/);
});

test("roster analysis handles 404 not_synced quietly once per outage and re-arms after recovery", async () => {
  delete globalThis.rosterNotSyncedLogged;
  const { state, load } = fixture();
  const { posts } = recordingChannel(state);
  const { processRosterAnalysis } = load("@/bot/rosterAnalysis");
  state.rosterError = new NotFoundError(404, "not_synced", "this dynasty hasn't synced yet");
  state.careersError = new NotFoundError(404, "not_synced", "this dynasty hasn't synced yet");

  await processRosterAnalysis({}, weekSnapshot("Preseason"));
  await processRosterAnalysis({}, weekSnapshot("Preseason"));
  await processRosterAnalysis({}, weekSnapshot("Preseason"));
  assert.equal(posts.length, 0);
  assert.equal(state.errors.length, 0);
  assert.equal(state.logs.filter(([msg]) => /aren't synced yet/.test(msg)).length, 1);

  // Recovery posts the report and resets the once-per-outage flag.
  state.rosterError = undefined;
  state.careersError = undefined;
  await processRosterAnalysis({}, weekSnapshot("Preseason"));
  assert.equal(posts.length, 1);

  // A subsequent season's not_synced outage logs the info line again.
  state.rosterError = new NotFoundError(404, "not_synced", "not synced yet");
  const nextSeason = weekSnapshot("Preseason");
  nextSeason.response.period.season = 2031;
  nextSeason.response.period.season_text = "2031 Preseason";
  await processRosterAnalysis({}, nextSeason);
  assert.equal(state.logs.filter(([msg]) => /aren't synced yet/.test(msg)).length, 2);
  delete globalThis.rosterNotSyncedLogged;
});

test("roster analysis rethrows non-not_synced API errors", async () => {
  delete globalThis.rosterNotSyncedLogged;
  const errors = [
    new NotFoundError(404, "not_found", "missing"),
    new AuthenticationError(401, "unauthorized", "bad key"),
    new RateLimitError(429, "rate_limited", "slow down"),
    new ServerError(500, "server_error", "boom"),
    new ConnectionError("network down"),
  ];
  for (const err of errors) {
    const { state, load } = fixture();
    recordingChannel(state);
    state.rosterError = err;
    await assert.rejects(
      load("@/bot/rosterAnalysis").processRosterAnalysis({}, weekSnapshot("Preseason")),
      (thrown) => thrown === err,
    );
  }
});

test("listCareers 404 not_synced does not log an error when rosters succeed", async () => {
  const { state, load } = fixture();
  state.careersError = new NotFoundError(404, "not_synced", "careers not synced");
  const report = await load("@/bot/rosterTalent").getRosterTalentReport({ cacheMaxAgeMs: 0 });
  assert.equal(report.teams.length, 3);
  assert.equal(state.errors.length, 0);
});

test("chat gives a friendly reply with no error log on 404 not_synced", async () => {
  const { state, load } = fixture();
  state.rosterError = new NotFoundError(404, "not_synced", "this dynasty hasn't synced yet");
  state.careersError = new NotFoundError(404, "not_synced", "this dynasty hasn't synced yet");
  const message = chatMessage();
  await load("@/bot/rosterTalentChat").handleRosterTalentRequest(message, "compare rosters", LINKS);
  assert.equal(
    message.replies[0].content,
    "Roster data isn't available yet. The Dynasty hasn't finished its first sync. Try again after the next sync.",
  );
  assert.equal(state.errors.length, 0);
});
