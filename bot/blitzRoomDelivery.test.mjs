import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import * as discord from "discord.js";

function loadTs(relPath, deps = {}) {
  const source = readFileSync(new URL(relPath, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = { exports: {} };
  vm.runInNewContext("(function(exports, require, module) {" + compiled + "\n})", {
    console, Date, Math, JSON, Map, Set, Array, Object, Number, String, Boolean, RegExp, Error,
    Buffer, Promise, process, Intl, URL,
  })(mod.exports, (name) => {
    if (name in deps) return deps[name];
    throw new Error("Unexpected dependency: " + name);
  }, mod);
  return mod.exports;
}

const ACTIVE_MEMBER_ROLE_ID = "1585290205496348683";
const COVER_URL = "https://lgggkmoxyivodsbztcvm.supabase.co/storage/v1/object/public/chaos-blitz-room-episodes/assets/cbr-cover.png";

function setup({ leagueRoleId } = {}) {
  const sent = [];
  const warnings = [];
  /* Delivery only needs the title, show notes, and runtime label formatting */
  const showNotes = {
    buildEpisodeEmbedDescription: (script) => "On This Episode: " + script.showNotes.join(", "),
    formatRuntimeLabel: (sec) => Math.floor(sec / 60) + ":" + String(Math.round(sec % 60)).padStart(2, "0"),
  };
  const delivery = loadTs("./blitzRoomDelivery.ts", {
    "node:fs/promises": { access: async () => { throw new Error("ENOENT"); } },
    "node:path": { join: (...parts) => parts.join("/") },
    "discord.js": discord,
    "@/bot/channels": {
      fetchSendableTextChannel: async () => ({
        send: async (payload) => { sent.push(payload); return { id: "msg-1" }; },
      }),
    },
    "@/bot/config": {
      getAnnounceChannelId: () => "lobby",
      getLeagueConfig: () => ({ dynastyId: "default", leagueRoleId }),
    },
    "@/bot/logger": { logWarn: (...args) => warnings.push(args), logError: () => {}, logBot: () => {} },
    "@/lib/blitzRoom/showNotes": showNotes,
    "@/lib/blitzRoom/rss": { getBlitzCoverUrl: () => process.env.PODCAST_COVER_URL?.trim() || COVER_URL },
  });
  return { delivery, sent, warnings };
}

const baseOptions = {
  episodeId: "ep-2",
  script: { title: "Week 1 Preview", showNotes: ["Top story"], turns: [] },
  packet: { mode: "regular", seasonYear: 2026, weekIndex: 1, vinny: { upcomingPvp: [] } },
  mp3Buffer: Buffer.from("ID3audio"),
  durationSec: 164,
  appUrl: "https://example.test",
};

test("Blitz Room lobby post tags Active Member with allowedMentions limited to that role", async () => {
  const { delivery, sent } = setup({ leagueRoleId: ACTIVE_MEMBER_ROLE_ID });
  const result = await delivery.postBlitzEpisodeToLobby({}, baseOptions);
  assert.equal(result.channelId, "lobby");
  assert.equal(sent.length, 1);
  const payload = sent[0];
  assert.equal(payload.content, "<@&" + ACTIVE_MEMBER_ROLE_ID + "> 🎙️ **Week 1 Preview**  ·  ⏱️ 2:44");
  assert.deepEqual(JSON.parse(JSON.stringify(payload.allowedMentions)), { parse: [], roles: [ACTIVE_MEMBER_ROLE_ID] });
  assert.equal(payload.content.includes("@everyone"), false);
  assert.equal(payload.content.includes("@here"), false);
});

test("Blitz Room text fallback post also tags Active Member", async () => {
  const { delivery } = setup({ leagueRoleId: ACTIVE_MEMBER_ROLE_ID });
  const payload = await delivery.buildBlitzEpisodeMessagePayload({ ...baseOptions, mp3Buffer: null, durationSec: null, isTextFallback: true });
  assert.equal(payload.content, "<@&" + ACTIVE_MEMBER_ROLE_ID + "> 🎙️ **Week 1 Preview**  ·  Show Notes");
  assert.deepEqual(JSON.parse(JSON.stringify(payload.allowedMentions)), { parse: [], roles: [ACTIVE_MEMBER_ROLE_ID] });
});

test("Blitz Room lobby post falls back to no ping when no Active Member role is configured", async () => {
  const { delivery, sent, warnings } = setup({ leagueRoleId: undefined });
  await delivery.postBlitzEpisodeToLobby({}, baseOptions);
  assert.equal(sent[0].content, "🎙️ **Week 1 Preview**  ·  ⏱️ 2:44");
  assert.deepEqual(JSON.parse(JSON.stringify(sent[0].allowedMentions)), { parse: [] });
  assert.equal(warnings.length, 1);
});

test("Blitz Room post treats a blank role id override as no ping", async () => {
  const { delivery } = setup({ leagueRoleId: ACTIVE_MEMBER_ROLE_ID });
  const payload = await delivery.buildBlitzEpisodeMessagePayload({ ...baseOptions, activeMemberRoleId: "  " });
  assert.equal(payload.content.includes("<@&"), false);
  assert.deepEqual(JSON.parse(JSON.stringify(payload.allowedMentions)), { parse: [] });
});

test("Blitz Room lobby embed shows the hosted Chaos Blitz Room cover as its thumbnail when the local logo file is missing", async () => {
  const { delivery, sent } = setup({ leagueRoleId: ACTIVE_MEMBER_ROLE_ID });
  await delivery.postBlitzEpisodeToLobby({}, baseOptions);
  const embed = sent[0].embeds[0].toJSON();
  assert.equal(embed.thumbnail?.url, COVER_URL);
  assert.equal(sent[0].files.length, 1);
});
