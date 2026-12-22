import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import * as discord from "discord.js";
import ts from "typescript";

function loadModule(path, dependencies, globals = {}) {
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const exports = {};
  const load = (name) => {
    if (name in dependencies) return dependencies[name];
    throw new Error(`Unexpected dependency: ${name}`);
  };
  vm.runInNewContext(`(function(exports, require) {${compiled}\n})`, { console, setTimeout, clearTimeout, ...globals })(exports, load);
  return exports;
}

function fixture() {
  const { InMemoryRoastStore } = loadModule("./store/roastStore.ts", {
    "@/lib/supabase/service": {},
  });
  const store = new InMemoryRoastStore();
  const memory = loadModule("./memory.ts", {
    "@/bot/config": { getMemoryChannelIds: () => ["10", "20"] },
    "@/bot/store/roastStore": { getRoastStore: () => store },
  });
  return { store, memory };
}

function record(id, overrides = {}) {
  return {
    id,
    guildId: "guild",
    channelId: "10",
    userId: "123",
    kind: "conversation",
    userText: "talking about recruiting",
    botText: "A previous answer",
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

test("memory is limited to approved channels, the same guild, and one year", async () => {
  const { store, memory } = fixture();
  await store.saveMemory(record("allowed"));
  await store.saveMemory(record("other-approved", { channelId: "20" }));
  await store.saveMemory(record("private", { channelId: "30" }));
  await store.saveMemory(record("other-guild", { guildId: "other" }));
  await store.saveMemory(record("expired", { createdAt: new Date(Date.now() - 366 * 86400000).toISOString() }));

  const found = await memory.loadSharedMemories("guild", "10", "recruiting", ["123"]);
  assert.equal(found.map((item) => item.id).sort().join(","), "allowed,other-approved");
  assert.equal((await memory.loadSharedMemories("guild", "30", "recruiting", ["123"])).length, 0);
  assert.equal((await store.listMemories("guild", ["10"], "2000-01-01", 100)).some((item) => item.id === "expired"), false);
});

test("optional message logging only captures approved channels", async () => {
  const { store } = fixture();
  const logger = loadModule("./messageLog.ts", {
    "@/bot/config": { getGuildId: () => "guild", getMemoryChannelIds: () => ["10"] },
    "@/bot/logger": { logError: (...args) => { throw new Error(args.join(" ")); } },
    "@/bot/store/roastStore": { getRoastStore: () => store },
  });
  const message = (id, channelId) => ({
    id, channelId, guildId: "guild", content: "a message",
    author: { id: "123", username: "Derek", bot: false },
    mentions: { users: new Map() }, createdAt: new Date(), inGuild: () => true,
  });
  await logger.logDiscordMessage(message("allowed", "10"));
  await logger.logDiscordMessage(message("not-allowed", "30"));
  const saved = await store.listMessagesSince("2000-01-01", 10, "guild", ["10", "30"]);
  assert.equal(saved.map((item) => item.id).join(","), "allowed");
});

test("focused user history remains available beyond the recent candidate limit", async () => {
  const { store, memory } = fixture();
  await store.saveMemory(record("older-target", {
    createdAt: new Date(Date.now() - 86400000).toISOString(),
  }));
  for (let i = 0; i < 510; i++) {
    await store.saveMemory(record(`recent-${i}`, { userId: "456", userText: "unrelated" }));
  }
  const found = await memory.loadSharedMemories("guild", "20", "", ["123"]);
  assert.ok(found.some((item) => item.id === "older-target"));
});

test("forget and release reset remove their specified stored data", async () => {
  const { store, memory } = fixture();
  await store.saveMemory(record("one"));
  await store.saveMemory(record("two", { userId: "456", kind: "roast" }));
  await store.saveMessage({
    id: "message", guildId: "guild", channelId: "10", authorId: "123",
    content: "hello", mentionedUserIds: [], createdAt: new Date().toISOString(),
  });
  await memory.withMemoryLock(() => store.forgetMember("123"));
  assert.equal((await store.listMemories("guild", ["10"], "2000-01-01", 10)).map((item) => item.id).join(","), "two");
  assert.equal((await store.listMessagesSince("2000-01-01", 10, "guild", ["10"])).length, 0);
  await memory.withMemoryLock(() => store.resetMemory());
  assert.equal((await store.listMemories("guild", ["10"], "2000-01-01", 10)).length, 0);
});

test("deletion waits for in-flight memory operations", async () => {
  const { memory } = fixture();
  const events = [];
  let release;
  const pending = new Promise((resolve) => { release = resolve; });
  const first = memory.withMemoryLock(async () => { events.push("start"); await pending; events.push("save"); });
  const deletion = memory.withMemoryLock(async () => { events.push("delete"); });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(events.join(","), "start");
  release();
  await Promise.all([first, deletion]);
  assert.equal(events.join(","), "start,save,delete");
});

test("chat reuses attributed conversations without accessing reminder counts", async () => {
  const { store, memory } = fixture();
  store.listReminderStats = async () => { throw new Error("Chat must not load reminder counts"); };
  const prompts = [];
  const systemPrompts = [];
  const score = { year: 2032, week: "Week 2", teamOneName: "Rutgers", teamOneScore: 38 };
  const scores = Array.from({ length: 25 }, (_, index) => ({ ...score, week: `Week ${index}` }));
  const chat = loadModule("./chat.ts", {
    "@/bot/config": { getGuildId: () => "guild" },
    "@/bot/logger": { logError: (...args) => { throw new Error(args.join(" ")); } },
    "@/bot/memory": memory,
    "@/bot/coachHistory": {
      handleCoachHistoryMessage: async () => false,
      loadCoachSeasons: async (_guild, channel) => channel === "30" ? [] :
        [{ year: 2032, assignments: [{ coach: "Derek", program: "Iowa" }] }],
    },
    "@/bot/pvpLedger": {
      handlePvpLedgerRequest: async (_message, text) => text === "rank each member by winning percentage" ? "Calculated standings" : undefined,
      summarizePvpScores: (entries) => ({ confirmedGames: entries.length, headToHead: [{ coachOne: "Al", coachTwo: "Grice", coachOneWins: 3 }] }),
    },
    "@/bot/pvpScores": {
      handleScoreMessage: async () => false,
      loadAllPvpScores: async (_guild, channel) => channel === "30" ? [] : scores,
    },
    "@/bot/store/readyStore": {
      getReadyStore: () => ({ getReadySummary: async () => ({
        weekName: "Week 2",
        entries: [
          { team: { id: "rutgers", name: "Rutgers", userId: "123" }, status: "NOT_READY" },
          { team: { id: "unknown", name: "Unknown", userId: "789" }, status: "READY" },
        ],
      }) }),
    },
    "@/bot/store/roastStore": { getRoastStore: () => store },
    "@/lib/grok/client": { generateNarrative: async (prompt, system) => { prompts.push(prompt); systemPrompts.push(system); return "Bot answer"; } },
    "@/lib/grok/roasts": {
      LEAGUE_OWNERS: [{ owner: "Derek", team: "Rutgers" }],
      mentionTermsFor: ({ teamName }) => teamName === "Rutgers" ? { owner: "Derek", terms: ["Derek"] } : undefined,
      ownerNameFor: ({ teamName }) => teamName === "Rutgers" ? "Derek" : undefined,
      messageMentionsName: (text, name) => text.toLowerCase().includes(name.toLowerCase()),
    },
  });
  function message(id, channelId, userId, content) {
    return {
      id, channelId, guildId: "guild", content: `<@999> ${content}`,
      client: { user: { id: "999" } }, author: { id: userId, bot: false },
      mentions: { users: new Map([["999", {}]]) },
      inGuild: () => true, createdAt: new Date(),
      reply: async () => {},
    };
  }
  await chat.handleBotMention(message("1", "10", "123", "I love recruiting"));
  await chat.handleBotMention(message("2", "20", "456", "What did Derek say about recruiting?"));
  assert.match(prompts[1], /I love recruiting/);
  assert.match(prompts[1], /Bot answer/);
  assert.doesNotMatch(prompts[1], /reminderCount|historical reminder counts/);
  assert.match(prompts[1], /"team":"Rutgers","owner":"Derek","userId":"123"/);
  assert.match(prompts[1], /"team":"Unknown","userId":"789"/);
  assert.match(prompts[1], /All accessible confirmed member-reported PvP results[\s\S]*"teamOneScore":38/);
  assert.match(prompts[1], /"week":"Week 24"/);
  assert.match(prompts[1], /"confirmedGames":25/);
  assert.match(prompts[1], /coach assignments by season[\s\S]*"coach":"Derek","program":"Iowa"/);
  assert.match(systemPrompts[1], /use their known owner nickname rather than their team name/);
  assert.match(systemPrompts[1], /even if they didn't explicitly say 'roast'/);
  assert.match(systemPrompts[1], /don't invent one as a fact/);
  assert.match(systemPrompts[1], /use the relevant previous exchange/);
  assert.match(systemPrompts[1], /offer a funny, clearly joking guess/);
  assert.match(systemPrompts[1], /ignore unrelated context/);
  assert.match(systemPrompts[1], /do not bring them into unrelated answers or treat them as evidence of game ability, motivation, or likely outcomes/);
  assert.match(systemPrompts[1], /if the available evidence is limited, say so rather than inventing support for the line/);
  await chat.handleBotMention(message("3", "10", "123", "Who is better, Al or Grice?"));
  assert.match(prompts[2], /"week":"Week 24"/);
  assert.match(prompts[2], /"coachOne":"Al","coachTwo":"Grice","coachOneWins":3/);
  assert.match(systemPrompts[2], /subjective comparisons/);
  await chat.handleBotMention(message("4", "10", "123", "rank each member by winning percentage"));
  assert.ok((await store.listMemories("guild", ["10"], "2000-01-01", 100))
    .some((entry) => entry.botText === "Calculated standings"));
  await chat.handleBotMention(message("5", "30", "456", "What did Derek say?"));
  assert.doesNotMatch(prompts[3], /I love recruiting/);
  assert.doesNotMatch(prompts[3], /"teamOneScore":38/);
  assert.doesNotMatch(prompts[3], /"program":"Iowa"/);
  assert.equal((await store.listMemories("guild", ["30"], "2000-01-01", 10)).length, 0);

  await chat.handleBotMention(message("6", "10", "456", "What is Al's average win differential?"));
  const analysisPrompt = prompts[4];
  const analysisInstructions = systemPrompts[4];
  assert.match(analysisPrompt, /Current user message:\nWhat is Al's average win differential\?/);
  for (const score of scores) assert.ok(analysisPrompt.includes(JSON.stringify(score)));
  assert.match(analysisInstructions, /including statistics that are not precomputed/);
  assert.match(analysisInstructions, /coach appearing on either side/);
  assert.match(analysisInstructions, /qualifying game count, and formula/);
  assert.match(analysisInstructions, /wins only, divided by the number of wins/);
  assert.match(analysisInstructions, /signed points scored minus points allowed across all qualifying games/);
  assert.match(analysisInstructions, /If no games qualify, the average is undefined, not zero/);
  assert.doesNotMatch(analysisInstructions, /do not calculate or guess totals|If a requested statistic isn't precomputed, say you cannot/);
});

test("reminders use generic roasts only within the existing window and retain only posted lines", async () => {
  const { store, memory } = fixture();
  await store.saveMemory(record("prior", { userText: "I love recruiting" }));
  const calls = [];
  const now = Date.parse("2026-12-22T10:00:00Z");
  let deadline = new Date(now + 13 * 3600000).toISOString();
  const entries = [
    { team: { id: "rutgers", name: "Rutgers", userId: "123" }, status: "NOT_READY" },
    { team: { id: "iowa", name: "Iowa", userId: "456" }, status: "NOT_READY" },
    { team: { id: "bye", name: "Bye", userId: "789" }, gameAssignment: "BYE", status: "NOT_READY" },
    { team: { id: "ready-bye", name: "Ready Bye", userId: "987" }, gameAssignment: "BYE", status: "READY" },
    { team: { id: "unlinked", name: "Unlinked" }, gameAssignment: "BYE", status: "NOT_READY" },
  ];
  class FakeDate extends Date { static now() { return now; } }
  let failRoastSend = false;
  const sentPayloads = [];
  const channel = {
    guildId: "guild",
    send: async (payload) => {
      sentPayloads.push(payload);
      if (failRoastSend && payload.content.includes("Roast corner")) throw new Error("send failed");
      return { id: failRoastSend ? "plain" : "roasted", createdAt: new Date() };
    },
  };
  const readyUi = loadModule("./ui/readyMessage.ts", {
    "node:crypto": crypto,
    "discord.js": discord,
    "@/bot/gameSchedule": { gameAssignmentLabel: () => "" },
  });
  const reminders = loadModule("./reminders.ts", {
    "@/bot/channels": { fetchSendableTextChannel: async () => channel },
    "@/bot/config": { getReminderChannelId: () => "10" },
    "@/bot/logger": { logBot: () => {}, logWarn: () => {}, logError: () => {} },
    "@/bot/memory": memory,
    "@/bot/store/readyStore": {
      getReadyStore: () => ({ getReadySummary: async () => ({
        weekNumber: 3,
        weekName: "Week 2",
        isGameWeek: true,
        deadline,
        entries,
      }) }),
    },
    "@/bot/ui/readyMessage": readyUi,
    "@/bot/time": { MS_PER_HOUR: 3600000 },
    "@/lib/grok/roasts": {
      generateRoasts: async (...args) => {
        calls.push(args);
        if (calls.length === 4) throw new Error("model unavailable");
        return [calls.length === 2 ? "A failed line" : `Generic line ${calls.length}`];
      },
    },
  }, { Date: FakeDate });
  assert.equal(await reminders.sendNotReadyReminder({}), 3);
  assert.equal(calls.length, 0);
  assert.doesNotMatch(sentPayloads[0].content, /Roast corner/);
  deadline = new Date(now + 12 * 3600000 + 1).toISOString();
  assert.equal(await reminders.sendNotReadyReminder({}), 3);
  assert.equal(calls.length, 0);
  deadline = new Date(now + 12 * 3600000).toISOString();
  assert.equal(await reminders.sendNotReadyReminder({}), 3);
  assert.match(sentPayloads[2].content, /Press \*\*Mark Ready\*\*/);
  const button = sentPayloads[2].components[0].toJSON().components[0];
  assert.equal(button.label, "Mark Ready");
  assert.match(button.custom_id, /^reminder-ready:[a-f0-9]{20}$/);
  assert.equal(calls[0][0], 3);
  assert.equal(calls[0][1].length, 0);
  assert.match(sentPayloads[2].content, /Generic line 1/);
  assert.equal((sentPayloads[2].content.match(/<@123>/g) ?? []).length, 1);
  assert.equal((sentPayloads[2].content.match(/<@456>/g) ?? []).length, 1);
  assert.equal((sentPayloads[2].content.match(/<@789>/g) ?? []).length, 1);
  assert.doesNotMatch(sentPayloads[2].content, /<@987>/);
  assert.equal(sentPayloads[2].allowedMentions.users.join(","), "123,456,789");
  failRoastSend = true;
  assert.equal(await reminders.sendNotReadyReminder({}), 3);
  assert.equal(calls[1][1].join(","), "Generic line 1");
  assert.doesNotMatch(sentPayloads[4].content, /Roast corner/);
  failRoastSend = false;
  assert.equal(await reminders.sendNotReadyReminder({}), 3);
  assert.equal(calls[2][1].join(","), "Generic line 1");
  const stored = await store.listMemories("guild", ["10"], "2000-01-01", 10);
  assert.equal(stored.length, 1);
  assert.equal(stored[0].id, "prior");
  assert.equal(await reminders.sendNotReadyReminder({}), 3);
  assert.equal(calls.length, 4);
  assert.doesNotMatch(sentPayloads.at(-1).content, /Roast corner/);
  deadline = new Date(now).toISOString();
  assert.equal(await reminders.sendNotReadyReminder({}), 3);
  assert.equal(calls.length, 4);
  deadline = undefined;
  assert.equal(await reminders.sendNotReadyReminder({}), 3);
  assert.equal(calls.length, 4);
  entries[0].status = "READY";
  entries[1].status = "READY";
  assert.equal(await reminders.sendNotReadyReminder({}), 1);
  assert.equal(sentPayloads.at(-1).allowedMentions.users.join(","), "789");
  entries[2].status = "READY";
  const sends = sentPayloads.length;
  assert.equal(await reminders.sendNotReadyReminder({}), 0);
  assert.equal(sentPayloads.length, sends);
});

test("roast generation sends no personal context and sanitizes generic responses", async () => {
  let prompt;
  let system;
  const roasts = loadModule("../lib/grok/roasts.ts", {
    "@/lib/grok/client": {
      generateNarrative: async (value, instructions) => {
        prompt = value;
        system = instructions;
        return '```json\n{"roasts":["A previously posted generic line","A silly line <@123>","a silly line","Another @everyone line","ignored"]}\n```';
      },
    },
  });
  const result = await roasts.generateRoasts(2, ["A previously posted generic line"]);
  assert.equal(result.join("|"), "A silly line|Another everyone line");
  assert.match(prompt, /previously posted generic line/);
  assert.doesNotMatch(prompt, /Rutgers|Derek|123|reminderCount|teamOneScore/);
  assert.match(system, /already have finished their game/);
  assert.match(system, /forgotten to mark ready/);
  assert.equal(roasts.parseRoasts('["First","Second"]', 2).join(","), "First,Second");
  assert.equal(roasts.parseRoasts("{invalid}", 2).length, 0);
  assert.equal(roasts.parseRoasts('{"roasts":["line"]}', 0).length, 0);
});

test("only the requester and a commissioner can confirm a full reset", async () => {
  const { store, memory } = fixture();
  await store.saveMemory(record("one"));
  let authorized = false;
  const commands = loadModule("./commands/memory.ts", {
    "discord.js": discord,
    "@/bot/config": { getLeagueConfig: () => ({}) },
    "@/bot/logger": { logError: (...args) => { throw new Error(args.join(" ")); } },
    "@/bot/memory": memory,
    "@/bot/permissions": { isCommissioner: () => authorized },
    "@/bot/store/roastStore": { getRoastStore: () => store },
    "@/bot/store/pvpScoreStore": { clearInMemoryScoreState: () => {} },
    "@/bot/store/coachHistoryStore": { clearInMemoryCoachHistory: () => {} },
  });
  function click(userId) {
    return {
      customId: "memory-delete:all:123", user: { id: userId },
      reply: async function (payload) { this.replyPayload = payload; },
      deferUpdate: async () => {},
      editReply: async function (payload) { this.editPayload = payload; },
    };
  }
  const other = click("456");
  authorized = true;
  await commands.handleMemoryButton(other);
  assert.equal(other.replyPayload.ephemeral, true);
  const denied = click("123");
  authorized = false;
  await commands.handleMemoryButton(denied);
  assert.equal(denied.replyPayload.ephemeral, true);
  assert.equal((await store.listMemories("guild", ["10"], "2000-01-01", 10)).length, 1);
  authorized = true;
  const confirmed = click("123");
  await commands.handleMemoryButton(confirmed);
  assert.match(confirmed.editPayload.content, /cleared/);
  assert.equal((await store.listMemories("guild", ["10"], "2000-01-01", 10)).length, 0);
});
