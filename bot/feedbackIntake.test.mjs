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

  const mod = loadTsModule("./feedbackIntake.ts", {
    "node:crypto": crypto,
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

function assertSilentMention(reply) {
  assert.deepEqual(reply.allowedMentions, { parse: [], repliedUser: false });
}

// ---------------------------------------------------------------------------
// 1–7. Parsing
// ---------------------------------------------------------------------------

test("parseFeedbackIntake maps all supported prefixes to the right kind", () => {
  const { mod } = createFeedbackModule();
  const cases = [
    ["suggestion: add dark mode", "suggestion", "add dark mode"],
    ["feature: weekly power rankings", "suggestion", "weekly power rankings"],
    ["feature request: export CSV", "suggestion", "export CSV"],
    ["feedback: card looks awesome", "suggestion", "card looks awesome"],
    ["bug: ready button stuck", "bug", "ready button stuck"],
    ["bug report: score wrong", "bug", "score wrong"],
  ];
  for (const [input, expectedKind, expectedContent] of cases) {
    const parsed = mod.parseFeedbackIntake(input);
    assert.equal(parsed.matched, true, input);
    assert.equal(parsed.kind, expectedKind, input);
    assert.equal(parsed.content, expectedContent, input);
    assert.equal(parsed.empty, false, input);
    assert.equal(parsed.truncated, false, input);
  }
});

test("parseFeedbackIntake handles case-insensitivity, spaces around colon, and mention stripping", () => {
  const { mod } = createFeedbackModule();

  const p1 = mod.parseFeedbackIntake("BUG: crash on load");
  assert.equal(p1.matched, true);
  assert.equal(p1.kind, "bug");
  assert.equal(p1.content, "crash on load");

  const p2 = mod.parseFeedbackIntake("Feature Request :   show Elo delta  ");
  assert.equal(p2.matched, true);
  assert.equal(p2.kind, "suggestion");
  assert.equal(p2.content, "show Elo delta");

  const p3 = mod.parseFeedbackIntake("bug :   extra spaces");
  assert.equal(p3.matched, true);
  assert.equal(p3.kind, "bug");
  assert.equal(p3.content, "extra spaces");

  // Mention stripping as done by handleBotMention (both <@id> and <@!id>, including trailing)
  for (const raw of ["<@999> bug: broken card", "<@!999> suggestion: add stats", "bug: trailing mention <@999>"]) {
    const stripped = raw.replace(/<@!?999>/g, "").trim();
    const parsed = mod.parseFeedbackIntake(stripped);
    assert.equal(parsed.matched, true, raw);
    assert.equal(parsed.empty, false, raw);
  }
});

test("parseFeedbackIntake preserves multi-line text and collapses 3+ blank lines to 2", () => {
  const { mod } = createFeedbackModule();
  const parsed = mod.parseFeedbackIntake("bug: line 1\r\nline 2\r\n\r\n\r\n\r\nline 3\n\n\nline 4");
  assert.equal(parsed.matched, true);
  assert.equal(parsed.content, "line 1\nline 2\n\nline 3\n\nline 4");
});

test("parseFeedbackIntake caps at 2000 Unicode code points without splitting emoji", () => {
  const { mod } = createFeedbackModule();
  // 1998 'a' + 3 football emojis = 2001 code points (emojis are surrogate pairs in UTF-16)
  const body = "a".repeat(1998) + "🏈🏈🏈";
  assert.equal(Array.from(body).length, 2001);

  const parsed = mod.parseFeedbackIntake(`bug: ${body}`);
  assert.equal(parsed.matched, true);
  assert.equal(parsed.truncated, true);
  const outCodePoints = Array.from(parsed.content);
  assert.equal(outCodePoints.length, 2000);
  assert.equal(outCodePoints[1998], "🏈");
  assert.equal(outCodePoints[1999], "…");
  // Ensure no lone surrogate characters exist
  assert.equal(parsed.content.isWellFormed(), true);
});

test("parseFeedbackIntake returns matched: false for non-matching prompts", () => {
  const { mod } = createFeedbackModule();
  for (const input of [
    "bug in the card",
    "hey bug: x",
    "bugs: x",
    "what is my Elo rating?",
    "",
  ]) {
    assert.deepEqual(mod.parseFeedbackIntake(input), { matched: false }, input);
  }
});

test("parseFeedbackIntake handles empty body and attachment-only reports", () => {
  const { mod } = createFeedbackModule();

  for (const input of ["bug:", "suggestion:   ", "bug: ok"]) {
    const parsed = mod.parseFeedbackIntake(input, 0);
    assert.equal(parsed.matched, true, input);
    assert.equal(parsed.empty, true, input);
  }

  const withAttachment = mod.parseFeedbackIntake("bug:   ", 1);
  assert.equal(withAttachment.matched, true);
  assert.equal(withAttachment.empty, false);
  assert.equal(withAttachment.content, "(attachment only)");
});

// ---------------------------------------------------------------------------
// 8–13. Tiers & strict Commissioner role detection
// ---------------------------------------------------------------------------

test("classifyFeedbackTriageTier maps all 3 tiers accurately", () => {
  const { mod } = createFeedbackModule();
  assert.equal(mod.classifyFeedbackTriageTier("suggestion", true), "auto_implement_commissioner");
  assert.equal(mod.classifyFeedbackTriageTier("bug", true), "auto_implement_commissioner");
  assert.equal(mod.classifyFeedbackTriageTier("bug", false), "auto_implement_bug");
  assert.equal(mod.classifyFeedbackTriageTier("suggestion", false), "queue_for_rob_approval");
});

test("hasCommissionerRole fails closed when role config is unset/blank even with Manage Server/Admin", () => {
  const permissions = loadPermissions();
  const adminMember = {
    roles: { cache: new Set(["9999999"]) },
    permissions: { has: () => true },
  };

  assert.equal(permissions.hasCommissionerRole(adminMember, { commissionerRoleId: undefined }), false);
  assert.equal(permissions.hasCommissionerRole(adminMember, { commissionerRoleId: "   " }), false);
  // Logged warning once per process
  assert.equal(permissions.warnings.length, 1);

  // Member with Manage Server but not the configured Commissioner role -> false
  assert.equal(
    permissions.hasCommissionerRole(adminMember, { commissionerRoleId: "1270857109885423758" }),
    false,
  );

  // Rob's role holder with configured role -> true
  const robMember = makeMember({
    id: "223514170543308800",
    roleIds: ["1270857109885423758"],
  });
  assert.equal(
    permissions.hasCommissionerRole(robMember, { commissionerRoleId: "1270857109885423758" }),
    true,
  );
  // APIInteractionGuildMember string[] roles form
  assert.equal(
    permissions.hasCommissionerRole({ roles: ["1270857109885423758"] }, { commissionerRoleId: "1270857109885423758" }),
    true,
  );
});

test("handleFeedbackIntake treats missing member with failed fetch as non-commissioner", async () => {
  const { mod, store } = createFeedbackModule();
  const { message, replies } = makeMessage({
    author: { id: "223514170543308800", username: "rob_user", globalName: "Rob" },
    member: null,
    fetchMember: async () => {
      throw new Error("Discord API error");
    },
  });

  const handled = await mod.handleFeedbackIntake(message, "suggestion: add bowl history", {
    webhookDeps: { webhookUrl: "", webhookSecret: "" },
  });
  assert.equal(handled, true);
  const rows = store.listAll();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].isCommissioner, false);
  assert.equal(rows[0].triageTier, "queue_for_rob_approval");
  assert.equal(replies[0].content, mod.TIER_REPLIES.queue_for_rob_approval);
  assertSilentMention(replies[0]);
});

// ---------------------------------------------------------------------------
// 14. Display name resolution
// ---------------------------------------------------------------------------

test("author display name prefers link display_name, falls back to Discord name (never gamertag), and survives lookup errors", async () => {
  // Case A: link with preferred displayName
  {
    const { mod, store } = createFeedbackModule({
      getDynastyStatusSnapshot: async () => ({
        response: { league_id: 123, members: [] },
        links: [{ discordUserId: "u1", leagueId: 123, memberUserId: 1, teamKey: 10, displayName: "Al" }],
      }),
    });
    const { message } = makeMessage({
      id: "m1",
      author: { id: "u1", username: "al_user", globalName: "AlGlobal" },
      member: makeMember({ id: "u1", displayName: "AlServerNick", roleIds: [] }),
    });
    await mod.handleFeedbackIntake(message, "bug: logo missing", {
      webhookDeps: { webhookUrl: "", webhookSecret: "" },
    });
    assert.equal(store.listAll()[0].authorDisplayName, "Al");
  }

  // Case B: link with null displayName -> Discord member display name
  {
    const { mod, store } = createFeedbackModule({
      getDynastyStatusSnapshot: async () => ({
        response: { league_id: 123, members: [] },
        links: [{ discordUserId: "u2", leagueId: 123, memberUserId: 2, teamKey: 20, displayName: null }],
      }),
    });
    const { message } = makeMessage({
      id: "m2",
      author: { id: "u2", username: "tony_user", globalName: "TonyGlobal" },
      member: makeMember({ id: "u2", displayName: "TonyServerNick", roleIds: [] }),
    });
    await mod.handleFeedbackIntake(message, "bug: timer off", {
      webhookDeps: { webhookUrl: "", webhookSecret: "" },
    });
    assert.equal(store.listAll()[0].authorDisplayName, "TonyServerNick");
  }

  // Case C: no link -> Discord name
  {
    const { mod, store } = createFeedbackModule();
    const { message } = makeMessage({
      id: "m3",
      author: { id: "u3", username: "guest_user", globalName: "GuestGlobal" },
      member: makeMember({ id: "u3", displayName: "GuestNick", roleIds: [] }),
    });
    await mod.handleFeedbackIntake(message, "suggestion: add trivia", {
      webhookDeps: { webhookUrl: "", webhookSecret: "" },
    });
    assert.equal(store.listAll()[0].authorDisplayName, "GuestNick");
  }

  // Case D: lookup throws -> Discord name, no failure
  {
    const { mod, store } = createFeedbackModule({
      getDynastyStatusSnapshot: async () => {
        throw new Error("Dynasty API down");
      },
    });
    const { message, replies } = makeMessage({
      id: "m4",
      author: { id: "u4", username: "kevin_user", globalName: "KevinGlobal" },
      member: makeMember({ id: "u4", displayName: "KevinNick", roleIds: [] }),
    });
    const handled = await mod.handleFeedbackIntake(message, "bug: card glitch", {
      webhookDeps: { webhookUrl: "", webhookSecret: "" },
    });
    assert.equal(handled, true);
    assert.equal(store.listAll()[0].authorDisplayName, "KevinNick");
    assert.equal(replies.length, 1);
  }
});

// ---------------------------------------------------------------------------
// 15. HMAC signing & deterministic test vector
// ---------------------------------------------------------------------------

test("signFeedbackPayload matches the exact spec §7.3 test vector and changes on mutation", () => {
  const { mod } = createFeedbackModule();
  const vectorBody =
    '{"version":1,"id":"11111111-2222-4333-8444-555555555555","kind":"bug","content":"The ready button does nothing","author":{"discord_id":"223514170543308800","display_name":"Rob"},"is_commissioner":true,"triage_tier":"auto_implement_commissioner","guild_id":"1262440958897688688","channel":{"id":"700000000000000001","name":"lobby"},"message":{"id":"800000000000000001","jump_url":"https://discord.com/channels/1262440958897688688/700000000000000001/800000000000000001"},"attachment_urls":[],"submitted_at":"2026-12-23T14:00:00.000Z"}';

  const sig = mod.signFeedbackPayload(vectorBody, "test_feedback_secret", 1766498400);
  assert.equal(
    sig,
    "t=1766498400,v1=3f320353e16249d4175f8d2dc0d3bf6f61eb5b28d397b4ce081d88f88a17bfbe",
  );

  // Mutating 1 byte of body changes v1
  const mutatedBody = vectorBody.replace("nothing", "nothinG");
  assert.notEqual(mod.signFeedbackPayload(mutatedBody, "test_feedback_secret", 1766498400), sig);

  // Mutating timestamp t changes v1
  assert.notEqual(mod.signFeedbackPayload(vectorBody, "test_feedback_secret", 1766498401), sig);
});

// ---------------------------------------------------------------------------
// 16–23. Persistence, call order, webhook delivery & error handling
// ---------------------------------------------------------------------------

test("insert happens before webhook POST, signs exact rawBody bytes, and stamps webhook_delivered_at on 2xx", async () => {
  const order = [];
  const baseStoreModule = loadFeedbackStore();
  const innerStore = new baseStoreModule.InMemoryFeedbackIntakeStore();
  const wrappedStore = {
    async insertFeedback(row) {
      order.push("insert");
      return innerStore.insertFeedback(row);
    },
    async markWebhookResult(id, result) {
      order.push("mark");
      return innerStore.markWebhookResult(id, result);
    },
  };

  let capturedRequest = null;
  const fakeFetch = async (url, init) => {
    order.push("post");
    capturedRequest = { url, init };
    return { ok: true, status: 200, text: async () => "ok" };
  };

  const { mod } = createFeedbackModule({
    store: wrappedStore,
    getDynastyStatusSnapshot: async () => ({
      response: { league_id: 123, members: [] },
      links: [{ discordUserId: "223514170543308800", leagueId: 123, memberUserId: 1, teamKey: 1, displayName: "Rob" }],
    }),
  });

  const { message, replies } = makeMessage({
    attachments: [
      "https://cdn.discordapp.com/1.png",
      "https://cdn.discordapp.com/2.png",
      "https://cdn.discordapp.com/3.png",
      "https://cdn.discordapp.com/4.png",
      "https://cdn.discordapp.com/5.png",
      "https://cdn.discordapp.com/6.png", // should be capped at 5
    ],
  });

  const nowMs = 1766498400 * 1000;
  await mod.handleFeedbackIntake(message, "bug: The ready button does nothing", {
    webhookDeps: {
      webhookUrl: "https://example.invalid/webhook",
      webhookSecret: "test_feedback_secret",
      fetch: fakeFetch,
      now: () => nowMs,
    },
  });

  assert.deepEqual(order, ["insert", "post", "mark"]);
  assert.ok(capturedRequest);
  assert.equal(capturedRequest.init.method, "POST");
  assert.equal(capturedRequest.init.redirect, "error");
  assert.equal(capturedRequest.init.headers["Content-Type"], "application/json");

  // Verify X-Chaos-Signature matches exact posted rawBody byte-for-byte
  const expectedSig = mod.signFeedbackPayload(capturedRequest.init.body, "test_feedback_secret", 1766498400);
  assert.equal(capturedRequest.init.headers["X-Chaos-Signature"], expectedSig);

  const parsedPayload = JSON.parse(capturedRequest.init.body);
  assert.equal(parsedPayload.version, 1);
  assert.equal(parsedPayload.kind, "bug");
  assert.equal(parsedPayload.is_commissioner, true);
  assert.equal(parsedPayload.triage_tier, "auto_implement_commissioner");
  assert.equal(parsedPayload.author.display_name, "Rob");
  assert.equal(parsedPayload.attachment_urls.length, 5);

  const stored = innerStore.listAll()[0];
  assert.equal(stored.kind, "bug");
  assert.equal(stored.isCommissioner, true);
  assert.equal(stored.triageTier, "auto_implement_commissioner");
  assert.equal(stored.webhookDeliveredAt, new Date(nowMs).toISOString());
  assert.equal(stored.webhookError, null);

  assert.equal(replies.length, 1);
  assert.equal(replies[0].content, mod.TIER_REPLIES.auto_implement_commissioner);
  assertSilentMention(replies[0]);
});

test("webhook non-2xx, network throw, and missing config record webhook_error and still send tier reply", async () => {
  // Non-2xx (500)
  {
    const { mod, store } = createFeedbackModule();
    const { message, replies } = makeMessage({
      id: "m-500",
      member: makeMember({ id: "u-bug", displayName: "Al", roleIds: [] }),
      author: { id: "u-bug", username: "al" },
    });
    await mod.handleFeedbackIntake(message, "bug: broken stats", {
      webhookDeps: {
        webhookUrl: "https://example.invalid/webhook",
        webhookSecret: "sec",
        fetch: async () => ({ ok: false, status: 500, text: async () => "Internal Server Error" }),
      },
    });
    const row = store.listAll()[0];
    assert.equal(row.webhookDeliveredAt, null);
    assert.equal(row.webhookError, "http_500: Internal Server Error");
    assert.equal(replies[0].content, mod.TIER_REPLIES.auto_implement_bug);
    assertSilentMention(replies[0]);
  }

  // Timeout / network throw
  {
    const { mod, store } = createFeedbackModule();
    const { message, replies } = makeMessage({
      id: "m-net",
      member: makeMember({ id: "u-sug", displayName: "Tony", roleIds: [] }),
      author: { id: "u-sug", username: "tony" },
    });
    await mod.handleFeedbackIntake(message, "suggestion: add draft tracker", {
      webhookDeps: {
        webhookUrl: "https://example.invalid/webhook",
        webhookSecret: "sec",
        fetch: async () => {
          throw new Error("The operation was aborted due to timeout");
        },
      },
    });
    const row = store.listAll()[0];
    assert.equal(row.webhookDeliveredAt, null);
    assert.match(row.webhookError, /timeout/i);
    assert.equal(replies[0].content, mod.TIER_REPLIES.queue_for_rob_approval);
    assertSilentMention(replies[0]);
  }

  // Missing URL or secret -> no POST, webhook_error = 'webhook_not_configured'
  {
    let fetchCalled = false;
    const { mod, store } = createFeedbackModule();
    const { message, replies } = makeMessage({ id: "m-unconf" });
    await mod.handleFeedbackIntake(message, "suggestion: improve newsletter", {
      webhookDeps: {
        webhookUrl: "",
        webhookSecret: "",
        fetch: async () => {
          fetchCalled = true;
          return { ok: true, status: 200, text: async () => "" };
        },
      },
    });
    assert.equal(fetchCalled, false);
    const row = store.listAll()[0];
    assert.equal(row.webhookDeliveredAt, null);
    assert.equal(row.webhookError, "webhook_not_configured");
    assert.equal(replies[0].content, mod.TIER_REPLIES.auto_implement_commissioner);
    assertSilentMention(replies[0]);
  }
});

test("duplicate discord_message_id triggers no webhook and no reply (both in-memory and Supabase 23505)", async () => {
  // In-memory store duplicate
  {
    let postCount = 0;
    const { mod } = createFeedbackModule();
    const cooldown = mod.createFeedbackCooldown({ cooldownMs: 0 });
    const { message, replies } = makeMessage({ id: "dup-1" });
    const deps = {
      cooldown,
      webhookDeps: {
        webhookUrl: "https://example.invalid/webhook",
        webhookSecret: "sec",
        fetch: async () => {
          postCount += 1;
          return { ok: true, status: 200, text: async () => "" };
        },
      },
    };
    await mod.handleFeedbackIntake(message, "bug: duplicate test", deps);
    await mod.handleFeedbackIntake(message, "bug: duplicate test", deps);
    assert.equal(postCount, 1);
    assert.equal(replies.length, 1);
  }

  // Supabase store 23505 handling
  {
    const storeMod = loadFeedbackStore({
      supabase: {
        hasSupabaseServiceCredentials: () => true,
        getSupabaseServiceClient: () => ({
          from: () => ({
            insert: () => ({
              select: () => ({
                single: async () => ({ data: null, error: { code: "23505", message: "duplicate key" } }),
              }),
            }),
          }),
        }),
      },
    });
    const supaStore = new storeMod.SupabaseFeedbackIntakeStore();
    const res = await supaStore.insertFeedback({
      guildId: "g",
      channelId: "c",
      channelName: "lobby",
      discordMessageId: "dup-2",
      jumpUrl: "https://discord.com/channels/g/c/dup-2",
      authorDiscordId: "u",
      authorDisplayName: "Rob",
      kind: "bug",
      content: "test",
      attachmentUrls: [],
      isCommissioner: true,
      triageTier: "auto_implement_commissioner",
    });
    assert.deepEqual(res, { duplicate: true });
  }
});

test("insert error sends silent retry reply and skips webhook", async () => {
  let fetchCalled = false;
  const failingStore = {
    async insertFeedback() {
      throw new Error("DB connection failed");
    },
    async markWebhookResult() {},
  };
  const { mod } = createFeedbackModule({ store: failingStore });
  const { message, replies } = makeMessage({ id: "m-err" });

  const handled = await mod.handleFeedbackIntake(message, "bug: db failure test", {
    webhookDeps: {
      webhookUrl: "https://example.invalid/webhook",
      webhookSecret: "sec",
      fetch: async () => {
        fetchCalled = true;
        return { ok: true, status: 200, text: async () => "" };
      },
    },
  });

  assert.equal(handled, true);
  assert.equal(fetchCalled, false);
  assert.equal(replies.length, 1);
  assert.equal(replies[0].content, "I couldn't log that right now. Please try again in a minute.");
  assertSilentMention(replies[0]);
});

test("webhook payload carries is_commissioner and triage_tier for all 3 tiers", async () => {
  const seen = [];
  const { mod } = createFeedbackModule();
  const cases = [
    { id: "t1", userId: "223514170543308800", roles: ["1270857109885423758"], prompt: "suggestion: commish idea", expComm: true, expTier: "auto_implement_commissioner" },
    { id: "t2", userId: "user-2", roles: [], prompt: "bug: member bug report", expComm: false, expTier: "auto_implement_bug" },
    { id: "t3", userId: "user-3", roles: [], prompt: "suggestion: member suggestion", expComm: false, expTier: "queue_for_rob_approval" },
  ];

  for (const c of cases) {
    const { message } = makeMessage({
      id: c.id,
      author: { id: c.userId, username: c.userId },
      member: makeMember({ id: c.userId, displayName: c.userId, roleIds: c.roles }),
    });
    await mod.handleFeedbackIntake(message, c.prompt, {
      webhookDeps: {
        webhookUrl: "https://example.invalid/webhook",
        webhookSecret: "sec",
        fetch: async (_url, init) => {
          seen.push(JSON.parse(init.body));
          return { ok: true, status: 200, text: async () => "" };
        },
      },
    });
  }

  assert.equal(seen.length, 3);
  for (let i = 0; i < cases.length; i += 1) {
    assert.equal(seen[i].is_commissioner, cases[i].expComm);
    assert.equal(seen[i].triage_tier, cases[i].expTier);
  }
});

// ---------------------------------------------------------------------------
// 24–25. Cooldown
// ---------------------------------------------------------------------------

test("cooldown blocks repeat submit within 30s, allows after 30s, isolates users, and is not armed by empty body", async () => {
  let nowMs = 1_000_000;
  const { mod } = createFeedbackModule();
  const cooldown = mod.createFeedbackCooldown({ cooldownMs: 30_000, now: () => nowMs });
  const deps = {
    cooldown,
    webhookDeps: { webhookUrl: "", webhookSecret: "" },
  };

  // Empty-body reply does NOT arm cooldown
  const emptyMsg = makeMessage({ id: "c-empty", author: { id: "u1", username: "u1" } });
  await mod.handleFeedbackIntake(emptyMsg.message, "bug:   ", deps);
  assert.equal(
    emptyMsg.replies[0].content,
    "Drop a quick note after `bug:` or `suggestion:` and I'll send it to the bot team!",
  );
  assertSilentMention(emptyMsg.replies[0]);

  // First valid submit immediately after empty-body succeeds
  const first = makeMessage({ id: "c-1", author: { id: "u1", username: "u1" } });
  await mod.handleFeedbackIntake(first.message, "bug: first valid bug", deps);
  assert.equal(first.replies[0].content, mod.TIER_REPLIES.auto_implement_commissioner);

  // Second submit 10s later by same user -> blocked (~20s)
  nowMs += 10_000;
  const second = makeMessage({ id: "c-2", author: { id: "u1", username: "u1" } });
  await mod.handleFeedbackIntake(second.message, "bug: second bug too soon", deps);
  assert.equal(
    second.replies[0].content,
    "Give me a few seconds before logging another item — try again in ~20s.",
  );
  assertSilentMention(second.replies[0]);

  // Different user is not blocked
  const other = makeMessage({
    id: "c-other",
    author: { id: "u2", username: "u2" },
    member: makeMember({ id: "u2", displayName: "Other", roleIds: [] }),
  });
  await mod.handleFeedbackIntake(other.message, "bug: other user bug", deps);
  assert.equal(other.replies[0].content, mod.TIER_REPLIES.auto_implement_bug);

  // After 30s total elapsed, u1 is allowed again
  nowMs += 20_000;
  const third = makeMessage({ id: "c-3", author: { id: "u1", username: "u1" } });
  await mod.handleFeedbackIntake(third.message, "bug: third valid bug", deps);
  assert.equal(third.replies[0].content, mod.TIER_REPLIES.auto_implement_commissioner);
});

// ---------------------------------------------------------------------------
// 26–28. Integration through handleBotMention (gating, length cap, Grok isolation)
// ---------------------------------------------------------------------------

test("handleBotMention ignores DMs, bypasses Grok & 1800-char cap for intake, and leaves non-prefix mentions unchanged", async () => {
  const { mod: feedbackMod, store } = createFeedbackModule();
  let grokCalls = 0;

  const chatMod = loadTsModule("./chat.ts", {
    "@/bot/config": { getGuildId: () => "1262440958897688688" },
    "@/bot/dynastyStatus": { getDynastyStatusSnapshot: async () => undefined },
    "@/bot/elo": { formatEloContext: () => "", getEloRankings: async () => null },
    "@/bot/logger": { logError: () => {} },
    "@/bot/instantAdvance": { handleInstantAdvanceMessage: async () => false },
    "@/bot/feedbackIntake": {
      handleFeedbackIntake: (msg, prompt) =>
        feedbackMod.handleFeedbackIntake(msg, prompt, {
          webhookDeps: { webhookUrl: "", webhookSecret: "" },
        }),
    },
    "@/bot/commissionerOverrideChat": { handleCommissionerOverrideMessage: async () => false },
    "@/bot/blitzRoomChat": { handleBlitzRoomMessage: async () => false },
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
        grokCalls += 1;
        return "Grok reply";
      },
    },
    "@/lib/grok/roasts": {
      LEAGUE_OWNERS: [],
      mentionTermsFor: () => [],
      messageMentionsName: () => false,
    },
  });

  // 1. DM with bug: x -> ignored completely
  const dm = makeMessage({ id: "dm-1", inGuild: false, content: "<@999> bug: in a DM" });
  await chatMod.handleBotMention(dm.message);
  assert.equal(dm.replies.length, 0);
  assert.equal(store.listAll().length, 0);
  assert.equal(grokCalls, 0);

  // 2. 1,900-char bug: report is accepted (NOT hit by 1,800-char chat rejection) and Grok is never called
  const longBody = "x".repeat(1900);
  const longBug = makeMessage({
    id: "long-1",
    author: { id: "u-long", username: "u-long" },
    member: makeMember({ id: "u-long", displayName: "LongReporter", roleIds: [] }),
    content: `<@999> bug: ${longBody}`,
  });
  await chatMod.handleBotMention(longBug.message);
  assert.equal(longBug.replies.length, 1);
  assert.equal(longBug.replies[0].content, feedbackMod.TIER_REPLIES.auto_implement_bug);
  assertSilentMention(longBug.replies[0]);
  assert.equal(store.listAll().length, 1);
  assert.equal(store.listAll()[0].content.length, 1900);
  assert.equal(grokCalls, 0);

  // 3. Non-prefix mention -> existing behavior unchanged (reaches Grok)
  const normal = makeMessage({
    id: "chat-1",
    author: { id: "u-chat", username: "u-chat" },
    content: "<@999> who is favored this week?",
  });
  await chatMod.handleBotMention(normal.message);
  assert.equal(grokCalls, 1);
  assert.equal(normal.replies.length, 1);
  assert.equal(normal.replies[0].content, "Grok reply");
});
