import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import * as discord from "discord.js";
import ts from "typescript";
import { createTsLoader } from "../lib/season/testLoader.mjs";
const coachIdentityLib = createTsLoader().load("lib/coaches/identity.ts");

function loadModule(path, dependencies) {
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(`(function(exports, require) {${compiled}\n})`,
    { console, setTimeout, clearTimeout })(exports, (name) => {
    if (name in dependencies) return dependencies[name];
    throw new Error(`Unexpected dependency: ${name}`);
  });
  return exports;
}

function setup() {
  const { InMemoryCoachHistoryStore } = loadModule("./store/coachHistoryStore.ts", {
    "@/lib/supabase/service": {},
  });
  const store = new InMemoryCoachHistoryStore();
  const roastHelpers = loadModule("../lib/grok/roasts.ts", { "@/lib/grok/client": {}, "@/lib/coaches/identity": coachIdentityLib });
  let response = { isHistory: false, assignments: [] };
  const history = loadModule("./coachHistory.ts", {
    "node:crypto": crypto,
    "discord.js": discord,
    "@/bot/logger": { logError: (...args) => { throw new Error(args.join(" ")); } },
    "@/bot/memory": {
      approvedMemoryChannels: (channel) => ["10", "20"].includes(channel) ? ["10", "20"] : [],
      withMemoryLock: async (operation) => operation(),
    },
    "@/bot/store/coachHistoryStore": { getCoachHistoryStore: () => store },
    "@/lib/grok/client": { generateNarrative: async () => JSON.stringify(response) },
    "@/lib/grok/roasts": roastHelpers,
  });
  function message(userId = "123", channelId = "10") {
    return {
      guildId: "guild", channelId, author: { id: userId },
      reply: async function (payload) { this.payload = payload; },
    };
  }
  function click(id, userId = "123") {
    return {
      customId: id, user: { id: userId }, guildId: "guild", channelId: "10",
      reply: async function (payload) { this.replyPayload = payload; },
      deferUpdate: async () => {},
      editReply: async function (payload) { this.payload = payload; },
    };
  }
  return { ...history, store, message, click, setResponse: (value) => { response = value; } };
}

test("existing Albert history is read as Al and corrections update the same coach", async () => {
  const f = setup();
  await f.store.saveDraft({
    id: "original", guildId: "guild", channelId: "10", reporterId: "123", year: 2026,
    assignments: [{ coach: "Albert", program: "Michigan" }, { coach: "Al", program: "UNLV" },
      { coach: "Jpatt", program: "Indiana" }],
    updatedAt: new Date().toISOString(),
  });
  assert.equal(await f.store.confirmDraft("original", "123", ["10"]), "saved");
  assert.equal((await f.loadCoachSeasons("guild", "10"))[0].assignments[0].coach, "Al");
  f.setResponse({ isHistory: true, year: 2026, assignments: [{ coach: "Al", program: "Oregon" }] });
  const correction = f.message();
  await f.handleCoachHistoryMessage(correction, "Al coached Oregon in the 2026 season");
  assert.match(correction.payload.content, /Al: Oregon/);
  assert.doesNotMatch(correction.payload.content.split("Previously recorded:")[0], /Albert: Michigan/);
  await f.handleCoachHistoryButton(f.click(correction.payload.components[0].toJSON().components[0].custom_id));
  const assignments = (await f.loadCoachSeasons("guild", "10"))[0].assignments;
  assert.equal(assignments.length, 2);
  assert.equal(assignments.find((entry) => entry.coach === "Al").program, "Oregon");
});

const initial = {
  isHistory: true, year: 2032, assignments: [
    { coach: "Rob", program: "Michigan" }, { coach: "Jpatt", program: "Indiana" },
  ],
};

test("season rosters require reporter confirmation and corrections preserve other assignments", async () => {
  const f = setup();
  f.setResponse(initial);
  const msg = f.message();
  await f.handleCoachHistoryMessage(msg, "In 2032 Rob coached Michigan and Jpatt coached Indiana");
  assert.match(msg.payload.content, /Rob: Michigan/);
  assert.equal((await f.loadCoachSeasons("guild", "10")).length, 0);
  const id = msg.payload.components[0].toJSON().components[0].custom_id;
  const unauthorized = f.click(id, "456");
  await f.handleCoachHistoryButton(unauthorized);
  assert.equal(unauthorized.replyPayload.ephemeral, true);
  const confirmation = f.click(id);
  await f.handleCoachHistoryButton(confirmation);
  assert.match(confirmation.payload.content, /confirmed and recorded/);
  assert.equal((await f.loadCoachSeasons("guild", "20"))[0].assignments.length, 2);
  assert.equal((await f.loadCoachSeasons("guild", "30")).length, 0);

  f.setResponse({ isHistory: true, year: 2032, assignments: [{ coach: "rob", program: "Oregon" }] });
  const correction = f.message();
  await f.handleCoachHistoryMessage(correction, "Rob coached Oregon in the 2032 season");
  assert.match(correction.payload.content, /Rob: Oregon/);
  assert.match(correction.payload.content, /Previously recorded:[\s\S]*Rob: Michigan/);
  await f.handleCoachHistoryButton(f.click(correction.payload.components[0].toJSON().components[0].custom_id));
  const assignments = (await f.loadCoachSeasons("guild", "10"))[0].assignments;
  assert.equal(assignments.find((entry) => entry.coach === "Rob").program, "Oregon");
  assert.equal(assignments.find((entry) => entry.coach === "JPATT").program, "Indiana");
});

test("history rejects stale updates, conflicting programs, and unapproved channels", async () => {
  const f = setup();
  f.setResponse(initial);
  const denied = f.message("123", "30");
  await f.handleCoachHistoryMessage(denied, "season coach history");
  assert.match(denied.payload.content, /approved memory channel/);
  const first = f.message("123");
  const second = f.message("456");
  await f.handleCoachHistoryMessage(first, "season coach history");
  await f.handleCoachHistoryMessage(second, "season coach history");
  await f.handleCoachHistoryButton(f.click(first.payload.components[0].toJSON().components[0].custom_id));
  const stale = f.click(second.payload.components[0].toJSON().components[0].custom_id, "456");
  await f.handleCoachHistoryButton(stale);
  assert.match(stale.payload.content, /history changed/);
  f.setResponse({ isHistory: true, year: 2032, assignments: [{ coach: "Rob", program: "Indiana" }] });
  const conflict = f.message();
  await f.handleCoachHistoryMessage(conflict, "Rob coached Indiana in the season");
  assert.match(conflict.payload.content, /conflict/);
  f.store.clearMemory("123");
  assert.equal((await f.loadCoachSeasons("guild", "10")).length, 1);
  f.store.clearMemory();
  assert.equal((await f.loadCoachSeasons("guild", "10")).length, 0);
});

test("questions pass through, incomplete reports request details, and cancel leaves no history", async () => {
  const f = setup();
  f.setResponse({ isHistory: false });
  assert.equal(await f.handleCoachHistoryMessage(f.message(), "Who coached Michigan?"), false);
  f.setResponse({ isHistory: true, year: null, assignments: [{ coach: "Rob", program: "Michigan" }] });
  const incomplete = f.message();
  await f.handleCoachHistoryMessage(incomplete, "Rob coached Michigan");
  assert.match(incomplete.payload.content, /season year/);
  assert.equal((await f.loadCoachSeasons("guild", "10")).length, 0);
  f.setResponse(initial);
  const report = f.message();
  await f.handleCoachHistoryMessage(report, "season coach history");
  const cancel = f.click(report.payload.components[0].toJSON().components[1].custom_id);
  await f.handleCoachHistoryButton(cancel);
  assert.match(cancel.payload.content, /cancelled/);
  assert.equal((await f.loadCoachSeasons("guild", "10")).length, 0);
});
