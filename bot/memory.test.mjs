import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import * as discord from "discord.js";
import ts from "typescript";

function loadModule(path, dependencies) {
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const exports = {};
  const load = (name) => {
    if (name in dependencies) return dependencies[name];
    throw new Error(`Unexpected dependency: ${name}`);
  };
  vm.runInNewContext(`(function(exports, require) {${compiled}\n})`, { console, setTimeout, clearTimeout })(exports, load);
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
  await store.incrementReminderCounts(["team"]);
  await memory.withMemoryLock(() => store.forgetMember("123"));
  assert.equal((await store.listMemories("guild", ["10"], "2000-01-01", 10)).map((item) => item.id).join(","), "two");
  assert.equal((await store.listMessagesSince("2000-01-01", 10, "guild", ["10"])).length, 0);
  assert.equal((await store.listReminderStats()).length, 1);
  await memory.withMemoryLock(() => store.resetMemory());
  assert.equal((await store.listMemories("guild", ["10"], "2000-01-01", 10)).length, 0);
  assert.equal((await store.listReminderStats()).length, 0);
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

test("chat reuses attributed conversations and reminder counts only in approved channels", async () => {
  const { store, memory } = fixture();
  await store.incrementReminderCounts(["rutgers"]);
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
  assert.match(prompts[1], /"reminderCount":1/);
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

test("roasts use shared conversations and only remember roasts actually posted", async () => {
  const { store, memory } = fixture();
  await store.saveMemory(record("prior", { userText: "I love recruiting" }));
  let context;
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
    "@/bot/coachHistory": { loadCoachSeasons: async () => [{ year: 2032, assignments: [{ coach: "Derek", program: "Iowa" }] }] },
    "@/bot/pvpScores": { loadAllPvpScores: async () => [{ teamOneScore: 38, year: 2032 }] },
    "@/bot/pvpLedger": { summarizePvpScores: (entries) => ({ confirmedGames: entries.length }) },
    "@/bot/store/readyStore": {
      getReadyStore: () => ({ getReadySummary: async () => ({
        weekNumber: 3,
        weekName: "Week 2",
        deadline: new Date(Date.now() + 3600000).toISOString(),
        entries: [{ team: { id: "rutgers", name: "Rutgers", userId: "123" }, status: "NOT_READY" }],
      }) }),
    },
    "@/bot/store/roastStore": { getRoastStore: () => store },
    "@/bot/ui/readyMessage": readyUi,
    "@/bot/time": { MS_PER_HOUR: 3600000 },
    "@/lib/grok/roasts": {
      generateRoasts: async (_targets, passedContext) => {
        context = passedContext;
        return new Map([["123", "A silly roast"]]);
      },
      mentionTermsFor: () => undefined,
      messageMentionsName: () => false,
      ownerNameFor: () => "Derek",
    },
  });
  assert.equal(await reminders.sendNotReadyReminder({}), 1);
  assert.match(sentPayloads[0].content, /Press \*\*Mark Ready\*\*/);
  const button = sentPayloads[0].components[0].toJSON().components[0];
  assert.equal(button.label, "Mark Ready");
  assert.match(button.custom_id, /^reminder-ready:[a-f0-9]{20}$/);
  assert.match(context.sharedMemory, /I love recruiting/);
  assert.match(context.reportedScores, /"teamOneScore":38/);
  assert.match(context.coachHistory, /"coach":"Derek","program":"Iowa"/);
  let stored = await store.listMemories("guild", ["10"], "2000-01-01", 10);
  assert.ok(stored.some((item) => item.kind === "roast" && item.botText === "A silly roast"));
  failRoastSend = true;
  assert.equal(await reminders.sendNotReadyReminder({}), 1);
  assert.equal(sentPayloads[2].components[0].toJSON().components[0].label, "Mark Ready");
  stored = await store.listMemories("guild", ["10"], "2000-01-01", 10);
  assert.equal(stored.filter((item) => item.kind === "roast").length, 1);
});

test("roast generation supplies reported scores to Grok as optional context", async () => {
  let prompt;
  const roasts = loadModule("../lib/grok/roasts.ts", {
    "@/lib/grok/client": {
      generateNarrative: async (value) => {
        prompt = value;
        return '{"roasts":[{"userId":"123","roast":"A silly roast"}]}';
      },
    },
  });
  const result = await roasts.generateRoasts(
    [{ userId: "123", teamName: "Iowa", reminderCount: 1, relativeRank: 0, totalReminders: 1 }],
    { reportedScores: '{"teamOneScore":38}', coachHistory: '{"coach":"Derek","program":"Iowa"}' },
  );
  assert.match(prompt, /Optional confirmed member-reported PvP results[\s\S]*"teamOneScore":38/);
  assert.match(prompt, /coach assignments by season[\s\S]*"coach":"Derek","program":"Iowa"/);
  assert.equal(result.get("123"), "A silly roast");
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
