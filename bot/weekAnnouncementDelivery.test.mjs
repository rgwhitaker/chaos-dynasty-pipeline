import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function setup({ getWeekName = (index) => `Week ${index}` } = {}) {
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
    vm.runInNewContext(`(function(exports, require) {${compiled}\n})`, { console, Date: Clock })(exports, (name) => {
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
    getLeagueConfig: () => ({ dynastyId: "test", leagueRoleId: "league", commissionerRoleId: "commish" }),
    getAnnounceChannelId: () => "channel",
    getGuildId: () => "guild",
  };
  const logger = { logBot: () => {}, logError: (...args) => errors.push(args) };
  const helper = load("./commissionerNotifications.ts", {
    "@/bot/config": config, "@/bot/logger": logger,
    "@/bot/store/dynastyAdvanceStore": { getDynastyAdvanceStore: () => advanceStore },
  });
  const delivery = load("./weekAnnouncementDelivery.ts", {
    "node:crypto": { randomUUID },
    "@/bot/channels": { fetchSendableTextChannel: async () => ({
      send: async (message) => {
        if (postFailures > 0) { postFailures--; throw new Error("channel unavailable"); }
        sent.push(["post", message]);
      },
    }) },
    "@/bot/config": config, "@/bot/logger": logger,
    "@/bot/commissionerNotifications": helper,
    "@/bot/store/weekAnnouncementStore": { getWeekAnnouncementStore: () => store },
    "@/bot/ui/weekDeadline": { formatDeadline: (deadline) => deadline ? "tomorrow" : undefined },
    "@/lib/weekSchedule": { getWeekName },
  });
  return {
    store, client, sent, errors, members,
    process: () => delivery.processWeekAnnouncements(client),
    failPosts: (count) => { postFailures = count; },
    advance: (milliseconds) => { now += milliseconds; },
    enqueue: () => store.enqueue({
      dynastyId: "test", periodKey: "123:2027:9", previousWeek: 3, currentWeek: 4, deadline: "deadline",
    }),
  };
}

test("first delivery posts the league mention and deadline only once", async () => {
  const x = setup();
  await x.enqueue();
  await x.process();
  await x.process();
  assert.equal(x.sent.length, 1);
  assert.match(x.sent[0][1].content, /<@&league>.*\n.*Week 3 → Week 4.*\n.*Deadline: tomorrow/);
  assert.deepEqual(JSON.parse(JSON.stringify(x.sent[0][1].allowedMentions)), { roles: ["league"] });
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
  // Claiming again yields nothing because it was marked sent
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
  // Simulate a pre-existing escalating row (3 failed attempts before deploy)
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

test("normal 0 -> 1 row still posts Preseason -> Week 0", async () => {
  const x = setup({ getWeekName: (index) => (index === 0 ? "Preseason" : `Week ${index - 1}`) });
  await x.store.enqueue({
    dynastyId: "test",
    periodKey: "123:2027:3",
    previousWeek: 0,
    currentWeek: 1,
    deadline: "deadline",
  });
  await x.process();
  assert.equal(x.sent.length, 1);
  assert.match(x.sent[0][1].content, /Preseason → Week 0/);
});
