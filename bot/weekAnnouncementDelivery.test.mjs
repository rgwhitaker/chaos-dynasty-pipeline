import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import * as discord from "discord.js";

function setup({
  leagueRoleId = "league",
  syncGateEnabled = false,
  organicPacingEnabled = true,
  gateWaiting = false,
  getWeekName = (index) => `Week ${index}`,
  renderCard = async () => Buffer.from("fake-png-bytes"),
  buildCardInput = async (announcement) => ({
    previousWeek: announcement.previousWeek,
    currentWeek: announcement.currentWeek,
    deadline: announcement.deadline,
    pulseTiles: [],
    bodyMode: "matchups",
    matchups: [],
    callouts: [],
  }),
} = {}) {
  let now = 1_800_000_000_000;
  class Clock extends Date {
    static now() { return now; }
  }
  function load(file, deps) {
    const source = readFileSync(new URL(file, import.meta.url), "utf8");
    const compiled = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    }).outputText;
    const exports = {};
    vm.runInNewContext(`(function(exports, require) {${compiled}\n})`, { console, Date: Clock, Buffer })(exports, (name) => {
      if (name in deps) return deps[name];
      throw new Error(`Unexpected dependency: ${name}`);
    });
    return exports;
  }
  const { InMemoryWeekAnnouncementStore } = load("./store/weekAnnouncementStore.ts", {
    "@/lib/supabase/service": {},
  });
  const { InMemoryDynastyAdvanceStore } = load("./store/dynastyAdvanceStore.ts", {
    "@/lib/supabase/service": {},
    "@/bot/store/memberUserId": load("./store/memberUserId.ts", {}),
  });
  const store = new InMemoryWeekAnnouncementStore();
  const advanceStore = new InMemoryDynastyAdvanceStore();
  const sent = [];
  const errors = [];
  const warnings = [];
  let postFailures = 0;
  const members = new Map([
    ["a", { id: "a", user: { bot: false }, send: async (message) => sent.push(["dm-a", message]) }],
    ["b", { id: "b", user: { bot: false }, send: async (message) => sent.push(["dm-b", message]) }],
  ]);
  const client = {
    guilds: { fetch: async () => ({
      members: { fetch: async () => {} },
      roles: { fetch: async () => ({ members: { filter: () => members } }) },
    }) },
  };
  const config = {
    getLeagueConfig: () => ({ dynastyId: "test", leagueRoleId, commissionerRoleId: "commish" }),
    getAnnounceChannelId: () => "channel",
    getGuildId: () => "guild",
    isSyncGateEnabled: () => syncGateEnabled,
    isOrganicPacingEnabled: () => organicPacingEnabled,
  };
  const logger = { logBot: () => {}, logError: (...args) => errors.push(args), logWarn: (...args) => warnings.push(args) };
  const helper = load("./commissionerNotifications.ts", {
    "@/bot/config": config, "@/bot/logger": logger,
    "@/bot/store/dynastyAdvanceStore": { getDynastyAdvanceStore: () => advanceStore },
  });
  const delivery = load("./weekAnnouncementDelivery.ts", {
    "node:crypto": { randomUUID },
    "discord.js": discord,
    "@/bot/channels": { fetchSendableTextChannel: async () => ({
      send: async (message) => {
        if (postFailures > 0) { postFailures--; throw new Error("channel unavailable"); }
        sent.push(["post", message]);
      },
    }) },
    "@/bot/config": config, "@/bot/logger": logger,
    "@/bot/commissionerNotifications": helper,
    "@/bot/store/weekAnnouncementStore": { getWeekAnnouncementStore: () => store },
    "@/bot/ui/weekAdvanceCard": {
      formatEasternDeadline: (d) => (d === "2026-12-26T01:00:00.000Z" ? "Fri, Dec 25  ·  8:00 PM EST" : undefined),
      getDeadlineCaption: () => "GAME WEEK ENDS",
      renderWeekAdvanceCard: renderCard,
    },
    "@/lib/holidays": { deriveHolidayName: () => null, holidayReasonLine: () => null },
    "@/bot/store/readyStore": { getReadyStore: () => ({ getWeekState: async () => ({}) }) },
    "@/bot/ui/weekDeadline": { formatDeadline: (deadline) => deadline ? "tomorrow" : undefined },
    "@/bot/weekAdvanceButtons": {
      buildWeekAdvanceButtons: (periodKey) => new discord.ActionRowBuilder().addComponents(
        new discord.ButtonBuilder().setCustomId(`week-advance:ready:${periodKey}`).setLabel("Declare Ready").setStyle(discord.ButtonStyle.Success),
        new discord.ButtonBuilder().setCustomId(`week-advance:matchups:${periodKey}`).setLabel("Matchup Previews").setStyle(discord.ButtonStyle.Primary),
        new discord.ButtonBuilder().setCustomId(`week-advance:recruiting:${periodKey}`).setLabel("Recruiting News").setStyle(discord.ButtonStyle.Secondary),
      ),
    },
    "@/bot/weekAdvanceCardData": {
      buildWeekAdvanceCardInput: buildCardInput,
      parseAnnouncementPeriodKey: (pk) => {
        const m = pk.match(/^(\d+):(\d+):(\d+)$/);
        return m ? { leagueId: Number(m[1]), season: Number(m[2]), periodId: Number(m[3]) } : undefined;
      },
    },
    "@/bot/blitzRoom": { enqueueBlitzEpisode: async () => false },
    "@/bot/instantAdvanceButtons": { buildWeekAdvancedActionRow: (pk) => ({ type: 1, components: [{ custom_id: "instant-advance:card:" + pk, label: "Week Advanced" }] }) },
    "@/bot/syncGate": { isPeriodGateWaiting: async () => gateWaiting },
    "@/lib/website/siteLinks": { siteUrl: (p = "/") => "https://example.test" + (p === "/" ? "" : p) },
    "@/bot/seasonContext": { getSeasonRepository: () => ({ listTransitions: async () => [] }) },
    "@/lib/season/labels": {
      parsePeriodKey: (pk) => {
        const parts = String(pk ?? "").split(":");
        if (parts.length !== 3) return undefined;
        return { leagueId: Number(parts[0]), season: Number(parts[1]), periodId: Number(parts[2]) };
      },
    },
    "@/lib/weekSchedule": { getWeekName },
  });
  return {
    store, client, sent, errors, warnings, members,
    process: () => delivery.processWeekAnnouncements(client),
    shouldSkipSameWeekAnnouncement: delivery.shouldSkipSameWeekAnnouncement,
    failPosts: (count) => { postFailures = count; },
    advance: (milliseconds) => { now += milliseconds; },
    enqueue: () => store.enqueue({
      dynastyId: "test", periodKey: "123:2027:9", previousWeek: 3, currentWeek: 4, deadline: "2026-12-26T01:00:00.000Z",
    }),
  };
}

test("first delivery posts card attachment + 3 buttons with period key and no deadline line in content", async () => {
  const x = setup();
  await x.enqueue();
  await x.process();
  await x.process();
  assert.equal(x.sent.length, 1);
  const msg = x.sent[0][1];
  assert.equal(msg.content, "<@&league>  📢 **Week 3 → Week 4**\nFull rosters, Daily Drive, and recruiting boards: https://example.test");
  assert.doesNotMatch(msg.content, /Deadline:/i);
  assert.equal(msg.files.length, 1);
  assert.equal(msg.files[0].name, "week-advance-2027-9.png");
  assert.equal(msg.components.length, 2);
  const customIds = msg.components[0].toJSON().components.map((c) => c.custom_id);
  assert.deepEqual(customIds, [
    "week-advance:ready:123:2027:9",
    "week-advance:matchups:123:2027:9",
    "week-advance:recruiting:123:2027:9",
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(msg.allowedMentions)), { roles: ["league"] });
});

test("when card render throws, falls back to text announcement + buttons and marks sent", async () => {
  const x = setup({
    renderCard: async () => { throw new Error("sharp crashed"); },
  });
  await x.enqueue();
  await x.process();
  await x.process();
  assert.equal(x.sent.length, 1);
  assert.equal(x.errors.length, 1);
  const msg = x.sent[0][1];
  assert.match(msg.content, /<@&league>.*\n.*Week 3 → Week 4.*\n.*Deadline: tomorrow/);
  assert.equal(msg.files, undefined);
  assert.equal(msg.components.length, 2);
  // Marked sent so a subsequent claim returns nothing
  assert.equal(await x.store.claim("test", "check"), undefined);
});

test("a failed post is retried after one minute and a success stops retries", async () => {
  const x = setup();
  await x.enqueue();
  x.failPosts(1);
  await x.process();
  x.advance(59_999);
  await x.process();
  assert.equal(x.sent.length, 0);
  x.advance(1);
  await x.process();
  x.advance(60_000);
  await x.process();
  assert.equal(x.sent.length, 1);
  assert.equal(x.errors.length, 1);
});

test("three failures immediately escalate and retry only failed commissioner DMs", async () => {
  const x = setup();
  await x.enqueue();
  x.failPosts(3);
  x.members.get("a").send = async () => { throw new Error("DM blocked"); };
  await x.process();
  x.advance(60_000);
  await x.process();
  x.advance(60_000);
  await x.process();
  assert.deepEqual(x.sent.map(([type]) => type), ["dm-b"]);
  x.members.get("a").send = async (message) => x.sent.push(["dm-a", message]);
  x.advance(60_000);
  await x.process();
  await x.process();
  assert.deepEqual(x.sent.map(([type]) => type), ["dm-b", "dm-a"]);
  assert.match(x.sent[1][1], /failed three times/);
});

test("leases prevent duplicate claims and recover an abandoned third attempt", async () => {
  const x = setup();
  await x.enqueue();
  const first = await x.store.claim("test", "first");
  assert.equal(await x.store.claim("test", "other"), undefined);
  await x.store.finish(first, false);
  x.advance(60_000);
  const second = await x.store.claim("test", "second");
  await x.store.finish(second, false);
  x.advance(60_000);
  const third = await x.store.claim("test", "third");
  assert.equal(third.attempts, 3);
  x.advance(120_001);
  await x.process();
  await assert.rejects(() => x.store.finish(third, true), /claim was lost/);
  assert.deepEqual(x.sent.map(([type]) => type), ["dm-a", "dm-b"]);
});

test("pending row with previousWeek === currentWeek (0 -> 0) is finished as success and sends nothing", async () => {
  const x = setup({ getWeekName: (index) => (index === 0 ? "Preseason" : `Week ${index - 1}`) });
  await x.store.enqueue({
    dynastyId: "test",
    periodKey: "123:2027:2",
    previousWeek: 0,
    currentWeek: 0,
    deadline: "deadline",
  });
  await x.process();
  await x.process();
  assert.equal(x.sent.length, 0);
  assert.equal(x.errors.length, 0);
  assert.equal(await x.store.claim("test", "check"), undefined);
});

test("escalating row with previousWeek === currentWeek sends no commissioner DM", async () => {
  const x = setup({ getWeekName: (index) => (index === 0 ? "Preseason" : `Week ${index - 1}`) });
  await x.store.enqueue({
    dynastyId: "test",
    periodKey: "123:2027:2",
    previousWeek: 0,
    currentWeek: 0,
    deadline: "deadline",
  });
  for (let i = 0; i < 3; i++) {
    const claimed = await x.store.claim("test", `attempt-${i}`);
    await x.store.finish(claimed, false);
    x.advance(60_000);
  }
  await x.process();
  assert.equal(x.sent.length, 0);
  assert.equal(x.errors.length, 0);
  assert.equal(await x.store.claim("test", "after"), undefined);
});

test("normal 0 -> 1 row still posts Preseason -> Week 0 with card and buttons", async () => {
  const x = setup({ getWeekName: (index) => (index === 0 ? "Preseason" : `Week ${index - 1}`) });
  await x.store.enqueue({
    dynastyId: "test",
    periodKey: "123:2027:3",
    previousWeek: 0,
    currentWeek: 1,
    deadline: "2026-12-26T01:00:00.000Z",
  });
  await x.process();
  assert.equal(x.sent.length, 1);
  assert.match(x.sent[0][1].content, /Preseason Setup → Week 0/);
  assert.equal(x.sent[0][1].files.length, 1);
  assert.equal(x.sent[0][1].components.length, 2);
});

test("when leagueRoleId is unset, posts silently without @everyone and logs a warning", async () => {
  const x = setup({ leagueRoleId: "" });
  await x.enqueue();
  await x.process();
  assert.equal(x.sent.length, 1);
  const msg = x.sent[0][1];
  assert.doesNotMatch(msg.content, /@everyone|<@&/);
  assert.equal(msg.content, "📢 **Week 3 → Week 4**\nFull rosters, Daily Drive, and recruiting boards: https://example.test");
  assert.deepEqual(JSON.parse(JSON.stringify(msg.allowedMentions)), { parse: [] });
  assert.ok(x.warnings.some((args) => /DISCORD_LEAGUE_ROLE_ID/i.test(String(args[0]))));

  // Text fallback path also posts silently without @everyone
  const y = setup({
    leagueRoleId: "",
    renderCard: async () => { throw new Error("render boom"); },
  });
  await y.enqueue();
  await y.process();
  const fallbackMsg = y.sent[0][1];
  assert.doesNotMatch(fallbackMsg.content, /@everyone|<@&/);
  assert.deepEqual(JSON.parse(JSON.stringify(fallbackMsg.allowedMentions)), { parse: [] });
});

test("shouldSkipSameWeekAnnouncement skips same-season same-week but allows cross-season rollover", () => {
  const { shouldSkipSameWeekAnnouncement } = setup();
  const sameSeason = shouldSkipSameWeekAnnouncement({
    previousWeek: 0,
    currentWeek: 0,
    previousSeasonYear: 2026,
    currentSeasonYear: 2026,
  });
  assert.equal(sameSeason.skip, true);
  assert.equal(sameSeason.isSeasonRollover, false);
  const rollover = shouldSkipSameWeekAnnouncement({
    previousWeek: 0,
    currentWeek: 0,
    previousSeasonYear: 2026,
    currentSeasonYear: 2027,
  });
  assert.equal(rollover.skip, false);
  assert.equal(rollover.isSeasonRollover, true);
});

test("waiting sync gate holds week announcement and releases claim without burning an attempt", async () => {
  const { process: runDelivery, store, sent } = setup({ syncGateEnabled: true, gateWaiting: true });
  await store.enqueue({ dynastyId: "test", periodKey: "1:2026:2", previousWeek: 0, currentWeek: 1 });
  await runDelivery();
  assert.equal(sent.length, 0);
  // Claiming again immediately succeeds with attempt 1 (no attempt burned)
  const claimed = await store.claim("test", "tok-verify");
  assert.ok(claimed);
  assert.equal(claimed.attempts, 1);
});
