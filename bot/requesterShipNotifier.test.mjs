import assert from "node:assert/strict";
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function compileTs(absUrl, requireImpl) {
  const source = readFileSync(absUrl, "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(`(function(exports, require) {${compiled}\n})`, {
    console,
    Date,
    Map,
    Set,
    WeakSet,
    Array,
    String,
    Object,
    Boolean,
    RegExp,
    Promise,
    Error,
  })(exports, requireImpl);
  return exports;
}

const noDashes = compileTs(new URL("../lib/text/noDashes.ts", import.meta.url), (n) => {
  throw new Error(n);
});

const storeMod = compileTs(new URL("./store/feedbackIntakeStore.ts", import.meta.url), (n) => {
  if (n === "node:crypto") return { default: crypto, ...crypto };
  if (n === "@/lib/supabase/service") {
    return {
      getSupabaseServiceClient: () => { throw new Error("unused"); },
      hasSupabaseServiceCredentials: () => true,
    };
  }
  throw new Error(n);
});

const notifierMod = compileTs(new URL("./requesterShipNotifier.ts", import.meta.url), (n) => {
  if (n === "@/bot/logger") return { logBot: () => {}, logWarn: () => {} };
  if (n === "@/bot/store/feedbackIntakeStore") return storeMod;
  if (n === "@/lib/supabase/service") return { hasSupabaseServiceCredentials: () => true };
  if (n === "@/lib/text/noDashes") return noDashes;
  throw new Error(n);
});

async function seedDoneRow(store, overrides = {}) {
  const { id } = await store.insertFeedback({
    guildId: "g1",
    channelId: "c-lobby",
    channelName: "lobby",
    discordMessageId: overrides.discordMessageId ?? "m-rob-1",
    jumpUrl: "https://discord.com/channels/g1/c-lobby/m-rob-1",
    authorDiscordId: "u-rob",
    authorDisplayName: "Rob",
    kind: overrides.kind ?? "suggestion",
    content: overrides.content ?? "My Depth Chart now has Revert to Previous Order",
    attachmentUrls: [],
    isCommissioner: true,
    triageTier: "auto_implement_commissioner",
    intakeSource: "commissioner_backlog",
    referencedContent: overrides.referencedContent ?? "Revert button for AI depth chart",
    requesterDiscordUserId: overrides.requesterDiscordUserId !== undefined ? overrides.requesterDiscordUserId : "u-kevin",
    requesterDisplayName: overrides.requesterDisplayName !== undefined ? overrides.requesterDisplayName : "Kevin",
    requesterChannelId: overrides.requesterChannelId ?? "c-lobby",
    requesterMessageId: overrides.requesterMessageId !== undefined ? overrides.requesterMessageId : "m-kevin-1",
  });
  store.setStatus(id, overrides.status ?? "done");
  return id;
}

test("25 & 26 & 30. Claim is idempotent, replies to requester_message_id pinging only requester, records message id, zero dashes", async () => {
  notifierMod.resetRequesterShipNotifierRetries();
  const store = new storeMod.InMemoryFeedbackIntakeStore();
  const id = await seedDoneRow(store, {
    referencedContent: "Depth chart revert \u2014 undo AI changes",
  });

  const sentCalls = [];
  const fakeClient = {
    channels: {
      fetch: async () => ({
        send: async (opts) => {
          sentCalls.push(opts);
          return { id: "m-ship-100" };
        },
      }),
    },
  };

  const first = await notifierMod.processRequesterShipNotifications(fakeClient, { store });
  assert.equal(first.notified, 1);
  assert.equal(sentCalls.length, 1);
  assert.equal(sentCalls[0].reply.messageReference, "m-kevin-1");
  assert.deepEqual([...sentCalls[0].allowedMentions.users], ["u-kevin"]);
  assert.equal(sentCalls[0].allowedMentions.repliedUser, true);
  assert.ok(sentCalls[0].content.includes("<@u-kevin>"));
  assert.equal(noDashes.hasDisallowedDash(sentCalls[0].content), false);

  const row = store.getById(id);
  assert.ok(row.requesterNotifiedAt);
  assert.equal(row.requesterNotificationMessageId, "m-ship-100");

  /* Second run sends nothing */
  const second = await notifierMod.processRequesterShipNotifications(fakeClient, { store });
  assert.equal(second.notified, 0);
  assert.equal(sentCalls.length, 1);
});

test("27. Original message deleted falls back to plain channel message with requester ping, recorded once", async () => {
  notifierMod.resetRequesterShipNotifierRetries();
  const store = new storeMod.InMemoryFeedbackIntakeStore();
  const id = await seedDoneRow(store);

  const calls = [];
  const fakeClient = {
    channels: {
      fetch: async () => ({
        send: async (opts) => {
          calls.push(opts);
          if (opts.reply) {
            const err = new Error("Unknown Message");
            err.code = 10008;
            throw err;
          }
          return { id: "m-fallback-200" };
        },
      }),
    },
  };

  const res = await notifierMod.processRequesterShipNotifications(fakeClient, { store });
  assert.equal(res.notified, 1);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].reply, undefined);
  assert.ok(calls[1].content.includes("<@u-kevin>"));
  assert.equal(store.getById(id).requesterNotificationMessageId, "m-fallback-200");
});

test("28. Send throws before posting releases claim so later run retries and sends once", async () => {
  notifierMod.resetRequesterShipNotifierRetries();
  const store = new storeMod.InMemoryFeedbackIntakeStore();
  const id = await seedDoneRow(store);

  let shouldFail = true;
  const sent = [];
  const fakeClient = {
    channels: {
      fetch: async () => {
        if (shouldFail) throw new Error("Temporary Discord 503");
        return {
          send: async (opts) => {
            sent.push(opts);
            return { id: "m-retry-300" };
          },
        };
      },
    },
  };

  const attempt1 = await notifierMod.processRequesterShipNotifications(fakeClient, { store });
  assert.equal(attempt1.failed, 1);
  assert.equal(store.getById(id).requesterNotifiedAt, null);
  assert.equal(store.getById(id).requesterNotificationMessageId, null);

  shouldFail = false;
  const attempt2 = await notifierMod.processRequesterShipNotifications(fakeClient, { store });
  assert.equal(attempt2.notified, 1);
  assert.equal(sent.length, 1);
  assert.equal(store.getById(id).requesterNotificationMessageId, "m-retry-300");
});

test("29. Rows not done, dismissed, or with null requester are never notified", async () => {
  notifierMod.resetRequesterShipNotifierRetries();
  const store = new storeMod.InMemoryFeedbackIntakeStore();
  await seedDoneRow(store, { discordMessageId: "m-1", status: "planned" });
  await seedDoneRow(store, { discordMessageId: "m-2", status: "dismissed" });
  await seedDoneRow(store, { discordMessageId: "m-3", status: "done", requesterDiscordUserId: null });

  const sent = [];
  const fakeClient = {
    channels: {
      fetch: async () => ({
        send: async (opts) => {
          sent.push(opts);
          return { id: "m-never" };
        },
      }),
    },
  };

  const res = await notifierMod.processRequesterShipNotifications(fakeClient, { store });
  assert.equal(res.notified, 0);
  assert.equal(sent.length, 0);
});
