import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function loadDashboard({ snapshot, apiError } = {}) {
  const source = readFileSync(new URL("./statusDashboard.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const exports = {};
  const calls = { edited: [], built: [], errors: [] };
  const existing = {
    components: [{
      components: [
        { customId: "dynasty-status:page:1" },
        { customId: "dynasty-status:page:3" },
        { customId: "dynasty-status:refresh:2" },
      ],
    }],
    edit: async (message) => calls.edited.push(message),
  };
  const stateStore = {
    getStatusMessageRef: async () => ({ channelId: "channel-1", messageId: "message-1" }),
    clearStatusMessageRef: async () => {},
    setStatusMessageRef: async () => {},
  };
  const channel = {
    messages: { fetch: async () => existing },
    send: async () => ({ id: "new-message" }),
  };

  vm.runInNewContext(`(function(exports, require) {${compiled}\n})`, { console })(exports, (name) => {
    if (name === "@/bot/channels") return { fetchSendableTextChannel: async () => channel };
    if (name === "@/bot/config") return { getStatusChannelId: () => "channel-1" };
    if (name === "@/bot/dynastyStatus") {
      return { getDynastyStatusSnapshot: async () => {
        if (apiError) throw apiError;
        return snapshot;
      } };
    }
    if (name === "@/bot/logger") return {
      logBot: () => {},
      logError: (...args) => calls.errors.push(args),
      logWarn: () => {},
    };
    if (name === "@/bot/store/botStateStore") return {
      getBotStateStore: () => stateStore,
    };
    if (name === "@/bot/ui/dynastyMembers") return {
      buildDynastyMembersMessage: (value, page) => {
        calls.built.push({ value, page });
        return { content: "", embeds: [`page-${page}`], components: [] };
      },
      getDynastyStatusPageFromCustomId: (customId) => {
        const match = customId.match(/^dynasty-status:(?:page|refresh):(\d+)$/);
        return match ? Number(match[1]) : undefined;
      },
    };
    throw new Error(`Unexpected dependency: ${name}`);
  });
  return { update: exports.updateStatusDashboard, calls };
}

test("scheduled dashboard refresh retains the page it was showing", async () => {
  const snapshot = { response: { data: [] }, links: [], pulledAt: "2026-03-20T12:00:00Z" };
  const { update, calls } = loadDashboard({ snapshot });
  await update({});

  assert.equal(calls.built[0].page, 2);
  assert.equal(calls.edited[0].content, "");
  assert.deepEqual(JSON.parse(JSON.stringify(calls.edited[0].embeds)), ["page-2"]);
});

test("dashboard replaces stale member data with an explicit unavailable state", async () => {
  const { update, calls } = loadDashboard({ apiError: new Error("offline") });
  await update({});

  const edited = JSON.parse(JSON.stringify(calls.edited[0]));
  assert.match(edited.content, /member status data is unavailable/i);
  assert.deepEqual(edited.embeds, []);
  assert.deepEqual(edited.components, []);
  assert.equal(calls.errors.length, 1);
});
