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

function setup({ leagueRoleId } = {}) {
  const sent = [];
  const warnings = [];
  const showNotes = {
    formatRuntimeLabel: (sec) => Math.floor(sec / 60) + ":" + String(Math.round(sec % 60)).padStart(2, "0"),
  };
  const delivery = loadTs("./blitzRoomDelivery.ts", {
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
    "@/lib/website/siteLinks": {
      siteUrl: (p = "/") => "https://chaos-dynasty-pipeline-production.up.railway.app" + (p === "/" ? "" : p),
    },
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

test("Blitz Room lobby post sends short natural teaser with /blitz-room link and zero MP3 attachments", async () => {
  const { delivery, sent } = setup({ leagueRoleId: ACTIVE_MEMBER_ROLE_ID });
  const result = await delivery.postBlitzEpisodeToLobby({}, baseOptions);
  assert.equal(result.channelId, "lobby");
  assert.equal(sent.length, 1);
  const payload = sent[0];
  assert.match(payload.content, /Hey, we've got a new episode of The Chaos Blitz Room/);
  assert.match(payload.content, /Week 1 Preview/);
  assert.match(payload.content, /\(2:44\)/);
  assert.match(payload.content, /https:\/\/example\.test\/blitz-room/);
  assert.equal(payload.content.startsWith("<@&" + ACTIVE_MEMBER_ROLE_ID + "> "), true);
  assert.deepEqual(JSON.parse(JSON.stringify(payload.allowedMentions)), { parse: [], roles: [ACTIVE_MEMBER_ROLE_ID] });
  assert.equal(payload.content.includes("@everyone"), false);
  assert.equal(payload.content.includes("@here"), false);
  assert.equal(payload.files.length, 0);
  assert.equal(payload.embeds.length, 0);
});

test("Blitz Room text fallback post also tags Active Member, includes /blitz-room link, and attaches no files", async () => {
  const { delivery } = setup({ leagueRoleId: ACTIVE_MEMBER_ROLE_ID });
  const payload = await delivery.buildBlitzEpisodeMessagePayload({ ...baseOptions, mp3Buffer: null, durationSec: null, isTextFallback: true });
  assert.match(payload.content, /Show Notes/);
  assert.match(payload.content, /https:\/\/example\.test\/blitz-room/);
  assert.deepEqual(JSON.parse(JSON.stringify(payload.allowedMentions)), { parse: [], roles: [ACTIVE_MEMBER_ROLE_ID] });
  assert.equal(payload.files.length, 0);
});

test("Blitz Room lobby post falls back to no ping when no Active Member role is configured", async () => {
  const { delivery, sent, warnings } = setup({ leagueRoleId: undefined });
  await delivery.postBlitzEpisodeToLobby({}, baseOptions);
  assert.equal(sent[0].content.startsWith("🎙️ Hey, we've got a new episode"), true);
  assert.deepEqual(JSON.parse(JSON.stringify(sent[0].allowedMentions)), { parse: [] });
  assert.equal(warnings.length, 1);
  assert.equal(sent[0].files.length, 0);
});

test("Blitz Room post treats a blank role id override as no ping and falls back to default siteUrl when appUrl is omitted", async () => {
  const { delivery } = setup({ leagueRoleId: ACTIVE_MEMBER_ROLE_ID });
  const payload = await delivery.buildBlitzEpisodeMessagePayload({
    ...baseOptions,
    appUrl: undefined,
    activeMemberRoleId: "  ",
  });
  assert.equal(payload.content.includes("<@&"), false);
  assert.match(payload.content, /chaos-dynasty-pipeline-production\.up\.railway\.app\/blitz-room/);
  assert.deepEqual(JSON.parse(JSON.stringify(payload.allowedMentions)), { parse: [] });
  assert.equal(payload.files.length, 0);
});
