import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function loadModule(path, dependencies) {
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(`(function(exports, require) {${compiled}\n})`, { console, process })(exports, (name) => {
    if (name in dependencies) return dependencies[name];
    throw new Error(`Unexpected dependency: ${name}`);
  });
  return exports;
}

function setup() {
  const summary = { weekNumber: 3, weekName: "Week 2", deadline: "2026-12-01T00:00:00Z" };
  const calls = { changes: [], dashboards: 0, notifications: 0, errors: [] };
  let changeWeekDuringWrite = false;
  const teams = { "123": { id: "team-1", name: "Iowa" }, "456": { id: "team-2", name: "Indiana" } };
  const cycleId = (value) => crypto.createHash("sha256")
    .update(`${value.weekNumber}:${value.deadline ?? ""}`).digest("hex").slice(0, 20);
  const store = {
    getReadySummary: async () => ({ ...summary }),
    getTeamByDiscordUserId: async (id) => teams[id],
    setReadyStatus: async (id, status, actor, expectedWeek) => {
      if (changeWeekDuringWrite) summary.weekNumber++;
      if (expectedWeek !== summary.weekNumber) throw new Error("week changed");
      calls.changes.push({ id, status, actor, expectedWeek });
    },
  };
  const handler = loadModule("./reminderReady.ts", {
    "@/bot/allReadyNotifier": { notifyCommissionersIfEveryoneReady: async () => { calls.notifications++; } },
    "@/bot/logger": { logError: (...args) => { calls.errors.push(args); } },
    "@/bot/statusDashboard": { updateStatusDashboard: async () => { calls.dashboards++; } },
    "@/bot/store/readyStore": { getReadyStore: () => store },
    "@/bot/ui/readyMessage": { readyCycleId: cycleId, REMINDER_READY_BUTTON_PREFIX: "reminder-ready:" },
  });
  function interaction(id = "123", customId = `reminder-ready:${cycleId(summary)}`) {
    return {
      customId, user: { id }, client: {},
      deferReply: async function (payload) { this.deferred = payload; },
      editReply: async function (payload) { this.response = payload; },
    };
  }
  return { ...handler, summary, calls, interaction, setRace: () => { changeWeekDuringWrite = true; } };
}

test("the reminder button marks each clicking user's team ready without editing the shared reminder", async () => {
  const f = setup();
  const first = f.interaction();
  assert.equal(await f.handleReminderReadyButton(first), true);
  assert.equal(first.deferred.ephemeral, true);
  assert.match(first.response.content, /Iowa.*ready.*Week 2/);
  assert.deepEqual(f.calls.changes[0], { id: "team-1", status: "READY", actor: "123", expectedWeek: 3 });
  const second = f.interaction("456", first.customId);
  await f.handleReminderReadyButton(second);
  assert.deepEqual(f.calls.changes[1], { id: "team-2", status: "READY", actor: "456", expectedWeek: 3 });
  assert.equal(f.calls.dashboards, 2);
  assert.equal(f.calls.notifications, 2);
});

test("unlinked users and stale reminders cannot mark a team ready", async () => {
  const f = setup();
  const unlinked = f.interaction("999");
  await f.handleReminderReadyButton(unlinked);
  assert.match(unlinked.response, /not linked/);
  const stale = f.interaction();
  f.summary.weekNumber++;
  await f.handleReminderReadyButton(stale);
  assert.match(stale.response, /earlier cycle/);
  assert.equal(f.calls.changes.length, 0);
  assert.equal(await f.handleReminderReadyButton(f.interaction("123", "unrelated")), false);
});

test("a team on a bye can mark ready from a reminder", async () => {
  const f = setup();
  f.summary.isGameWeek = true;
  f.summary.entries = [{ team: { id: "team-2" }, gameAssignment: "BYE", status: "NOT_READY" }];
  const click = f.interaction("456");
  await f.handleReminderReadyButton(click);
  assert.deepEqual(f.calls.changes[0], { id: "team-2", status: "READY", actor: "456", expectedWeek: 3 });
  assert.match(click.response.content, /ready/);
});

test("a week change between validation and writing is surfaced without marking the new week ready", async () => {
  const f = setup();
  const click = f.interaction();
  f.setRace();
  await f.handleReminderReadyButton(click);
  assert.match(click.response, /couldn't mark you ready/);
  assert.equal(f.calls.changes.length, 0);
  assert.equal(f.calls.errors.length, 1);
});

test("both ready stores reject an unexpected week before writing", async () => {
  const weeks = loadModule("../../lib/weekSchedule.ts", {});
  const gameSchedule = loadModule("../gameSchedule.ts", { "@/bot/time": { MS_PER_HOUR: 3600000 } });
  const ready = loadModule("../store/readyStore.ts", {
    "@/bot/config": {},
    "@/bot/gameSchedule": gameSchedule,
    "@/bot/store/supabaseReadyStore": {},
    "@/bot/store/teamNaming": {},
    "@/lib/supabase/service": {},
    "@/lib/weekSchedule": weeks,
  });
  const memory = new ready.InMemoryReadyStore({ dynastyId: "dynasty", startWeek: 3, advanceThreshold: null });
  await assert.rejects(() => memory.setReadyStatus("team-thunder", "READY", "123", 2), /week changed/i);
  assert.equal((await memory.getReadySummary()).entries[0].status, "NOT_READY");

  const supabase = loadModule("../store/supabaseReadyStore.ts", {
    "@/bot/gameSchedule": gameSchedule,
    "@/bot/store/teamNaming": {},
    "@/lib/weekSchedule": weeks,
  });
  let writes = 0;
  const remote = new supabase.SupabaseReadyStore({}, { from: () => ({ upsert: async () => { writes++; return { error: null }; } }) });
  remote.getTeamById = async () => ({ id: "team" });
  remote.getWeekState = async () => ({ weekNumber: 4 });
  await assert.rejects(() => remote.setReadyStatus("team", "READY", "123", 3), /week changed/i);
  assert.equal(writes, 0);
});
