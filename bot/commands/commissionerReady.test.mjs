import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import * as discord from "discord.js";
import ts from "typescript";

function setup(count = 2) {
  const summary = {
    weekNumber: 3,
    weekName: "Week 2",
    deadline: "2026-12-01T00:00:00Z",
    entries: Array.from({ length: count }, (_, index) => ({
      team: {
        id: `team-${index}`,
        name: `Team ${index}`,
        ...(index === 0 ? { emoji: "🏈" } : {}),
        ...(index === 1 ? { emoji: "<:school:123456789012345678>" } : {}),
      },
      status: index === 1 ? "READY" : "NOT_READY",
    })),
  };
  const calls = { changes: [], dashboards: 0, notifications: 0 };
  let commissioner = true;
  const store = {
    getReadySummary: async () => summary,
    setReadyStatus: async (id, status, actor) => {
      calls.changes.push({ id, status, actor });
      summary.entries.find((entry) => entry.team.id === id).status = status;
    },
  };
  const dependencies = {
    "@/bot/allReadyNotifier": {
      notifyCommissionersIfEveryoneReady: async () => { calls.notifications++; },
    },
    "@/bot/config": { getLeagueConfig: () => ({}) },
    "@/bot/logger": { logError: (...args) => { throw new Error(args.join(" ")); } },
    "@/bot/permissions": { isCommissioner: () => commissioner },
    "@/bot/statusDashboard": { updateStatusDashboard: async () => { calls.dashboards++; } },
    "@/bot/store/readyStore": { getReadyStore: () => store },
    "@/bot/ui/readyMessage": {
      COMMISSIONER_READY_BUTTON_ID: "status-dashboard:manage-ready",
      COMMISSIONER_GAMES_BUTTON_ID: "wg:open",
      readyCycleId: (value) => crypto.createHash("sha256")
        .update(`${value.weekNumber}:${value.deadline ?? ""}`).digest("hex").slice(0, 20),
    },
  };
  const source = readFileSync(new URL("./commissionerReady.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const exports = {};
  const load = (name) => {
    if (name in dependencies) return dependencies[name];
    if (name === "node:crypto") return crypto;
    if (name === "discord.js") return discord;
    throw new Error(`Unexpected dependency: ${name}`);
  };
  vm.runInNewContext(`(function(exports, require) {${compiled}\n})`)(exports, load);

  function interaction(customId) {
    return {
      customId,
      user: { id: "commissioner" },
      client: {},
      reply: async function (payload) { this.replyPayload = payload; },
      deferReply: async function (payload) { this.deferPayload = payload; },
      deferUpdate: async function () { this.deferredUpdate = true; },
      editReply: async function (payload) { this.payload = payload; },
    };
  }

  return {
    ...exports, summary, calls, interaction,
    setCommissioner: (value) => { commissioner = value; },
  };
}

test("only commissioners can open the private panel and toggle teams", async () => {
  const fixture = setup();
  const denied = fixture.interaction("status-dashboard:manage-ready");
  fixture.setCommissioner(false);
  await fixture.handleCommissionerReadyButton(denied);
  assert.equal(denied.replyPayload.ephemeral, true);
  assert.equal(denied.payload, undefined);

  fixture.setCommissioner(true);
  const open = fixture.interaction("status-dashboard:manage-ready");
  await fixture.handleCommissionerReadyButton(open);
  assert.equal(open.deferPayload.ephemeral, true);
  const buttons = open.payload.components[0].toJSON().components;
  assert.equal(open.payload.components[1].toJSON().components[0].custom_id, "wg:open");
  assert.equal(buttons[0].label, "🏈");
  assert.equal(buttons[0].style, 4);
  assert.equal(buttons[1].emoji.id, "123456789012345678");
  assert.equal(buttons[1].style, 3);

  fixture.setCommissioner(false);
  const deniedToggle = fixture.interaction(buttons[0].custom_id);
  await fixture.handleCommissionerReadyButton(deniedToggle);
  assert.equal(deniedToggle.replyPayload.ephemeral, true);
  assert.equal(fixture.calls.changes.length, 0);

  fixture.setCommissioner(true);
  const toggle = fixture.interaction(buttons[0].custom_id);
  await fixture.handleCommissionerReadyButton(toggle);
  assert.deepEqual(fixture.calls.changes, [
    { id: "team-0", status: "READY", actor: "commissioner" },
  ]);
  assert.equal(toggle.payload.components[0].toJSON().components[0].style, 3);
  assert.equal(fixture.calls.dashboards, 1);
  assert.equal(fixture.calls.notifications, 1);
});

test("stale readiness and cycles refresh instead of toggling", async () => {
  const fixture = setup();
  const open = fixture.interaction("status-dashboard:manage-ready");
  await fixture.handleCommissionerReadyButton(open);
  const button = open.payload.components[0].toJSON().components[0].custom_id;

  fixture.summary.entries[0].status = "READY";
  const stale = fixture.interaction(button);
  await fixture.handleCommissionerReadyButton(stale);
  assert.match(stale.payload.content, /Readiness changed/);
  assert.equal(fixture.calls.changes.length, 0);

  fixture.summary.deadline = "2026-12-03T00:00:00Z";
  const oldCycle = fixture.interaction(button);
  await fixture.handleCommissionerReadyButton(oldCycle);
  assert.match(oldCycle.payload.content, /cycle changed/);
  assert.equal(fixture.calls.changes.length, 0);
});

test("large leagues paginate within Discord component limits", async () => {
  const fixture = setup(21);
  const open = fixture.interaction("status-dashboard:manage-ready");
  await fixture.handleCommissionerReadyButton(open);
  assert.equal(open.payload.components.length, 5);
  const navigation = open.payload.components[4].toJSON().components;
  assert.equal(navigation[0].disabled, true);
  const next = fixture.interaction(navigation[1].custom_id);
  await fixture.handleCommissionerReadyButton(next);
  assert.equal(next.payload.components.length, 2);
  assert.equal(next.payload.components[0].toJSON().components[0].label, "Team 20");
  assert.equal(next.payload.components[1].toJSON().components[1].disabled, true);
});
