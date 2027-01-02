import assert from "node:assert/strict";
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function loadTsModule(relativePath, dependencies = {}) {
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
    if (name === "node:crypto") return crypto;
    throw new Error(`Unexpected dependency "${name}" while loading ${relativePath}`);
  };
  vm.runInThisContext(`(function(exports, require, module) {${compiled}\n})`)(mod.exports, load, mod);
  return mod.exports;
}

function loadWeekSchedule() {
  return loadTsModule("../lib/weekSchedule.ts", {});
}

function loadEffectiveDeadline() {
  return loadTsModule("./effectiveDeadline.ts", {});
}

function loadWeekSync(weekSchedule = loadWeekSchedule()) {
  return loadTsModule("./dynastyWeekSync.ts", {
    "@/bot/logger": { logBot: () => {}, logWarn: () => {} },
    "@/bot/store/readyStore": { getReadyStore: () => { throw new Error("unused"); } },
    "@/lib/weekSchedule": weekSchedule,
    "@/lib/season/labels": loadTsModule("../lib/season/labels.ts", { "@/lib/weekSchedule": weekSchedule }),
  });
}

function loadParser() {
  const weekSchedule = loadWeekSchedule();
  const weekSync = loadWeekSync(weekSchedule);
  return loadTsModule("./commissionerOverrideParser.ts", {
    "@/bot/dynastyWeekSync": weekSync,
    "@/bot/time": { MS_PER_HOUR: 3_600_000 },
    "@/lib/weekSchedule": weekSchedule,
  });
}

function loadPermissions() {
  const warnings = [];
  const mod = loadTsModule("./permissions.ts", {
    "discord.js": { PermissionFlagsBits: { ManageGuild: 32n } },
    "@/bot/logger": {
      logWarn: (msg) => warnings.push(msg),
    },
  });
  return { ...mod, warnings };
}

function loadInMemoryStores() {
  const weekSchedule = loadWeekSchedule();
  const enqueuedAnnouncements = [];
  const gameSchedule = loadTsModule("./gameSchedule.ts", {
    "@/bot/time": { MS_PER_HOUR: 3_600_000 },
  });
  const teamNaming = loadTsModule("./store/teamNaming.ts", {});
  const readyStoreMod = loadTsModule("./store/readyStore.ts", {
    "@/bot/config": {
      getLeagueConfig: () => ({ dynastyId: "default", startWeek: 0, advanceThreshold: null }),
      getTeamDiscordLinks: () => ({}),
    },
    "@/bot/gameSchedule": gameSchedule,
    "@/bot/store/supabaseReadyStore": { SupabaseReadyStore: class {} },
    "@/bot/store/teamNaming": teamNaming,
    "@/bot/store/weekAnnouncementStore": {
      getWeekAnnouncementStore: () => ({
        enqueue: async (item) => enqueuedAnnouncements.push(item),
      }),
    },
    "@/lib/supabase/service": {
      getSupabaseServiceClient: () => { throw new Error("no supabase"); },
      hasSupabaseServiceCredentials: () => false,
    },
    "@/lib/weekSchedule": weekSchedule,
  });
  const advanceStoreMod = loadTsModule("./store/dynastyAdvanceStore.ts", {
    "@/bot/store/memberUserId": { toMemberUserId: (v) => Number(v) },
    "@/lib/supabase/service": {
      getSupabaseServiceClient: () => { throw new Error("no supabase"); },
      hasSupabaseServiceCredentials: () => false,
    },
  });
  return {
    InMemoryReadyStore: readyStoreMod.InMemoryReadyStore,
    InMemoryDynastyAdvanceStore: advanceStoreMod.InMemoryDynastyAdvanceStore,
    enqueuedAnnouncements,
    weekSchedule,
  };
}

function makeFakeDiscordJs() {
  class FakeBuilder {
    constructor() { this.data = {}; }
    setCustomId(v) { this.data.customId = v; return this; }
    setLabel(v) { this.data.label = v; return this; }
    setStyle(v) { this.data.style = v; return this; }
    setURL(v) { this.data.url = v; return this; }
    setDisabled(v) { this.data.disabled = v; return this; }
    setTitle(v) { this.data.title = v; return this; }
    setColor(v) { this.data.color = v; return this; }
    setDescription(v) { this.data.description = v; return this; }
    addComponents(...items) { this.components = items; return this; }
  }
  return {
    ActionRowBuilder: FakeBuilder,
    ButtonBuilder: FakeBuilder,
    EmbedBuilder: FakeBuilder,
    ButtonStyle: { Success: 3, Secondary: 2, Primary: 1 },
    MessageFlags: { Ephemeral: 64 },
  };
}

function loadChatAndButtons({ commissionerRoleId = "comm-role-1" } = {}) {
  const weekSchedule = loadWeekSchedule();
  const weekSync = loadWeekSync(weekSchedule);
  const effectiveDeadline = loadEffectiveDeadline();
  const parser = loadParser();
  const permissions = loadPermissions();
  const discordJs = makeFakeDiscordJs();
  const weekDeadline = loadTsModule("./ui/weekDeadline.ts", {});
  const logs = [];
  const errors = [];
  const dashboardCalls = [];

  const buttons = loadTsModule("./commissionerOverrideButtons.ts", {
    "discord.js": discordJs,
    "@/bot/config": { getLeagueConfig: () => ({ commissionerRoleId }) },
    "@/bot/syncGate": { releaseHeldGateByCommissioner: async () => ({ released: false, label: null }) },
    "@/bot/effectiveDeadline": effectiveDeadline,
    "@/bot/logger": { logBot: (m) => logs.push(m), logError: (m, e) => errors.push([m, e]) },
    "@/bot/permissions": permissions,
    "@/bot/statusDashboard": { updateStatusDashboard: async (c) => { dashboardCalls.push(c); } },
    "@/bot/store/dynastyAdvanceStore": { getDynastyAdvanceStore: () => { throw new Error("pass deps"); } },
    "@/bot/store/readyStore": { getReadyStore: () => { throw new Error("pass deps"); } },
    "@/bot/ui/weekAdvanceCard": {
      formatEasternDeadline: (iso) => (iso ? `ET(${iso})` : undefined),
    },
    "@/bot/ui/weekDeadline": weekDeadline,
    "@/lib/weekSchedule": weekSchedule,
  });

  const chat = loadTsModule("./commissionerOverrideChat.ts", {
    "@/bot/commissionerOverrideButtons": buttons,
    "@/bot/commissionerOverrideParser": parser,
    "@/bot/config": { getLeagueConfig: () => ({ commissionerRoleId }) },
    "@/bot/syncGate": { releaseHeldGateByCommissioner: async () => ({ released: false, label: null }) },
    "@/bot/dynastyStatus": {
      getDynastyStatusSnapshot: async () => ({ periodDisplayName: "Preseason" }),
    },
    "@/bot/effectiveDeadline": effectiveDeadline,
    "@/bot/logger": { logError: (m, e) => errors.push([m, e]) },
    "@/bot/permissions": permissions,
    "@/bot/store/dynastyAdvanceStore": { getDynastyAdvanceStore: () => { throw new Error("pass deps"); } },
    "@/bot/store/readyStore": { getReadyStore: () => { throw new Error("pass deps"); } },
    "@/bot/ui/weekAdvanceCard": {
      formatEasternDeadline: (iso) => (iso ? `ET(${iso})` : undefined),
    },
    "@/bot/ui/weekDeadline": weekDeadline,
    "@/lib/grok/client": { generateNarrative: async () => "" },
    "@/lib/weekSchedule": weekSchedule,
  });

  return { buttons, chat, parser, permissions, weekSchedule, weekSync, effectiveDeadline, logs, errors, dashboardCalls };
}

function makeMessage({
  authorId = "user-1",
  roles = [],
  inGuild = true,
  channelId = "chan-1",
  fetchMember,
} = {}) {
  const replies = [];
  const edits = [];
  const msg = {
    author: { id: authorId },
    channelId,
    inGuild: () => inGuild,
    member: inGuild && !fetchMember ? { roles: { cache: new Set(roles) } } : null,
    guild: inGuild
      ? {
          members: {
            fetch: fetchMember ?? (async () => ({ roles: { cache: new Set(roles) } })),
          },
        }
      : null,
    reply: async (payload) => {
      replies.push(payload);
      return {
        id: `reply-${replies.length}`,
        edit: async (editPayload) => { edits.push(editPayload); },
      };
    },
    _replies: replies,
    _edits: edits,
  };
  return msg;
}

function makeButtonInteraction({
  customId,
  userId = "user-1",
  roles = [],
  fetchMember,
  channelSent = [],
} = {}) {
  const replies = [];
  const updates = [];
  return {
    customId,
    user: { id: userId },
    client: { _fake: true },
    member: !fetchMember ? { roles: { cache: new Set(roles) } } : null,
    guild: {
      members: {
        fetch: fetchMember ?? (async () => ({ roles: { cache: new Set(roles) } })),
      },
    },
    channel: {
      send: async (payload) => { channelSent.push(payload); },
    },
    reply: async (payload) => { replies.push(payload); },
    update: async (payload) => { updates.push(payload); },
    _replies: replies,
    _updates: updates,
    _channelSent: channelSent,
  };
}

// ============================================================================
// 1. PARSER TESTS (§6.4)
// ============================================================================

test("Parser: all §2.2 examples parse to expected intents and values", () => {
  const parser = loadParser();
  // Wednesday, Dec 23, 2026 10:00 AM EST (15:00 UTC)
  const now = new Date("2026-12-23T15:00:00.000Z");

  // Week examples
  assert.deepEqual(parser.parseCommissionerOverride("override week to Week 0", now), {
    kind: "week", weekIndex: 1, reason: undefined, quietly: false,
  });
  assert.deepEqual(parser.parseCommissionerOverride("set current week to Preseason", now), {
    kind: "week", weekIndex: 0, reason: undefined, quietly: false,
  });
  assert.deepEqual(parser.parseCommissionerOverride("override week to Conference Championships", now), {
    kind: "week", weekIndex: 17, reason: undefined, quietly: false,
  });
  assert.deepEqual(parser.parseCommissionerOverride("set week to CCG", now), {
    kind: "week", weekIndex: 17, reason: undefined, quietly: false,
  });

  // Deadline examples
  const fri = parser.parseCommissionerOverride("push deadline to Friday 9pm ET", now);
  assert.equal(fri.kind, "deadline");
  assert.equal(fri.deadline.mode, "absolute");
  // Friday Dec 25, 2026 9:00 PM EST = Dec 26 02:00 UTC
  assert.equal(fri.deadline.iso, "2026-12-26T02:00:00.000Z");

  const ext = parser.parseCommissionerOverride("extend deadline by 24 hours", now);
  assert.deepEqual(ext, {
    kind: "deadline",
    deadline: { mode: "relative_extend", hours: 24, raw: "24 hours" },
    reason: undefined,
    quietly: false,
  });

  const tom = parser.parseCommissionerOverride("set deadline to tomorrow 8pm", now);
  assert.equal(tom.kind, "deadline");
  // Thu Dec 24, 2026 8:00 PM EST = Dec 25 01:00 UTC
  assert.equal(tom.deadline.iso, "2026-12-25T01:00:00.000Z");

  const slash = parser.parseCommissionerOverride("advance deadline 12/26 10pm ET", now);
  assert.equal(slash.kind, "deadline");
  // Sat Dec 26, 2026 10:00 PM EST = Dec 27 03:00 UTC
  assert.equal(slash.deadline.iso, "2026-12-27T03:00:00.000Z");

  // Combined
  const combined = parser.parseCommissionerOverride("set week to Week 1 and deadline to Sunday 8pm ET", now);
  assert.equal(combined.kind, "week+deadline");
  assert.equal(combined.weekIndex, 2);
  // Sun Dec 27, 2026 8:00 PM EST = Dec 28 01:00 UTC
  assert.equal(combined.deadline.iso, "2026-12-28T01:00:00.000Z");

  // Pause
  for (const phrase of [
    "pause deadline",
    "hold the clock",
    "pause advance clock",
    "freeze the preseason clock",
  ]) {
    assert.equal(parser.parseCommissionerOverride(phrase, now)?.kind, "pause", phrase);
  }

  // Fresh reset / unpause
  assert.equal(parser.parseCommissionerOverride("reset deadline", now)?.kind, "reset");
  const start24 = parser.parseCommissionerOverride("start clock 24h", now);
  assert.equal(start24.kind, "reset");
  assert.equal(start24.resetHours, 24);

  const resume48 = parser.parseCommissionerOverride("resume clock for 48 hours", now);
  assert.equal(resume48.kind, "reset");
  assert.equal(resume48.resetHours, 48);

  const unpauseAbs = parser.parseCommissionerOverride("unpause and set deadline to tomorrow 8pm ET", now);
  assert.equal(unpauseAbs.kind, "reset");
  assert.equal(unpauseAbs.deadlineIso, "2026-12-25T01:00:00.000Z");

  // Clear
  assert.equal(parser.parseCommissionerOverride("clear override", now)?.kind, "clear");
  assert.equal(parser.parseCommissionerOverride("reset override to API sync", now)?.kind, "clear");

  // Inspect
  assert.equal(parser.parseCommissionerOverride("show override status", now)?.kind, "status");
  assert.equal(parser.parseCommissionerOverride("override status", now)?.kind, "status");

  // Non-override falls through
  assert.equal(parser.parseCommissionerOverride("who is #1 in Elo right now?", now), undefined);
});

test("Parser: week aliases, POST Wk N ambiguity, EST/EDT boundaries, and validation errors", () => {
  const parser = loadParser();

  // Week aliases
  assert.equal(parser.resolveWeekLabel("REG Wk 1"), 1); // Week 0
  assert.equal(parser.resolveWeekLabel("PRE Wk 1"), 0); // Preseason
  assert.equal(parser.resolveWeekLabel("CCG"), 17); // Conference Championships
  assert.equal(parser.resolveWeekLabel("POST Wk 1"), "ambiguous");
  assert.equal(parser.parseCommissionerOverride("override week to POST Wk 1")?.kind, "ambiguous");

  // EST (Dec) vs EDT (July)
  const estNow = new Date("2026-12-23T15:00:00.000Z");
  const estRes = parser.resolveEasternDeadline("Dec 25 8pm ET", estNow);
  assert.equal(estRes.iso, "2026-12-26T01:00:00.000Z"); // UTC-5

  const edtNow = new Date("2026-07-10T15:00:00.000Z");
  const edtRes = parser.resolveEasternDeadline("Jul 11 8pm ET", edtNow);
  assert.equal(edtRes.iso, "2026-07-12T00:00:00.000Z"); // UTC-4

  // Weekday next occurrence (if Wednesday 9am ET is already past at 10am ET -> next Wednesday)
  const nextWed = parser.resolveEasternDeadline("Wednesday 9am ET", estNow);
  assert.equal(nextWed.iso, "2026-12-30T14:00:00.000Z");

  // Missing am/pm rejected
  const noAmPm = parser.resolveEasternDeadline("tomorrow 8 ET", estNow);
  assert.match(noAmPm.error, /AM or PM/i);

  // Date with no time rejected
  const noTime = parser.resolveEasternDeadline("Friday", estNow);
  assert.match(noTime.error, /include a time/i);

  // Past time rejected
  const past = parser.resolveEasternDeadline("today 9am ET", estNow);
  assert.match(past.error, /in the past/i);

  // > 14 days rejected
  const tooFar = parser.resolveEasternDeadline("Jan 15 8pm ET", estNow);
  assert.match(tooFar.error, /14 days/i);

  // Non-Eastern timezone rejected
  for (const badZone of ["tomorrow 8pm PT", "tomorrow 8pm CST", "tomorrow 8pm UTC"]) {
    const res = parser.resolveEasternDeadline(badZone, estNow);
    assert.match(res.error, /Eastern/i, badZone);
  }

  // Extend while paused rejected with guidance
  const extPaused = parser.resolveDeadlineFromSpec(
    { mode: "relative_extend", hours: 24, raw: "24 hours" },
    { kind: "paused" },
    estNow,
  );
  assert.match(extPaused.error, /The clock is paused. Say `start clock 24h` or `set deadline to/i);

  // Reason + quietly
  const withReason = parser.parseCommissionerOverride("pause deadline quietly because waiting on JPATT", estNow);
  assert.deepEqual(withReason, { kind: "pause", quietly: true, reason: "waiting on JPATT" });
});

// ============================================================================
// 2. GROK FALLBACK TESTS (§6.4)
// ============================================================================

test("Grok fallback: malformed JSON, unknown labels, and prompt injection produce no proposal; valid JSON still requires confirmation", async () => {
  const parser = loadParser();
  const now = new Date("2026-12-23T15:00:00.000Z");

  assert.equal(parser.parseGrokOverrideJson("not json at all", now), undefined);
  assert.equal(parser.parseGrokOverrideJson('{"intent":"week","weekLabel":"POST Wk 2"}', now), undefined);
  assert.equal(parser.parseGrokOverrideJson('{"intent":"week","weekLabel":"Narnia"}', now), undefined);
  assert.equal(parser.parseGrokOverrideJson('{"intent":"execute_sql","weekLabel":"Week 1"}', now), undefined);
  assert.equal(parser.parseGrokOverrideJson('{"intent":"deadline","deadlineText":"tomorrow 8pm PT"}', now), undefined);

  const valid = parser.parseGrokOverrideJson(
    '{"intent":"reset","weekLabel":null,"deadlineText":"tomorrow 8pm ET","relativeHours":null,"resetHours":null}',
    now,
  );
  assert.equal(valid.kind, "reset");
  assert.equal(valid.deadlineIso, "2026-12-25T01:00:00.000Z");

  // Full chat flow with Grok fallback still posts confirmation buttons and never mutates directly
  const env = loadChatAndButtons({ commissionerRoleId: "comm-role-1" });
  const stores = loadInMemoryStores();
  const readyStore = new stores.InMemoryReadyStore({ dynastyId: "d1", startWeek: 0, advanceThreshold: null });
  await readyStore.syncWeekFromApi("123:2026:1", 0);
  const advanceStore = new stores.InMemoryDynastyAdvanceStore();

  const msg = makeMessage({ authorId: "comm-1", roles: ["comm-role-1"] });
  const handled = await env.chat.handleCommissionerOverrideMessage(msg, "override please hold everything for JPATT", {
    readyStore,
    advanceStore,
    hasGrokCredentials: () => true,
    generateNarrative: async () => '{"intent":"pause","weekLabel":null,"deadlineText":null,"relativeHours":null,"resetHours":null}',
    now: () => now,
  });
  assert.equal(handled, true);
  assert.equal(msg._replies.length, 1);
  assert.equal(msg._replies[0].components.length, 1); // Confirmation buttons required!
  assert.equal((await readyStore.getWeekState()).overridePaused, false); // Not mutated yet!
});

// ============================================================================
// 3. AUTHORIZATION TESTS (§3 & §6.4)
// ============================================================================

test("Authorization: strict DISCORD_COMMISSIONER_ROLE_ID only (fail closed, no ManageGuild fallback, DMs denied, button checks)", async () => {
  const env = loadChatAndButtons({ commissionerRoleId: "comm-role-1" });
  const stores = loadInMemoryStores();
  const readyStore = new stores.InMemoryReadyStore({ dynastyId: "d1", startWeek: 0, advanceThreshold: null });
  await readyStore.syncWeekFromApi("123:2026:1", 0);
  const advanceStore = new stores.InMemoryDynastyAdvanceStore();

  // Member with ManageGuild (simulated via permissions) WITHOUT comm-role-1 -> DENIED
  const manageGuildMsg = makeMessage({ authorId: "admin-no-role", roles: ["other-role"] });
  manageGuildMsg.member.permissions = { has: () => true };
  assert.equal(
    await env.chat.handleCommissionerOverrideMessage(manageGuildMsg, "pause deadline", { readyStore, advanceStore }),
    true,
  );
  assert.equal(manageGuildMsg._replies[0].content, "Only a commissioner can change the week or deadline.");
  assert.deepEqual(manageGuildMsg._replies[0].allowedMentions, { parse: [] });

  // DISCORD_COMMISSIONER_ROLE_ID unset/blank -> DENIED (fail closed)
  const unsetEnv = loadChatAndButtons({ commissionerRoleId: "" });
  const adminMsg = makeMessage({ authorId: "comm-1", roles: ["comm-role-1"] });
  assert.equal(
    await unsetEnv.chat.handleCommissionerOverrideMessage(adminMsg, "pause deadline", { readyStore, advanceStore }),
    true,
  );
  assert.equal(adminMsg._replies[0].content, "Only a commissioner can change the week or deadline.");

  // Unresolvable member -> DENIED
  const unresolvable = makeMessage({
    authorId: "ghost",
    fetchMember: async () => { throw new Error("Unknown Member"); },
  });
  assert.equal(
    await env.chat.handleCommissionerOverrideMessage(unresolvable, "pause deadline", { readyStore, advanceStore }),
    true,
  );
  assert.equal(unresolvable._replies[0].content, "Only a commissioner can change the week or deadline.");

  // DM path -> DENIED
  const dmMsg = makeMessage({ authorId: "comm-1", inGuild: false });
  assert.equal(
    await env.chat.handleCommissionerOverrideMessage(dmMsg, "pause deadline", { readyStore, advanceStore }),
    true,
  );
  assert.equal(dmMsg._replies[0].content, "Only a commissioner can change the week or deadline.");

  // Valid commissioner creates proposal
  const commMsg = makeMessage({ authorId: "comm-1", roles: ["comm-role-1"] });
  assert.equal(
    await env.chat.handleCommissionerOverrideMessage(commMsg, "pause deadline", { readyStore, advanceStore }),
    true,
  );
  const applyCustomId = commMsg._replies[0].components[0].components[0].data.customId;
  const cancelCustomId = commMsg._replies[0].components[0].components[1].data.customId;

  // Non-commissioner clicking Apply or Cancel -> ephemeral refusal, proposal stays intact
  for (const cid of [applyCustomId, cancelCustomId]) {
    const nonCommBtn = makeButtonInteraction({ customId: cid, userId: "coach-2", roles: ["active-member"] });
    assert.equal(await env.buttons.handleCommissionerOverrideButton(nonCommBtn, { readyStore, advanceStore }), true);
    assert.equal(nonCommBtn._replies[0].content, "Only a commissioner can apply overrides.");
    assert.equal(nonCommBtn._replies[0].flags, 64);
  }
  // Proposal is still intact so commissioner can apply it
  const commBtn = makeButtonInteraction({ customId: applyCustomId, userId: "comm-1", roles: ["comm-role-1"] });
  assert.equal(await env.buttons.handleCommissionerOverrideButton(commBtn, { readyStore, advanceStore }), true);
  assert.equal((await readyStore.getWeekState()).overridePaused, true);

  // Non-commissioner clicking Undo -> ephemeral refusal
  const undoCustomId = commBtn._updates[0].components[0].components[0].data.customId;
  const nonCommUndo = makeButtonInteraction({ customId: undoCustomId, userId: "coach-2", roles: [] });
  assert.equal(await env.buttons.handleCommissionerOverrideButton(nonCommUndo, { readyStore, advanceStore }), true);
  assert.equal(nonCommUndo._replies[0].content, "Only a commissioner can apply overrides.");
  assert.equal((await readyStore.getWeekState()).overridePaused, true);
});

// ============================================================================
// 4. CONFIRMATION: TTL, STALE GUARD, CANCEL, UNDO, REPLACEMENT (§6.4)
// ============================================================================

test("Confirmation: TTL expiry, stale guard, Cancel, Undo, and replacement of pending proposal", async () => {
  const env = loadChatAndButtons({ commissionerRoleId: "comm-role-1" });
  const stores = loadInMemoryStores();
  const readyStore = new stores.InMemoryReadyStore({ dynastyId: "d1", startWeek: 0, advanceThreshold: null });
  await readyStore.syncWeekFromApi("123:2026:1", 0);
  const advanceStore = new stores.InMemoryDynastyAdvanceStore();
  let now = new Date("2026-12-23T15:00:00.000Z");

  // 1. Cancel changes nothing
  const msg1 = makeMessage({ authorId: "comm-1", roles: ["comm-role-1"] });
  await env.chat.handleCommissionerOverrideMessage(msg1, "pause deadline", { readyStore, advanceStore, now: () => now });
  const cancelId = msg1._replies[0].components[0].components[1].data.customId;
  const cancelBtn = makeButtonInteraction({ customId: cancelId, userId: "comm-1", roles: ["comm-role-1"] });
  await env.buttons.handleCommissionerOverrideButton(cancelBtn, { readyStore, advanceStore, now: () => now });
  assert.equal(cancelBtn._updates[0].content, "Override cancelled. Nothing changed.");
  assert.equal((await readyStore.getWeekState()).overridePaused, false);

  // 2. Replacement disables previous proposal from same commissioner
  const msg2a = makeMessage({ authorId: "comm-1", roles: ["comm-role-1"] });
  await env.chat.handleCommissionerOverrideMessage(msg2a, "pause deadline", { readyStore, advanceStore, now: () => now });
  const msg2b = makeMessage({ authorId: "comm-1", roles: ["comm-role-1"] });
  await env.chat.handleCommissionerOverrideMessage(msg2b, "override week to Week 0", { readyStore, advanceStore, now: () => now });
  assert.equal(msg2a._edits.length, 1);
  assert.equal(msg2a._edits[0].components[0].components[0].data.disabled, true);

  // 3. TTL expiry (> 5 min) refuses Apply
  const apply2b = msg2b._replies[0].components[0].components[0].data.customId;
  const lateBtn = makeButtonInteraction({ customId: apply2b, userId: "comm-1", roles: ["comm-role-1"] });
  await env.buttons.handleCommissionerOverrideButton(lateBtn, {
    readyStore,
    advanceStore,
    now: () => new Date(now.getTime() + 6 * 60 * 1000),
  });
  assert.match(lateBtn._replies[0].content, /expired/i);

  // 4. Stale-state guard refuses Apply if week changed since proposal
  const msg3 = makeMessage({ authorId: "comm-1", roles: ["comm-role-1"] });
  await env.chat.handleCommissionerOverrideMessage(msg3, "pause deadline", { readyStore, advanceStore, now: () => now });
  const apply3 = msg3._replies[0].components[0].components[0].data.customId;
  await readyStore.syncWeekFromApi("123:2026:2", 1); // API advanced to Week 0!
  const staleBtn = makeButtonInteraction({ customId: apply3, userId: "comm-1", roles: ["comm-role-1"] });
  await env.buttons.handleCommissionerOverrideButton(staleBtn, { readyStore, advanceStore, now: () => now });
  assert.match(staleBtn._updates[0].content, /week changed since this proposal/i);
  assert.equal((await readyStore.getWeekState()).overridePaused, false);

  // 5. Undo restores before_state; Undo refused after newer change
  const msg4 = makeMessage({ authorId: "comm-1", roles: ["comm-role-1"] });
  await env.chat.handleCommissionerOverrideMessage(msg4, "pause deadline quietly", { readyStore, advanceStore, now: () => now });
  const apply4 = msg4._replies[0].components[0].components[0].data.customId;
  const channelSent = [];
  const applyBtn4 = makeButtonInteraction({ customId: apply4, userId: "comm-1", roles: ["comm-role-1"], channelSent });
  await env.buttons.handleCommissionerOverrideButton(applyBtn4, { readyStore, advanceStore, now: () => now });
  assert.equal(channelSent.length, 0); // quietly skipped public notice!
  assert.equal((await readyStore.getWeekState()).overridePaused, true);

  const undoId4 = applyBtn4._updates[0].components[0].components[0].data.customId;
  const undoBtn4 = makeButtonInteraction({ customId: undoId4, userId: "comm-1", roles: ["comm-role-1"] });
  await env.buttons.handleCommissionerOverrideButton(undoBtn4, { readyStore, advanceStore, now: () => now });
  assert.equal((await readyStore.getWeekState()).overridePaused, false);

  // Second undo after newer override is refused
  const resA = await readyStore.applyCommissionerOverride({ actorDiscordId: "comm-1", pause: true, now });
  await readyStore.applyCommissionerOverride({ actorDiscordId: "comm-1", weekIndex: 2, now });
  await assert.rejects(
    () => readyStore.undoCommissionerOverride(resA.auditId, "comm-1", now),
    /newer override/i,
  );
});

// ============================================================================
// 5. SYNC PRECEDENCE TESTS (§4.4 & §6.4)
// ============================================================================

test("Sync precedence: same-period preserves override, new-period expires with effective prev week, catch-up rebinds without announcement", async () => {
  const stores = loadInMemoryStores();
  const readyStore = new stores.InMemoryReadyStore({ dynastyId: "d1", startWeek: 0, advanceThreshold: null });

  // Initial sync: Preseason (0) under period 123:2026:1
  await readyStore.syncWeekFromApi("123:2026:1", 0);
  // Commissioner overrides week to Week 0 (1) and pauses
  await readyStore.applyCommissionerOverride({ actorDiscordId: "comm-1", weekIndex: 1, pause: true });

  // Same-period poll still reporting Preseason (0) -> NO-OP, override preserved!
  const samePeriod = await readyStore.syncWeekFromApi("123:2026:1", 0);
  assert.equal(samePeriod.changed, false);
  assert.equal(samePeriod.weekState.weekNumber, 1);
  assert.equal(samePeriod.weekState.overridePaused, true);
  assert.equal(stores.enqueuedAnnouncements.length, 0);

  // Catch-up: new period 123:2026:2 reports Week 0 (1) == effective week -> REBIND, no announcement!
  const catchUp = await readyStore.syncWeekFromApi("123:2026:2", 1);
  assert.equal(catchUp.changed, false);
  assert.equal(catchUp.weekState.apiPeriodKey, "123:2026:2");
  assert.equal(catchUp.weekState.overrideApiPeriodKey, "123:2026:2");
  assert.equal(catchUp.weekState.overridePaused, true);
  assert.equal(stores.enqueuedAnnouncements.length, 0);
  assert.equal(readyStore.overrideAuditLog.at(-1).action, "rebind_sync");

  // New genuine period 123:2026:3 reports Week 1 (2) != effective week (1) -> EXPIRE, announce 1 -> 2!
  const advance = await readyStore.syncWeekFromApi("123:2026:3", 2);
  assert.equal(advance.changed, true);
  assert.equal(advance.previousWeekNumber, 1);
  assert.equal(advance.weekState.weekNumber, 2);
  assert.equal(advance.weekState.overrideActive, false);
  assert.equal(advance.weekState.overridePaused, false);
  assert.equal(stores.enqueuedAnnouncements.length, 1);
  assert.equal(stores.enqueuedAnnouncements[0].previousWeek, 1);
  assert.equal(stores.enqueuedAnnouncements[0].currentWeek, 2);
  assert.equal(readyStore.overrideAuditLog.at(-1).action, "expire_sync");
});

// ============================================================================
// 6. PRECEDENCE & EARLY ADVANCE SKIP TESTS (§4.1, §4.5, §6.4)
// ============================================================================

test("resolveEffectiveDeadline precedence & early-advance skip while paused or commissioner deadline active", async () => {
  const { resolveEffectiveDeadline } = loadEffectiveDeadline();

  // Paused beats everything
  assert.deepEqual(
    resolveEffectiveDeadline({
      week: { isGameWeek: true, deadline: "2026-12-26T00:00:00.000Z", overrideActive: true, overridePaused: true, overrideDeadlineSet: true },
      earlyDeadline: "2026-12-25T00:00:00.000Z",
      earlyAnnounced: true,
    }),
    { kind: "paused" },
  );

  // Commissioner deadline beats announced earlier early-advance deadline
  assert.deepEqual(
    resolveEffectiveDeadline({
      week: { isGameWeek: true, deadline: "2026-12-27T00:00:00.000Z", overrideActive: true, overridePaused: false, overrideDeadlineSet: true },
      earlyDeadline: "2026-12-25T00:00:00.000Z",
      earlyAnnounced: true,
    }),
    { kind: "deadline", iso: "2026-12-27T00:00:00.000Z", source: "commissioner" },
  );

  // No override: announced earlier early-advance wins
  assert.deepEqual(
    resolveEffectiveDeadline({
      week: { isGameWeek: true, deadline: "2026-12-27T00:00:00.000Z", overrideActive: false, overridePaused: false, overrideDeadlineSet: false },
      earlyDeadline: "2026-12-25T00:00:00.000Z",
      earlyAnnounced: true,
    }),
    { kind: "deadline", iso: "2026-12-25T00:00:00.000Z", source: "early_advance" },
  );

  // Early advance returns early when paused or commissioner deadline active (API never called)
  let apiCalled = false;
  const loadEarly = (weekState) => loadTsModule("./dynastyEarlyAdvance.ts", {
    "@/bot/channels": { fetchSendableTextChannel: async () => { throw new Error("should not send"); } },
    "@/bot/config": { getAnnounceChannelId: () => "chan-1" },
    "@/bot/commissionerNotifications": { notifyCommissioners: async () => { throw new Error("should not dm"); } },
    "@/bot/dynastyStatus": { getDynastyApiClient: () => { apiCalled = true; throw new Error("should not call api"); } },
    "@/bot/dynastyMembers": { listActiveHumanCoaches: (d) => d },
    "@/bot/dynastyWeekSync": { getApiPeriodKey: () => "123:2026:2" },
    "@/bot/logger": { logError: () => {}, logWarn: () => {} },
    "@/bot/store/dynastyAdvanceStore": { getDynastyAdvanceStore: () => { throw new Error("should not touch store"); } },
    "@/bot/store/readyStore": { getReadyStore: () => ({ getWeekState: async () => weekState }) },
    "@/bot/time": { MS_PER_HOUR: 3_600_000 },
    "@/bot/ui/weekDeadline": { formatDeadline: (d) => d },
  });

  const snap = { response: { league_id: 123, period: { id: 2, season: 2026 }, data: [] }, periodDisplayName: "Week 1" };
  await loadEarly({ isGameWeek: true, apiPeriodKey: "123:2026:2", advancedAt: "2026-12-23T00:00:00.000Z", overridePaused: true }).processDynastyEarlyAdvance({}, snap);
  await loadEarly({ isGameWeek: true, apiPeriodKey: "123:2026:2", advancedAt: "2026-12-23T00:00:00.000Z", overrideDeadlineSet: true }).processDynastyEarlyAdvance({}, snap);
  assert.equal(apiCalled, false);
});

// ============================================================================
// 7. PRIMARY JPATT USE CASE: PAUSE -> ZERO PINGS -> START CLOCK 24H/48H (§6.4)
// ============================================================================

test("Primary JPATT workflow: pause in Preseason -> zero reminders & PAUSED poster -> start clock 24h (6h window) & 48h (12h window)", async () => {
  const env = loadChatAndButtons({ commissionerRoleId: "comm-role-1" });
  const stores = loadInMemoryStores();
  const readyStore = new stores.InMemoryReadyStore({ dynastyId: "d1", startWeek: 0, advanceThreshold: null });
  const advanceStore = new stores.InMemoryDynastyAdvanceStore();
  const periodKey = "123:2026:1";
  await readyStore.syncWeekFromApi(periodKey, 0);

  // Pre-seed stale deadline notifications + all-ready
  for (const key of ["deadline-warning-12h", "deadline-warning-6h", "deadline-overdue", "all-ready"]) {
    await advanceStore.claimNotification(123, periodKey, key);
    await advanceStore.completeNotification(123, periodKey, key);
  }

  // Step 1: Commissioner pauses deadline
  const t0 = new Date("2026-12-23T15:00:00.000Z");
  const pauseMsg = makeMessage({ authorId: "comm-1", roles: ["comm-role-1"] });
  await env.chat.handleCommissionerOverrideMessage(pauseMsg, "pause deadline", {
    readyStore, advanceStore, now: () => t0,
  });
  const pauseApplyId = pauseMsg._replies[0].components[0].components[0].data.customId;
  const pauseBtn = makeButtonInteraction({ customId: pauseApplyId, userId: "comm-1", roles: ["comm-role-1"] });
  await env.buttons.handleCommissionerOverrideButton(pauseBtn, {
    readyStore, advanceStore, now: () => t0,
  });
  assert.equal((await readyStore.getWeekState()).overridePaused, true);
  assert.equal(env.dashboardCalls.length, 1);

  // Step 2: Same-period sync during pause keeps it paused
  await readyStore.syncWeekFromApi(periodKey, 0);
  assert.equal((await readyStore.getWeekState()).overridePaused, true);

  // Step 3: Wave 4 notification poll far past old deadline sends ZERO warnings/overdue while paused
  const sentNotifs = [];
  const notifMod = loadTsModule("./dynastyAdvanceNotifications.ts", {
    "@/lib/holidays": { deriveHolidayName: () => null, holidayReasonLine: () => null },
    "@/bot/channels": { fetchSendableTextChannel: async () => ({ send: async (p) => sentNotifs.push(p) }) },
    "@/bot/config": {
      getAnnounceChannelId: () => "chan-1",
      getStatusChannelId: () => "chan-2",
      getLeagueConfig: () => ({ commissionerRoleId: "comm-role-1" }),
    },
    "@/bot/dynastyReadiness": {
      computeCoachReadiness: () => [
        { memberUserId: 1, userName: "RibFalcon", teamName: "Ohio State", ready: true, discordUserId: "d1" },
        { memberUserId: 2, userName: "Alonius38", teamName: "Michigan", ready: false, discordUserId: "d2" },
      ],
    },
    "@/bot/dynastyStatus": { getDynastyStatusSnapshot: async () => { throw new Error("unused"); } },
    "@/bot/dynastyWeekSync": { getApiPeriodKey: () => periodKey },
    "@/bot/effectiveDeadline": env.effectiveDeadline,
    "@/bot/logger": { logError: () => {}, logWarn: () => {} },
    "@/bot/store/dynastyAdvanceStore": { getDynastyAdvanceStore: () => advanceStore },
    "@/bot/store/readyStore": { getReadyStore: () => readyStore },
    "@/bot/time": { MS_PER_HOUR: 3_600_000 },
    "@/bot/ui/weekDeadline": { formatDeadline: (d) => d },
  });
  const snap = { response: { league_id: 123, period: { id: 1, season: 2026, season_text: "2026 PRE Wk 1" }, data: [] }, links: [] };
  await notifMod.processDynastyAdvanceNotifications({}, snap, { now: new Date("2026-12-30T00:00:00.000Z") });
  assert.equal(sentNotifs.length, 0);

  // Step 4: #week-advances poster receives deadlinePaused=true (never unavailable)
  const posterInputs = [];
  const membersUi = loadTsModule("./ui/dynastyMembers.ts", {
    "@/lib/website/siteLinks": { siteUrl: (p = "/") => "https://chaos-dynasty-pipeline-production.up.railway.app" + (p === "/" ? "" : p) },
    "@/bot/instantAdvanceButtons": { buildWeekAdvancedActionRow: () => ({ type: 1, components: [] }) },
    "discord.js": {
      ActionRowBuilder: makeFakeDiscordJs().ActionRowBuilder,
      AttachmentBuilder: class { constructor(buf, opts) { this.buf = buf; this.opts = opts; } },
      ButtonBuilder: makeFakeDiscordJs().ButtonBuilder,
      ButtonStyle: { Primary: 1, Secondary: 2, Success: 3 },
    },
    "@/bot/dynastyMembers": {
      buildCoachDisplayNameByTeamKey: () => new Map(),
      buildCoachDisplayNameMap: () => new Map(),
      coachDisplayNameForMember: (m) => m.user_name,
      listActiveHumanCoaches: (d) => d,
    },
    "@/bot/dynastyWeekSync": env.weekSync,
    "@/bot/effectiveDeadline": env.effectiveDeadline,
    "@/bot/logger": { logError: () => {}, logWarn: () => {} },
    "@/bot/store/readyStore": { getReadyStore: () => readyStore },
    "@/bot/store/dynastyAdvanceStore": { getDynastyAdvanceStore: () => advanceStore },
    "@/bot/ui/dynastyStatusPoster": {
      renderDynastyStatusPoster: async (input) => { posterInputs.push(input); return Buffer.from("png"); },
    },
    "@/lib/weekSchedule": env.weekSchedule,
    "@/lib/season/labels": loadTsModule("../lib/season/labels.ts", { "@/lib/weekSchedule": env.weekSchedule }),
  });
  await membersUi.buildDynastyMembersMessage({
    response: { league_id: 123, data_version: 1, period: { id: 1, season: 2026, season_text: "2026 PRE Wk 1", first_seen_at: t0.toISOString(), last_seen_at: t0.toISOString() }, data: [] },
    links: [],
    periodDisplayName: "Preseason",
    pulledAt: t0.toISOString(),
  });
  assert.equal(posterInputs[0].deadlinePaused, true);
  assert.equal(posterInputs[0].deadline, undefined);

  // Step 5: Commissioner runs "start clock 24h"
  const tReset = new Date("2026-12-10T12:00:00.000Z");
  const resetMsg = makeMessage({ authorId: "comm-1", roles: ["comm-role-1"] });
  await env.chat.handleCommissionerOverrideMessage(resetMsg, "start clock 24h", {
    readyStore, advanceStore, now: () => tReset,
  });
  const resetApplyId = resetMsg._replies[0].components[0].components[0].data.customId;
  const resetBtn = makeButtonInteraction({ customId: resetApplyId, userId: "comm-1", roles: ["comm-role-1"] });
  await env.buttons.handleCommissionerOverrideButton(resetBtn, {
    readyStore, advanceStore, now: () => tReset,
  });
  assert.equal(env.dashboardCalls.length, 2);

  const afterReset = await readyStore.getWeekState();
  assert.equal(afterReset.overridePaused, false);
  assert.equal(afterReset.advancedAt, tReset.toISOString());
  assert.equal(afterReset.deadline, "2026-12-11T12:00:00.000Z");

  // Stale deadline dedupe rows deleted, all-ready KEPT
  assert.equal(await advanceStore.notificationSent(123, periodKey, "deadline-warning-12h"), false);
  assert.equal(await advanceStore.notificationSent(123, periodKey, "deadline-warning-6h"), false);
  assert.equal(await advanceStore.notificationSent(123, periodKey, "deadline-overdue"), false);
  assert.equal(await advanceStore.notificationSent(123, periodKey, "all-ready"), true);

  // Step 6: 6h warning window fires inside last 6h, NOT before, and overdue after deadline (once each)
  // 10h remaining -> no warning
  await notifMod.processDynastyAdvanceNotifications({}, snap, { now: new Date("2026-12-11T02:00:00.000Z") });
  assert.equal(sentNotifs.length, 0);
  // 5h remaining -> 6h warning fires once
  await notifMod.processDynastyAdvanceNotifications({}, snap, { now: new Date("2026-12-11T07:00:00.000Z") });
  assert.equal(sentNotifs.length, 1);
  assert.match(sentNotifs[0].content, /Reminder/);
  // Repeat inside 6h -> deduped
  await notifMod.processDynastyAdvanceNotifications({}, snap, { now: new Date("2026-12-11T08:00:00.000Z") });
  assert.equal(sentNotifs.length, 1);
  // Past deadline -> overdue fires once
  await notifMod.processDynastyAdvanceNotifications({}, snap, { now: new Date("2026-12-11T12:30:00.000Z") });
  assert.equal(sentNotifs.length, 2);
  assert.match(sentNotifs[1].content, /past its advance deadline/);
  await notifMod.processDynastyAdvanceNotifications({}, snap, { now: new Date("2026-12-11T13:30:00.000Z") });
  assert.equal(sentNotifs.length, 2);

  // Step 7: A 48h reset produces the 12h warning window
  const t48 = new Date("2026-12-12T12:00:00.000Z");
  await readyStore.applyCommissionerOverride({
    actorDiscordId: "comm-1",
    resetClock: { hours: 48 },
    now: t48,
  });
  await advanceStore.resetDeadlineNotifications(123, periodKey);
  // 11h remaining (Dec 14 01:00Z, deadline Dec 14 12:00Z) -> 12h warning fires!
  await notifMod.processDynastyAdvanceNotifications({}, snap, { now: new Date("2026-12-14T01:00:00.000Z") });
  assert.equal(sentNotifs.length, 3);
  assert.equal(await advanceStore.notificationSent(123, periodKey, "deadline-warning-12h"), true);
});

// ============================================================================
// 8. REMINDER RESET RULES & WEEK OVERRIDE DASHBOARD (§6.4)
// ============================================================================

test("Reminders: extending later deletes stale rows; pulling earlier keeps them; week change deletes all-ready", async () => {
  const env = loadChatAndButtons({ commissionerRoleId: "comm-role-1" });
  const stores = loadInMemoryStores();
  const readyStore = new stores.InMemoryReadyStore({ dynastyId: "d1", startWeek: 0, advanceThreshold: null });
  const advanceStore = new stores.InMemoryDynastyAdvanceStore();
  const periodKey = "123:2026:1";
  await readyStore.syncWeekFromApi(periodKey, 0);
  const now = new Date("2026-12-23T15:00:00.000Z");
  // Set initial deadline to Dec 25 20:00Z
  await readyStore.applyCommissionerOverride({ actorDiscordId: "comm-1", deadline: "2026-12-25T20:00:00.000Z", now });

  // Mark warnings + all-ready sent
  for (const k of ["deadline-warning-6h", "deadline-overdue", "all-ready"]) {
    await advanceStore.claimNotification(123, periodKey, k);
    await advanceStore.completeNotification(123, periodKey, k);
  }

  // Pull deadline EARLIER (Dec 24 20:00Z) -> does NOT delete warning/overdue/all-ready
  const pullMsg = makeMessage({ authorId: "comm-1", roles: ["comm-role-1"] });
  await env.chat.handleCommissionerOverrideMessage(pullMsg, "set deadline to tomorrow 3pm ET", { readyStore, advanceStore, now: () => now });
  const pullApply = pullMsg._replies[0].components[0].components[0].data.customId;
  await env.buttons.handleCommissionerOverrideButton(
    makeButtonInteraction({ customId: pullApply, userId: "comm-1", roles: ["comm-role-1"] }),
    { readyStore, advanceStore, now: () => now },
  );
  assert.equal(await advanceStore.notificationSent(123, periodKey, "deadline-warning-6h"), true);
  assert.equal(await advanceStore.notificationSent(123, periodKey, "all-ready"), true);

  // Extend deadline LATER (+48h) -> deletes warning/overdue, keeps all-ready
  const extMsg = makeMessage({ authorId: "comm-1", roles: ["comm-role-1"] });
  await env.chat.handleCommissionerOverrideMessage(extMsg, "extend deadline by 48 hours", { readyStore, advanceStore, now: () => now });
  const extApply = extMsg._replies[0].components[0].components[0].data.customId;
  await env.buttons.handleCommissionerOverrideButton(
    makeButtonInteraction({ customId: extApply, userId: "comm-1", roles: ["comm-role-1"] }),
    { readyStore, advanceStore, now: () => now },
  );
  assert.equal(await advanceStore.notificationSent(123, periodKey, "deadline-warning-6h"), false);
  assert.equal(await advanceStore.notificationSent(123, periodKey, "deadline-overdue"), false);
  assert.equal(await advanceStore.notificationSent(123, periodKey, "all-ready"), true);

  // Week change -> ALSO deletes all-ready, and does NOT enqueue #lobby announcement
  const wkMsg = makeMessage({ authorId: "comm-1", roles: ["comm-role-1"] });
  await env.chat.handleCommissionerOverrideMessage(wkMsg, "override week to Week 0", { readyStore, advanceStore, now: () => now });
  const wkApply = wkMsg._replies[0].components[0].components[0].data.customId;
  await env.buttons.handleCommissionerOverrideButton(
    makeButtonInteraction({ customId: wkApply, userId: "comm-1", roles: ["comm-role-1"] }),
    { readyStore, advanceStore, now: () => now },
  );
  assert.equal(await advanceStore.notificationSent(123, periodKey, "all-ready"), false);
  assert.equal(stores.enqueuedAnnouncements.length, 0);
});

test("Dashboard & Option C card: week override shows in-game label & valid deadline (not unavailable); paused card shows DEADLINE PAUSED", async () => {
  const env = loadChatAndButtons({ commissionerRoleId: "comm-role-1" });
  const stores = loadInMemoryStores();
  const readyStore = new stores.InMemoryReadyStore({ dynastyId: "d1", startWeek: 0, advanceThreshold: null });
  const advanceStore = new stores.InMemoryDynastyAdvanceStore();
  const periodKey = "123:2026:1";
  await readyStore.syncWeekFromApi(periodKey, 0);
  const now = new Date("2026-12-23T15:00:00.000Z");
  await readyStore.applyCommissionerOverride({
    actorDiscordId: "comm-1",
    weekIndex: 1, // Week 0 (overrides Preseason API period)
    deadline: "2026-12-26T01:00:00.000Z",
    now,
  });

  const posterInputs = [];
  const membersUi = loadTsModule("./ui/dynastyMembers.ts", {
    "@/lib/website/siteLinks": { siteUrl: (p = "/") => "https://chaos-dynasty-pipeline-production.up.railway.app" + (p === "/" ? "" : p) },
    "@/bot/instantAdvanceButtons": { buildWeekAdvancedActionRow: () => ({ type: 1, components: [] }) },
    "discord.js": {
      ActionRowBuilder: makeFakeDiscordJs().ActionRowBuilder,
      AttachmentBuilder: class { constructor(buf, opts) { this.buf = buf; this.opts = opts; } },
      ButtonBuilder: makeFakeDiscordJs().ButtonBuilder,
      ButtonStyle: { Primary: 1, Secondary: 2, Success: 3 },
    },
    "@/bot/dynastyMembers": {
      buildCoachDisplayNameByTeamKey: () => new Map(),
      buildCoachDisplayNameMap: () => new Map(),
      coachDisplayNameForMember: (m) => m.user_name,
      listActiveHumanCoaches: (d) => d,
    },
    "@/bot/dynastyWeekSync": env.weekSync,
    "@/bot/effectiveDeadline": env.effectiveDeadline,
    "@/bot/logger": { logError: () => {}, logWarn: () => {} },
    "@/bot/store/readyStore": { getReadyStore: () => readyStore },
    "@/bot/store/dynastyAdvanceStore": { getDynastyAdvanceStore: () => advanceStore },
    "@/bot/ui/dynastyStatusPoster": {
      renderDynastyStatusPoster: async (input) => { posterInputs.push(input); return Buffer.from("png"); },
    },
    "@/lib/weekSchedule": env.weekSchedule,
    "@/lib/season/labels": loadTsModule("../lib/season/labels.ts", { "@/lib/weekSchedule": env.weekSchedule }),
  });

  await membersUi.buildDynastyMembersMessage({
    response: { league_id: 123, data_version: 1, period: { id: 1, season: 2026, season_text: "2026 PRE Wk 1", first_seen_at: now.toISOString(), last_seen_at: now.toISOString() }, data: [] },
    links: [],
    periodDisplayName: "Preseason",
    pulledAt: now.toISOString(),
  });
  assert.equal(posterInputs[0].periodDisplayName, "Week 0");
  assert.equal(posterInputs[0].deadline, "2026-12-26T01:00:00.000Z");
  assert.equal(posterInputs[0].deadlinePaused, false);
  assert.equal(posterInputs[0].deadlineByCommissioner, true);
});
