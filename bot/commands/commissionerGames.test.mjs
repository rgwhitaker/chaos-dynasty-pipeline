import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import * as discord from "discord.js";
import ts from "typescript";

function load(file, dependencies) {
  const source = readFileSync(new URL(file, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(`(function(exports, require) {${compiled}\n})`, { Error })(exports, (name) => {
    if (name in dependencies) return dependencies[name];
    throw new Error(`Unexpected dependency: ${name}`);
  });
  return exports;
}

const game = load("../gameSchedule.ts", { "@/bot/time": { MS_PER_HOUR: 3600000 } });

function setup(count = 3) {
  const summary = {
    dynastyId: "test", weekNumber: 3, weekName: "Week 2", isGameWeek: true,
    startedAt: "2026-12-01T00:00:00Z",
    entries: Array.from({ length: count }, (_, index) => ({
      team: { id: `team-${index}`, name: `Team ${index}` }, status: "READY",
    })),
  };
  const calls = { changes: [], notifications: 0, dashboards: 0, errors: [] };
  let commissioner = true;
  let beforeSave;
  const store = {
    getReadySummary: async () => summary,
    setGameAssignment: async (id, assignment, week, startedAt, expected) => {
      if (beforeSave) beforeSave();
      const current = Object.fromEntries(summary.entries.filter((entry) => entry.gameAssignment)
        .map((entry) => [entry.team.id, entry.gameAssignment]));
      game.assertGameScheduleSnapshot(expected, current, summary.entries.map((entry) => entry.team.id));
      const result = game.assignGame(current, summary.entries.map((entry) => entry.team.id), id, assignment);
      for (const entry of summary.entries) {
        entry.gameAssignment = result.schedule[entry.team.id];
        if (result.changedTeamIds.includes(entry.team.id)) entry.status = "NOT_READY";
      }
      calls.changes.push({ id, assignment, week, startedAt });
    },
  };
  const panel = load("./commissionerGames.ts", {
    "node:crypto": crypto, "discord.js": discord,
    "@/bot/allReadyNotifier": { notifyCommissionersIfEveryoneReady: async () => { calls.notifications++; } },
    "@/bot/commands/commissionerReady": { buildCommissionerReadyPanel: () => ({ content: "Readiness" }) },
    "@/bot/config": { getLeagueConfig: () => ({}) },
    "@/bot/gameSchedule": game,
    "@/bot/logger": { logError: (...args) => { calls.errors.push(args); } },
    "@/bot/permissions": { isCommissioner: () => commissioner },
    "@/bot/statusDashboard": { updateStatusDashboard: async () => { calls.dashboards++; } },
    "@/bot/store/readyStore": { getReadyStore: () => store },
    "@/bot/ui/readyMessage": { COMMISSIONER_GAMES_BUTTON_ID: "wg:open" },
  });
  async function click(id) {
    const interaction = {
      customId: id, client: {},
      reply: async function (payload) { this.denied = payload; },
      deferUpdate: async function () { this.deferred = true; },
      editReply: async function (payload) { this.payload = payload; },
    };
    assert.equal(await panel.handleCommissionerGamesButton(interaction), true);
    return interaction;
  }
  return { ...panel, summary, calls, click, setCommissioner: (value) => { commissioner = value; },
    setBeforeSave: (value) => { beforeSave = value; } };
}

function buttons(payload) {
  return payload.components.flatMap((row) => row.toJSON().components);
}

function button(payload, label) {
  const found = buttons(payload).find((component) => component.label === label);
  assert.ok(found, `Missing button ${label}`);
  return found.custom_id;
}

test("commissioners can repeatedly assign member games, CPU, byes, and clear from one panel", async () => {
  const fixture = setup();
  fixture.setCommissioner(false);
  assert.equal((await fixture.click("wg:open")).denied.ephemeral, true);
  fixture.setCommissioner(true);
  fixture.summary.entries[0].gameAssignment = "BYE";
  fixture.summary.entries[1].gameAssignment = "BYE";
  let panel = (await fixture.click("wg:open")).payload;
  panel = (await fixture.click(button(panel, "Team 0"))).payload;
  assert.ok(button(panel, "PvP / Member"));
  panel = (await fixture.click(button(panel, "PvP / Member"))).payload;
  panel = (await fixture.click(button(panel, "Team 1"))).payload;
  assert.equal(fixture.summary.entries[0].gameAssignment, "team-1");
  assert.equal(fixture.summary.entries[1].gameAssignment, "team-0");
  assert.equal(fixture.summary.entries[0].status, "NOT_READY");
  assert.equal(fixture.summary.entries[1].status, "NOT_READY");
  assert.equal(fixture.summary.entries[2].status, "READY");
  assert.match(panel.content, /Game saved/);
  panel = (await fixture.click(button(panel, "Team 2"))).payload;
  panel = (await fixture.click(button(panel, "CPU"))).payload;
  assert.equal(fixture.summary.entries[2].gameAssignment, "CPU");
  panel = (await fixture.click(button(panel, "Team 0"))).payload;
  panel = (await fixture.click(button(panel, "Bye"))).payload;
  assert.equal(fixture.summary.entries[0].gameAssignment, "BYE");
  assert.equal(fixture.summary.entries[1].gameAssignment, undefined);
  panel = (await fixture.click(button(panel, "Team 0"))).payload;
  panel = (await fixture.click(button(panel, "Clear"))).payload;
  assert.equal(fixture.summary.entries[0].gameAssignment, undefined);
  assert.equal(fixture.calls.notifications, 4);
  assert.equal(fixture.calls.dashboards, 4);
  assert.equal((await fixture.click(button(panel, "Back to Readiness"))).payload.content, "Readiness");
});

test("stale, concurrent, and unauthorized selections cannot change assignments", async () => {
  const fixture = setup();
  let panel = (await fixture.click("wg:open")).payload;
  panel = (await fixture.click(button(panel, "Team 0"))).payload;
  const oldCpu = button(panel, "CPU");
  fixture.setCommissioner(false);
  assert.equal((await fixture.click(oldCpu)).denied.ephemeral, true);
  fixture.setCommissioner(true);
  fixture.summary.entries[1].gameAssignment = "BYE";
  panel = (await fixture.click(oldCpu)).payload;
  assert.match(panel.content, /schedule changed/);
  assert.equal(fixture.calls.changes.length, 0);

  panel = (await fixture.click(button(panel, "Team 0"))).payload;
  fixture.setBeforeSave(() => { fixture.summary.entries[2].gameAssignment = "CPU"; });
  panel = (await fixture.click(button(panel, "Bye"))).payload;
  assert.match(panel.content, /schedule changed/);
  assert.equal(fixture.calls.changes.length, 0);
  assert.ok(button(panel, "CPU"));
  fixture.setBeforeSave(undefined);

  const previousCycle = button(panel, "CPU");
  fixture.summary.startedAt = "2026-12-02T00:00:00Z";
  panel = (await fixture.click(previousCycle)).payload;
  assert.match(panel.content, /cycle changed/);
  assert.equal(fixture.calls.changes.length, 0);
});

test("opponent conflicts remain editable and missing week start disables scheduling", async () => {
  const fixture = setup();
  fixture.summary.entries[1].gameAssignment = "team-2";
  fixture.summary.entries[2].gameAssignment = "team-1";
  let panel = (await fixture.click("wg:open")).payload;
  panel = (await fixture.click(button(panel, "Team 0"))).payload;
  panel = (await fixture.click(button(panel, "PvP / Member"))).payload;
  panel = (await fixture.click(button(panel, "Team 1"))).payload;
  assert.match(panel.content, /already assigned/);
  panel = (await fixture.click(button(panel, "Back to Game"))).payload;
  assert.ok(button(panel, "CPU"));
  assert.equal(fixture.calls.changes.length, 0);

  fixture.summary.startedAt = undefined;
  panel = (await fixture.click("wg:open")).payload;
  assert.match(panel.content, /no recorded start time/);
  assert.equal(buttons(panel).find((item) => item.label === "Team 0").disabled, true);
  fixture.summary.isGameWeek = false;
  panel = (await fixture.click("wg:open")).payload;
  assert.match(panel.content, /only be set during a game week/);
  assert.equal(buttons(panel).find((item) => item.label === "Team 0").disabled, true);
});

test("large leagues can page through teams and opponents within Discord limits", async () => {
  const fixture = setup(45);
  let panel = (await fixture.click("wg:open")).payload;
  for (const row of panel.components) assert.ok(row.toJSON().components.length <= 5);
  assert.equal(panel.components.length, 5);
  panel = (await fixture.click(button(panel, "Next"))).payload;
  panel = (await fixture.click(button(panel, "Team 23"))).payload;
  panel = (await fixture.click(button(panel, "PvP / Member"))).payload;
  assert.equal(panel.components.length, 4);
  assert.ok(buttons(panel).every((item) => item.custom_id.length <= 100));
  panel = (await fixture.click(button(panel, "Next"))).payload;
  panel = (await fixture.click(button(panel, "Next"))).payload;
  panel = (await fixture.click(button(panel, "Team 44"))).payload;
  assert.equal(fixture.summary.entries[23].gameAssignment, "team-44");
  assert.ok(button(panel, "Team 23"));
});
