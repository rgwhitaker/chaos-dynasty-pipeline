import assert from "node:assert/strict";
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function loadTsModule(relativePath, dependencies) {
  const source = readFileSync(new URL(relativePath, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText;
  const mod = { exports: {} };
  const load = (name) => {
    if (name in dependencies) return dependencies[name];
    throw new Error(`Unexpected dependency: ${name}`);
  };
  vm.runInThisContext(`(function(exports, require, module) {${compiled}\n})`)(mod.exports, load, mod);
  return mod.exports;
}

function loadCoachName() {
  return loadTsModule("../lib/dynasty/coachName.ts", {});
}

function loadPermissions(overrides = {}) {
  const warnings = [];
  const mod = loadTsModule("./permissions.ts", {
    "discord.js": { PermissionFlagsBits: { ManageGuild: 32n } },
    "@/bot/logger": {
      logWarn: (msg, ...args) => warnings.push([msg, ...args]),
      ...overrides.logger,
    },
  });
  return { ...mod, warnings };
}

function loadFeedbackStore(overrides = {}) {
  return loadTsModule("./store/feedbackIntakeStore.ts", {
    "node:crypto": crypto,
    "@/lib/supabase/service": {
      hasSupabaseServiceCredentials: () => false,
      getSupabaseServiceClient: () => {
        throw new Error("Supabase not configured in test");
      },
      ...overrides.supabase,
    },
  });
}

function createFeedbackModule(overrides = {}) {
  const logs = { bot: [], warn: [], error: [] };
  const permissions = overrides.permissions ?? loadPermissions();
  const coachName = loadCoachName();
  const storeModule = overrides.storeModule ?? loadFeedbackStore();
  const store = overrides.store ?? new storeModule.InMemoryFeedbackIntakeStore();

  const feedbackIntent = loadTsModule("./feedbackIntent.ts", {});
  const replyContext = loadTsModule("./replyContext.ts", {
    "@/lib/dynasty/coachName": coachName,
  });
  const noDashes = loadTsModule("../lib/text/noDashes.ts", {});
  const hasCreds = overrides.hasSupabaseCredentials ?? (() => true);

  const mod = loadTsModule("./feedbackIntake.ts", {
    "node:crypto": crypto,
    "@/bot/feedbackIntent": feedbackIntent,
    "@/bot/replyContext": replyContext,
    "@/lib/supabase/service": { hasSupabaseServiceCredentials: hasCreds },
    "@/lib/text/noDashes": noDashes,
    "@/bot/config": {
      getLeagueConfig: () => ({
        dynastyId: "default",
        startWeek: 0,
        advanceThreshold: null,
        commissionerRoleId: "1270857109885423758",
        ...overrides.config,
      }),
    },
    "@/bot/dynastyStatus": {
      getDynastyStatusSnapshot:
        overrides.getDynastyStatusSnapshot ??
        (async () => ({
          response: { league_id: 123, members: [] },
          links: [],
          pulledAt: "2026-12-23T14:00:00.000Z",
          periodDisplayName: "Preseason",
        })),
    },
    "@/bot/logger": {
      logBot: (msg, ...args) => logs.bot.push([msg, ...args]),
      logWarn: (msg, ...args) => logs.warn.push([msg, ...args]),
      logError: (msg, ...args) => logs.error.push([msg, ...args]),
    },
    "@/bot/permissions": {
      hasCommissionerRole: permissions.hasCommissionerRole,
    },
    "@/bot/store/dynastyMemberLinks": {
      getDynastyMemberLinkStore: () => ({
        listForLeague: overrides.listForLeague ?? (async () => []),
      }),
    },
    "@/bot/store/feedbackIntakeStore": {
      getFeedbackIntakeStore: () => store,
    },
    "@/lib/dynasty/coachName": coachName,
  });

  return { mod, store, storeModule, logs, permissions };
}

function makeMember({ id = "111", displayName = "MemberNick", roleIds = [], partial = false } = {}) {
  return {
    id,
    displayName,
    partial,
    roles: {
      cache: new Set(roleIds),
    },
  };
}

function makeMessage(overrides = {}) {
  const replies = [];
  const attachmentsMap = new Map();
  for (const [idx, url] of (overrides.attachments ?? []).entries()) {
    attachmentsMap.set(String(idx), { url });
  }

  const author = {
    id: "223514170543308800",
    username: "rob_user",
    globalName: "RobGlobal",
    bot: false,
    ...overrides.author,
  };

  const member =
    "member" in overrides
      ? overrides.member
      : makeMember({
          id: author.id,
          displayName: "RobServerNick",
          roleIds: ["1270857109885423758"],
        });

  const guildMembersFetch =
    overrides.fetchMember ??
    (async () => {
      throw new Error("member not found");
    });

  const inGuildVal = overrides.inGuild ?? true;

  const message = {
    id: overrides.id ?? "800000000000000001",
    guildId: overrides.guildId ?? "1262440958897688688",
    channelId: overrides.channelId ?? "700000000000000001",
    url:
      overrides.url ??
      "https://discord.com/channels/1262440958897688688/700000000000000001/800000000000000001",
    content: overrides.content ?? "<@999> bug: The ready button does nothing",
    system: overrides.system ?? false,
    author,
    member,
    guild: {
      members: {
        fetch: guildMembersFetch,
      },
    },
    channel: overrides.channel ?? { id: "700000000000000001", name: "lobby" },
    attachments: attachmentsMap,
    createdAt: overrides.createdAt ?? new Date("2026-12-23T14:00:00.000Z"),
    mentions: {
      users: new Set(overrides.mentionedUserIds ?? ["999"]),
    },
    client: {
      user: { id: "999" },
    },
    inGuild() {
      return inGuildVal;
    },
    async reply(payload) {
      replies.push(payload);
      return payload;
    },
  };

  return { message, replies };
}



const intentMod = loadTsModule("./feedbackIntent.ts", {});

const ROB_REPRO_PROMPT =
  "This hasn\u2019t been fully solved yet. The game behind the scenes actually calls week 0 Preseason Week 0 so it got lumped into that.  we need to breakup \u201cpreseason\u201d and \u201cregular season\u201d into granular weeks using in game display only.";
const ROB_REPRO_RAW =
  "This hasn\u2019t been fully solved yet. The game behind the scenes actually calls week 0 Preseason Week 0 so it got lumped into that. <@999> we need to breakup \u201cpreseason\u201d and \u201cregular season\u201d into granular weeks using in game display only.";

function detect(prompt, isCommissioner = true, extra = {}) {
  return intentMod.detectFeedbackIntent({ prompt, isCommissioner, hasReplyParent: false, ...extra });
}

function loadChat(feedbackMod, grokReply = "Grok reply") {
  const calls = { grok: 0 };
  const chatMod = loadTsModule("./chat.ts", {
    "@/bot/config": { getGuildId: () => "1262440958897688688" },
    "@/bot/dynastyStatus": { getDynastyStatusSnapshot: async () => undefined },
    "@/bot/elo": { formatEloContext: () => "", getEloRankings: async () => null },
    "@/bot/logger": { logError: () => {}, logWarn: () => {} },
    "@/bot/replyContext": loadTsModule("./replyContext.ts", { "@/lib/dynasty/coachName": loadCoachName() }),
    "@/lib/text/noDashes": loadTsModule("../lib/text/noDashes.ts", {}),
    "@/bot/instantAdvance": { handleInstantAdvanceMessage: async () => false },
    "@/bot/feedbackIntake": {
      handleFeedbackIntake: (msg, prompt) => feedbackMod.handleFeedbackIntake(msg, prompt, chatMod.webhookOptions),
    },
    "@/bot/commissionerOverrideChat": { handleCommissionerOverrideMessage: async () => false },
    "@/bot/blitzRoomChat": { handleBlitzRoomMessage: async () => false },
    "@/bot/watchParty": { handleWhoIsLiveMessage: async () => false },
    "@/bot/coachRegistration": { handleCoachNameMessage: async () => false },
    "@/bot/coachHistory": { handleCoachHistoryMessage: async () => false, loadCoachSeasons: async () => [] },
    "@/bot/memory": {
      approvedMemoryChannels: () => [],
      formatSharedMemories: () => "",
      loadSharedMemories: async () => [],
      withMemoryLock: async (fn) => fn(),
    },
    "@/bot/pvpLedger": { handlePvpLedgerRequest: async () => undefined, summarizePvpScores: () => "" },
    "@/bot/pvpScores": { handleScoreMessage: async () => false, loadAllPvpScores: async () => [] },
    "@/bot/newsletterChat": { handleNewsletterRequest: async () => false },
    "@/bot/recordBookChat": { handleRecordBookRequest: async () => undefined },
    "@/bot/recruitingChat": { handleRecruitingRequest: async () => false },
    "@/bot/rosterTalentChat": { handleRosterTalentRequest: async () => false, sendRosterTalentVisual: async () => {} },
    "@/bot/store/readyStore": { getReadyStore: () => ({ listTeams: async () => [] }) },
    "@/bot/store/roastStore": { getRoastStore: () => ({ listMessagesSince: async () => [], saveMemory: async () => {} }) },
    "@/lib/grok/client": {
      generateNarrative: async () => {
        calls.grok += 1;
        return grokReply;
      },
    },
    "@/lib/grok/roasts": { LEAGUE_OWNERS: [], mentionTermsFor: () => [], messageMentionsName: () => false },
  });
  return { chatMod, calls };
}

test("8. Exact live repro: Rob 8:39 AM ET Commissioner directive matches commissioner_directive, approved, bug, full text", () => {
  const res = detect(ROB_REPRO_PROMPT);
  assert.equal(res.matched, true);
  assert.equal(res.source, "commissioner_directive");
  assert.equal(res.approved, true);
  assert.equal(res.kind, "bug");
  assert.equal(res.content, ROB_REPRO_PROMPT);
  assert.ok(res.content.startsWith("This hasn\u2019t been fully solved yet."));
});

test("9. Integration through handleBotMention with a mid message mention logs one commissioner_directive row and fires the signed webhook once", async () => {
  const { mod, store } = createFeedbackModule({
    getDynastyStatusSnapshot: async () => ({
      response: { league_id: 123, members: [] },
      links: [{ discordUserId: "u-rob", displayName: "Rob" }],
      pulledAt: "2026-12-24T13:39:00.000Z",
      periodDisplayName: "Week 0",
    }),
  });
  const secret = "directive-secret";
  const fetches = [];
  const { chatMod, calls } = loadChat(mod);
  chatMod.webhookOptions = {
    webhookDeps: {
      webhookUrl: "https://hooks.test/intake",
      webhookSecret: secret,
      fetch: async (url, init) => {
        fetches.push({ url, init });
        return new Response("ok", { status: 200 });
      },
      now: () => 1_700_000_000_000,
    },
  };
  const rob = makeMessage({
    id: "1585653158917439589",
    author: { id: "u-rob", username: "rob_user", globalName: "RobGlobal" },
    member: makeMember({ id: "u-rob", displayName: "Rob", roleIds: ["1270857109885423758"] }),
    content: ROB_REPRO_RAW,
  });
  await chatMod.handleBotMention(rob.message);
  assert.equal(calls.grok, 0);
  assert.equal(store.listAll().length, 1);
  const row = store.listAll()[0];
  assert.equal(row.intakeSource, "commissioner_directive");
  assert.equal(row.commissionerApproved, true);
  assert.equal(row.approvedByDiscordId, "u-rob");
  assert.equal(row.kind, "bug");
  assert.ok(row.content.includes("The game behind the scenes actually calls week 0 Preseason Week 0"));
  assert.ok(row.content.includes("we need to breakup"));
  assert.doesNotMatch(row.content, /<@999>/);
  assert.equal(fetches.length, 1);
  const body = JSON.parse(fetches[0].init.body);
  assert.equal(body.intake_source, "commissioner_directive");
  assert.equal(body.commissioner_approved, true);
  assert.equal(
    fetches[0].init.headers["X-Chaos-Signature"],
    mod.signFeedbackPayload(fetches[0].init.body, secret, 1_700_000_000),
  );
  assert.match(rob.replies[0].content, /Logged and approved, Rob\./);
});

test("10. Directive variants from the Commissioner match commissioner_directive", () => {
  for (const prompt of [
    "we need to fix the depth chart save",
    "let's change the week label",
    "can we add a revert button?",
    "please update the standings page",
    "fix the sportsbook lock",
    "make sure Week 0 never shows Preseason",
    "this still says preseason, break up the labels",
  ]) {
    const res = detect(prompt);
    assert.equal(res.matched, true, prompt);
    assert.equal(res.source, "commissioner_directive", prompt);
    assert.equal(res.approved, true, prompt);
  }
});

test("11. Commissioner reply directive stores the parent text and attributes the requester to Grice", async () => {
  const { mod, store } = createFeedbackModule({
    getDynastyStatusSnapshot: async () => ({
      response: { league_id: 123, members: [] },
      links: [
        { discordUserId: "u-rob", displayName: "Rob" },
        { discordUserId: "u-grice", displayName: "Grice" },
      ],
      pulledAt: "2026-12-24T13:39:00.000Z",
      periodDisplayName: "Week 0",
    }),
  });
  const rob = makeMessage({
    id: "m-rob-reply",
    author: { id: "u-rob", username: "rob_user", globalName: "RobGlobal" },
    member: makeMember({ id: "u-rob", displayName: "Rob", roleIds: ["1270857109885423758"] }),
  });
  rob.message.reference = { messageId: "m-grice", channelId: "c-lobby", guildId: "1262440958897688688" };
  rob.message.fetchReference = async () => ({
    id: "m-grice",
    channelId: "c-lobby",
    url: "https://discord.com/channels/1262440958897688688/c-lobby/m-grice",
    author: { id: "u-grice", username: "grice", globalName: "Grice", bot: false },
    member: makeMember({ id: "u-grice", displayName: "Grice", roleIds: [] }),
    content: "Why does it still say preseason",
    attachments: new Map(),
  });
  const handled = await mod.handleFeedbackIntake(rob.message, "we need to fix this", {
    cooldown: mod.createFeedbackCooldown(),
    webhookDeps: { webhookUrl: "https://hooks.test/intake", webhookSecret: "s", fetch: async () => new Response("ok", { status: 200 }) },
  });
  assert.equal(handled, true);
  assert.equal(store.listAll().length, 1);
  const row = store.listAll()[0];
  assert.equal(row.intakeSource, "commissioner_directive");
  assert.equal(row.commissionerApproved, true);
  assert.ok(row.content.includes('Replying to Grice: "Why does it still say preseason"'), row.content);
  assert.equal(row.requesterDiscordUserId, "u-grice");
  assert.equal(row.requesterDisplayName, "Grice");
});

test("12. Non directive Commissioner chat stays unmatched", () => {
  for (const prompt of [
    "whats your betting line?",
    "give me a summary",
    "who wins SEC?",
    "how did Alabama do?",
    "roast Derek",
    "what do you think about the futures page?",
    "don't change the week labels",
    "we don't need to change anything",
  ]) {
    assert.equal(detect(prompt).matched, false, prompt);
  }
});

test("13. Commissioner override commands stay unmatched for intake", () => {
  for (const prompt of [
    "set week to week 5",
    "pause the advance deadline",
    "extend the deadline by 24 hours",
    "clear commissioner override",
    "undo the last override",
    "override status",
  ]) {
    assert.equal(detect(prompt).matched, false, prompt);
  }
});

test("14. Non Commissioner members never get directive matching, while prefixes and member backlog replies still work", () => {
  assert.equal(detect("we need to win this week", false).matched, false);
  for (const prompt of ["we need to fix the depth chart", ROB_REPRO_PROMPT]) {
    const memberIntent = detect(prompt, false);
    if (memberIntent.matched) {
      assert.equal(memberIntent.source, "member_backlog");
      assert.equal(memberIntent.approved, false);
    }
  }
  const prefix = detect("suggestion: add a revert button", false);
  assert.equal(prefix.matched, true);
  assert.equal(prefix.source, "prefix");
  const memberReply = detect("add this to the backlog", false, {
    hasReplyParent: true,
    replyParentIsOtherUser: true,
    replyParentText: "please add a revert button",
  });
  assert.equal(memberReply.matched, true);
  assert.equal(memberReply.source, "member_backlog");
});

test("15. Existing backlog and prefix sources still win before directive matching", () => {
  const backlog = detect("lets add this to the backlog. I approve it");
  assert.equal(backlog.source, "commissioner_backlog");
  const prefix = detect("bug: the ready button does nothing");
  assert.equal(prefix.source, "prefix");
});

test("16. Chat guard replaces fake backlog claims and leaves normal answers unchanged", () => {
  const chatMod = loadTsModule("./chat.ts", {
    "@/bot/config": { getGuildId: () => "1262440958897688688" },
    "@/bot/dynastyStatus": { getDynastyStatusSnapshot: async () => undefined },
    "@/bot/elo": { formatEloContext: () => "", getEloRankings: async () => null },
    "@/bot/logger": { logError: () => {}, logWarn: () => {} },
    "@/bot/replyContext": loadTsModule("./replyContext.ts", { "@/lib/dynasty/coachName": loadCoachName() }),
    "@/lib/text/noDashes": loadTsModule("../lib/text/noDashes.ts", {}),
    "@/bot/instantAdvance": { handleInstantAdvanceMessage: async () => false },
    "@/bot/feedbackIntake": { handleFeedbackIntake: async () => false },
    "@/bot/commissionerOverrideChat": { handleCommissionerOverrideMessage: async () => false },
    "@/bot/blitzRoomChat": { handleBlitzRoomMessage: async () => false },
    "@/bot/watchParty": { handleWhoIsLiveMessage: async () => false },
    "@/bot/coachRegistration": { handleCoachNameMessage: async () => false },
    "@/bot/coachHistory": { handleCoachHistoryMessage: async () => false, loadCoachSeasons: async () => [] },
    "@/bot/memory": { approvedMemoryChannels: () => [], formatSharedMemories: () => "", loadSharedMemories: async () => [], withMemoryLock: async (fn) => fn() },
    "@/bot/pvpLedger": { handlePvpLedgerRequest: async () => undefined, summarizePvpScores: () => "" },
    "@/bot/pvpScores": { handleScoreMessage: async () => false, loadAllPvpScores: async () => [] },
    "@/bot/newsletterChat": { handleNewsletterRequest: async () => false },
    "@/bot/recordBookChat": { handleRecordBookRequest: async () => undefined },
    "@/bot/recruitingChat": { handleRecruitingRequest: async () => false },
    "@/bot/rosterTalentChat": { handleRosterTalentRequest: async () => false, sendRosterTalentVisual: async () => {} },
    "@/bot/store/readyStore": { getReadyStore: () => ({ listTeams: async () => [] }) },
    "@/bot/store/roastStore": { getRoastStore: () => ({ listMessagesSince: async () => [], saveMemory: async () => {} }) },
    "@/lib/grok/client": { generateNarrative: async () => "Grok reply" },
    "@/lib/grok/roasts": { LEAGUE_OWNERS: [], mentionTermsFor: () => [], messageMentionsName: () => false },
  });
  for (const claim of [
    "Add this to the backlog. The in game week labels are a mess.",
    "Added to the backlog",
    "Approved and queued",
    "Feature backlog updated",
    "I've queued that",
  ]) {
    const res = chatMod.filterChatBacklogClaim(claim);
    assert.equal(res.replaced, true, claim);
    assert.equal(res.text, chatMod.FAKE_BACKLOG_REPLACEMENT_REPLY, claim);
  }
  const normal = chatMod.filterChatBacklogClaim("My betting line is Alabama by 7.");
  assert.equal(normal.replaced, false);
  assert.equal(normal.text, "My betting line is Alabama by 7.");
  const chatSrc = readFileSync(new URL("./chat.ts", import.meta.url), "utf8");
  assert.match(chatSrc, /You cannot add items to any backlog, approve requests, queue work, or change league data\./);
});

test("17. Directives about Blitz Room, Daily Drive, newsletter, and Record Book features are logged, not dropped", () => {
  for (const prompt of [
    "we need to fix the Blitz Room episode labels",
    "let's update the Daily Drive intro",
    "change the Record Book filter",
    "fix the newsletter copy",
  ]) {
    const res = detect(prompt);
    assert.equal(res.matched, true, prompt);
    assert.equal(res.source, "commissioner_directive", prompt);
    assert.equal(res.approved, true, prompt);
  }
  /* Plain read asks without a directive plus change verb stay in normal chat. */
  assert.equal(detect("show me the record book").matched, false);
  assert.equal(detect("what happened in the blitz room episode?").matched, false);
});

test("18. Override and pause UI directives are logged while real deadline, clock, and override commands stay excluded", () => {
  for (const prompt of [
    "we need to fix the override button label",
    "can we add a pause button to the player?",
  ]) {
    const res = detect(prompt);
    assert.equal(res.matched, true, prompt);
    assert.equal(res.source, "commissioner_directive", prompt);
  }
  for (const prompt of [
    "set week to week 5",
    "pause the advance deadline",
    "pause deadline",
    "extend the deadline by 24 hours",
    "push deadline to Friday 9pm ET",
    "resume clock for 48 hours",
    "unpause and set deadline to tomorrow 8pm ET",
    "start clock 24h",
    "reset deadline",
    "hold the clock",
    "override week to Week 0",
    "clear commissioner override",
    "undo the last override",
    "override status",
    "show override status",
  ]) {
    assert.equal(detect(prompt).matched, false, prompt);
  }
});
