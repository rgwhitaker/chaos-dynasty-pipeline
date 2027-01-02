const aiUsageMeteringStub = {
  meteredFetch: async (_usage, _info, send) => send(),
  withMeteredStream: async (_usage, _info, run) => run({ capture() {}, fail() {} }),
  withAiUsageScope: (_scope, fn) => fn(),
};
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function load(path, deps = {}, globals = {}) {
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(`(function(exports, require) {${compiled}\n})`, { console, ...globals })(exports, (name) => {
    if (name in deps) return deps[name];
    if (name === "@/lib/ai/metering") return aiUsageMeteringStub;
    throw new Error(`Unexpected dependency: ${name}`);
  });
  return exports;
}

function setup(seasonText = "2033 Wk 1", imageFails = false) {
  const posted = [];
  const checked = [];
  const saved = [];
  const claims = new Set();
  const games = [
    { week: 1, displayed_week: " Week 0 ", played: false, home: { team_key: 10, team: "Home", user_id: 1 }, away: { team_key: 20, team: "Away", user_id: 2 } },
    { week: 8, displayed_week: "Week 7", played: false, home: { team_key: 30, team: "Later", user_id: 3 }, away: { team_key: 40, team: "Other", user_id: 4 } },
    { week: 18, displayed_week: "Conference Championships", played: false, home: { team_key: 50, team: "Finalist", user_id: 5 }, away: { team_key: 60, team: "Challenger", user_id: 6 } },
    { week: 1, displayed_week: "Week 0", played: true, home: { team_key: 70, user_id: 7 }, away: { team_key: 80, user_id: 8 } },
    { week: 1, displayed_week: "Week 0", played: false, home: { team_key: 90, user_id: 9 }, away: { team_key: 100, user_id: -1 } },
  ];
  const api = {
    listSchedule: async () => ({ data: games }),
    listStandings: async () => ({ data: [] }),
    listTeamStats: async () => ({ data: [] }),
    listRosters: async () => ({ data: [] }),
    getTeamSchedule: async () => ({ data: [] }),
    listSeasons: async () => ({ data: [] }),
  };
  class EmbedBuilder {
    setTitle() { return this; }
    setURL() { return this; }
    setDescription() { return this; }
    addFields() { return this; }
    setFooter(footer) { this.footer = footer; return this; }
    setImage(url) { this.image = url; return this; }
  }
  const weekSchedule = load("../lib/weekSchedule.ts");
  const seasonLabels = load("../lib/season/labels.ts", { "@/lib/weekSchedule": weekSchedule });
  const weekSync = load("./dynastyWeekSync.ts", {
    "@/lib/weekSchedule": weekSchedule,
    "@/lib/season/labels": seasonLabels,
    "@/bot/logger": {},
    "@/bot/store/readyStore": {},
  });
  const matchups = load("./matchups.ts", {
    "@/lib/website/siteLinks": { siteUrl: (p = "/") => "https://chaos-dynasty-pipeline-production.up.railway.app" + (p === "/" ? "" : p) },
    "discord.js": { EmbedBuilder, AttachmentBuilder: class {} },
    "@/bot/channels": { fetchSendableTextChannel: async () => ({ send: async (message) => posted.push(message) }) },
    "@/bot/config": { getMatchupChannelId: () => "channel", getLeagueConfig: () => ({ dynastyId: 123 }) },
    "@/bot/dynastyStatus": { getDynastyApiClient: () => api, getDynastyMembersResponse: async () => ({ period: { id: 8, season: 2033, season_text: seasonText } }) },
    "@/bot/dynastyWeekSync": weekSync,
    "@/bot/logger": { logBot: () => {}, logError: () => {}, logWarn: () => {} },
    "@/bot/store/matchupPreviewStore": { getMatchupPreviewStore: () => ({
      wasPosted: async (...args) => { checked.push(args); return false; },
      claim: async (...args) => {
        const key = args.join(":");
        if (claims.has(key)) return false;
        claims.add(key);
        return "claim-token";
      },
      releaseClaim: async (...args) => { claims.delete(args.slice(0, -1).join(":")); },
      listForWeek: async () => [],
      markPosted: async (record) => saved.push(record),
    }) },
    "@/lib/grok/client": { generateImage: async () => {
      if (imageFails) throw new Error("unavailable");
      return { buffer: Buffer.from("poster"), model: "grok-imagine-image" };
    } },
  });
  return { matchups, posted, checked, saved, claims };
}

test("current period resolves through its display label, not its ID", async () => {
  const { matchups, posted, checked, saved } = setup();
  const result = await matchups.generateAndPostMatchups({});
  assert.equal(result.posted, 1);
  assert.equal(result.total, 1);
  assert.deepEqual(checked[0], [2033, 1, 10, 20]);
  assert.equal(saved[0].week, 1);
  assert.match(posted[0].embeds[0].footer.text, /Week 0/);
  assert.equal(posted[0].files.length, 1);
  assert.match(posted[0].embeds[0].image, /^attachment:\/\/matchup-/);
});

test("explicit week uses the displayed zero-based number", async () => {
  const { matchups, checked, saved } = setup();
  await matchups.generateAndPostMatchups({}, { week: 7 });
  assert.deepEqual(checked[0], [2033, 8, 30, 40]);
  assert.equal(saved[0].week, 8);
  const weekZero = setup("2033 Wk 8");
  await weekZero.matchups.generateAndPostMatchups({}, { week: 0 });
  assert.equal(weekZero.saved[0].week, 1);
});

test("named periods resolve by label and periods with no games are skipped", async () => {
  const championship = setup("2033 Conference Championships");
  await championship.matchups.generateAndPostMatchups({});
  assert.equal(championship.saved[0].week, 18);
  const offseason = setup("2033 Offseason");
  const result = await offseason.matchups.generateAndPostMatchups({});
  assert.equal(result.total, 0);
  assert.equal(result.posted, 0);
  assert.equal(offseason.checked.length, 0);
});

test("overlapping preview runs claim each pairing before generating or posting", async () => {
  const { matchups, posted } = setup();
  const results = await Promise.all([
    matchups.generateAndPostMatchups({}),
    matchups.generateAndPostMatchups({}),
  ]);
  assert.equal(posted.length, 1);
  assert.deepEqual(results.map((result) => result.posted).sort(), [0, 1]);
});

test("poster failure is reported without posting or recording delivery and releases the claim", async () => {
  const { matchups, posted, saved, claims } = setup("2033 Wk 1", true);
  const result = await matchups.generateAndPostMatchups({});
  assert.equal(result.failed, 1);
  assert.equal(result.posted, 0);
  assert.equal(posted.length, 0);
  assert.equal(saved.length, 0);
  assert.equal(claims.size, 0);
});

test("matchups use the explicit main channel or announcements, never the status fallback", () => {
  const env = { MATCHUP_CHANNEL_ID: "main", ANNOUNCE_CHANNEL_ID: "announcements", STATUS_CHANNEL_ID: "dashboard" };
  const config = load("./config.ts", { "@/lib/elo": load("../lib/elo.ts", { "@/lib/season/rollover": load("../lib/season/rollover.ts") }) }, { process: { env } });
  assert.equal(config.getMatchupChannelId(), "main");
  env.MATCHUP_CHANNEL_ID = " ";
  assert.equal(config.getMatchupChannelId(), "announcements");
  env.ANNOUNCE_CHANNEL_ID = "";
  assert.equal(config.getMatchupChannelId(), undefined);
});

test("image generation uses Grok Imagine for defaults and retired configuration", async () => {
  for (const configuredModel of [undefined, "grok-2-image-1212", "custom-image-model"]) {
    let requestBody;
    const client = load("../lib/grok/client.ts", {}, {
      AbortSignal, Buffer,
      process: { env: { XAI_API_KEY: "test-key", XAI_MODEL_IMAGE: configuredModel } },
      console: { warn() {} },
      fetch: async (_url, options) => {
        requestBody = JSON.parse(options.body);
        return { ok: true, json: async () => ({ data: [{ b64_json: Buffer.from("poster").toString("base64") }] }) };
      },
    });
    const result = await client.generateImage({ feature: "matchup_posters" }, "test poster prompt");
    assert.equal(requestBody.model, configuredModel === "custom-image-model" ? configuredModel : "grok-imagine-image");
    assert.equal(requestBody.response_format, "b64_json");
    assert.equal(result.buffer.toString(), "poster");
  }
});
