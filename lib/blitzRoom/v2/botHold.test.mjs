import assert from "node:assert/strict";
import test from "node:test";
import { join } from "node:path";
import { createTsLoader } from "../../season/testLoader.mjs";
import { createTsLoader as createV2Loader } from "./testLoader.mjs";
import { makeMockSources } from "./testMockSources.mjs";

async function setup(mode) {
  const errors = [];
  const notices = [];
  const finishes = [];
  const requests = [];
  const v2 = createV2Loader();
  const actualLive = v2.load(join(v2.REPO_ROOT, "lib/blitzRoom/v2/live.ts"));
  const liveMock = ["unparsed", "success"].includes(mode)
    ? {
        runLiveV2Script(packet, episode) {
          return actualLive.runLiveV2Script(packet, episode, {
            sources: makeMockSources(),
            modelClient: {
              async complete(req) {
                requests.push(req);
                return {
                  content: mode === "unparsed"
                    ? "SECRET unparseable result"
                    : "TITLE: Test Show\n## INTRO\nMOE: Welcome back.\n## CLOSE\nICE: Good night.",
                  call: {
                    purpose: req.purpose, requestedModel: req.model, resolvedModel: req.model,
                    promptTokens: 1, completionTokens: 1, costUsd: 0.01, ok: true,
                  },
                };
              },
            },
            log() {},
            warn() {},
          });
        },
      }
    : mode === "import"
    ? new Proxy({}, {
        get(_target, key) {
          if (key === "runLiveV2Script") throw new Error("SECRET import failure");
          return undefined;
        },
      })
    : {
        async runLiveV2Script() {
          throw Object.assign(new Error("SECRET episode result"), {
            v2RunLog: { sourceErrors: [{ source: "listStandings", error: "standings down" }] },
          });
        },
      };

  const loader = createTsLoader({
    "@/bot/logger": { logBot() {}, logWarn() {}, logError(...args) { errors.push(args); } },
    "@/lib/supabase/service": { hasSupabaseServiceCredentials: () => false, getSupabaseServiceClient: () => null },
    "@/lib/blitzRoom/tts": { getBlitzTtsProvider: () => ({ id: "xai", isConfigured: () => true }) },
    "@/bot/blitzRoomDailyDrive": { applyDailyDriveOutlineForEpisode: async (_ep, packet) => packet },
    "@/lib/blitzRoom/v2/live": liveMock,
  });
  const storeMod = loader.load("bot/store/blitzRoomStore.ts");
  const store = new storeMod.InMemoryBlitzRoomStore();
  await store.enqueueEpisode({
    dynastyId: "default",
    episodeKey: "2026:0:7:regular",
    seasonYear: 2026,
    stageIndex: 0,
    weekIndex: 7,
    episodeType: "regular",
    weekLabel: "Week 6",
  });
  const episode = await store.claimNextEpisode("default", "claim-v2");
  assert.ok(episode);
  const finish = store.finishEpisode.bind(store);
  store.finishEpisode = async (input) => {
    finishes.push(input);
    return finish(input);
  };

  const client = {
    guilds: {
      async fetch() {
        return {
          members: { async fetch() {} },
          roles: {
            async fetch() {
              return {
                members: {
                  filter() {
                    const member = {
                      id: "commish",
                      user: { bot: false },
                      async send(payload) { notices.push(payload.content); },
                    };
                    return new Map([["commish", member]]);
                  },
                },
              };
            },
          },
        };
      },
    },
  };
  const bot = loader.load("bot/blitzRoom.ts");
  return { store, episode, bot, client, errors, notices, finishes, requests };
}

for (const [mode, name] of [
  ["run", "v2 run exception fails the claimed episode once and sends a spoiler free notice"],
  ["import", "v2 import exception fails the claimed episode once and sends a spoiler free notice"],
  ["unparsed", "v2 unparseable script fails once with a spoiler free notice and no retry"],
]) {
  test(name, async (t) => {
    const keys = ["BLITZ_SCRIPT_ENGINE", "DISCORD_COMMISSIONER_ROLE_ID", "DISCORD_GUILD_ID", "XAI_API_KEY"];
    const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
    process.env.BLITZ_SCRIPT_ENGINE = "v2";
    process.env.DISCORD_COMMISSIONER_ROLE_ID = "role-commish";
    process.env.DISCORD_GUILD_ID = "guild-1";
    delete process.env.XAI_API_KEY;
    t.mock.method(globalThis, "fetch", async () => { throw new Error("Network disabled in test"); });
    try {
      const h = await setup(mode);
      const result = await h.bot.processSingleClaimedEpisode(h.client, h.episode, "claim-v2", {
        store: h.store,
        memoryStore: {},
        tts: { id: "xai", isConfigured: () => true },
        buildPacket: async () => ({ readiness: { status: "ready", missing: [] }, vinny: null }),
        synthesizeAudio: async () => { throw new Error("Held episode must not render audio"); },
        postToLobby: async () => { throw new Error("Held episode must not post"); },
      });
      assert.equal(result.status, "failed");
      assert.equal(h.finishes.length, 1);
      assert.equal(h.finishes[0].claimToken, "claim-v2");
      const ep = await h.store.getEpisodeById(h.episode.id);
      assert.equal(ep.status, "failed");
      assert.equal(h.finishes[0].attempts, 3);
      assert.equal(ep.attempts, 3);
      assert.equal(await h.store.claimNextEpisode("default", "second-claim"), null);
      assert.equal(ep.claimToken, null);
      assert.equal(h.notices.length, 1);
      assert.match(h.notices[0], /Chaos Blitz Room Week 6 did not publish/);
      assert.match(h.notices[0], /Script not shown to avoid spoilers/);
      assert.doesNotMatch(h.notices[0], /SECRET/);
      if (mode === "unparsed") {
        assert.equal(h.requests.length, 1);
        assert.equal(ep.qualityGateReport.engine, "v2");
      } else {
        assert.equal(ep.qualityGateReport.engine, "v2");
        assert.deepEqual(ep.qualityGateReport.v2RunLog.holdReasonCodes, ["v2_exception"]);
        assert.match(ep.qualityGateReport.v2RunLog.error, /SECRET/);
        assert.equal(h.errors.length, 1);
        if (mode === "run") {
          assert.equal(ep.qualityGateReport.v2RunLog.sourceErrors[0].source, "listStandings");
        }
      }
    } finally {
      for (const k of keys) {
        if (saved[k] === undefined) delete process.env[k];
        else process.env[k] = saved[k];
      }
    }
  });
}

test("v2 parsed script reaches render with disclosure despite readiness and approval holds", async (t) => {
  const keys = ["BLITZ_SCRIPT_ENGINE", "BLITZ_SCRIPT_APPROVAL_REQUIRED", "XAI_API_KEY"];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  process.env.BLITZ_SCRIPT_ENGINE = "v2";
  process.env.BLITZ_SCRIPT_APPROVAL_REQUIRED = "true";
  delete process.env.XAI_API_KEY;
  t.mock.method(globalThis, "fetch", async () => { throw new Error("Network disabled in test"); });
  try {
    const h = await setup("success");
    const rendered = [];
    const result = await h.bot.processSingleClaimedEpisode(h.client, h.episode, "claim-v2", {
      store: h.store,
      memoryStore: {},
      tts: { id: "xai", isConfigured: () => true },
      buildPacket: async () => ({
        readiness: { status: "hold", missing: [{ input: "schedule" }] },
        vinny: { upcomingPvp: [], cpuSpotlight: null },
      }),
      synthesizeAudio: async (script) => {
        rendered.push(script);
        return { mp3Buffer: Buffer.from("audio"), durationSec: 120 };
      },
      postToLobby: async () => ({ channelId: "lobby", messageId: "message" }),
      notifyHold: async () => { throw new Error("Must not hold v2 episode"); },
    });
    assert.equal(result.status, "delivered");
    assert.deepEqual(h.requests.map((r) => r.purpose), ["write", "fact_check"]);
    assert.equal(rendered.length, 1);
    const last = rendered[0].turns.at(-1);
    assert.equal(last.segment, "disclosure");
    assert.equal(last.text, "The Chaos Blitz Room is written and voiced by AI, featuring fictional hosts.");
  } finally {
    for (const k of keys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
});
