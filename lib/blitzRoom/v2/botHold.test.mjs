import assert from "node:assert/strict";
import test from "node:test";
import { createTsLoader } from "../../season/testLoader.mjs";

async function setup(mode) {
  const errors = [];
  const notices = [];
  const finishes = [];
  const liveMock = mode === "import"
    ? new Proxy({}, {
        get(_target, key) {
          if (key === "runLiveV2Script") throw new Error("SECRET import failure");
          return undefined;
        },
      })
    : {
        async runLiveV2Script() {
          if (mode === "schedule") {
            return {
              passed: false,
              script: null,
              report: {
                passed: false,
                attempts: [],
                holdReason: "quality_gate",
                engine: "v2",
                v2RunLog: { held: true, holdReasonCodes: ["schedule_unavailable"] },
              },
            };
          }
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
  return { store, episode, bot, client, errors, notices, finishes };
}

for (const [mode, name] of [
  ["run", "v2 run exception holds the claimed episode and sends a spoiler free notice"],
  ["import", "v2 import exception holds the claimed episode and sends a spoiler free notice"],
  ["schedule", "v2 schedule hold sends the same spoiler free notice"],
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
      assert.equal(result.status, "needs_commissioner_review");
      assert.equal(h.finishes.length, 1);
      assert.equal(h.finishes[0].claimToken, "claim-v2");
      const ep = await h.store.getEpisodeById(h.episode.id);
      assert.equal(ep.status, "needs_commissioner_review");
      assert.equal(ep.claimToken, null);
      assert.equal(h.notices.length, 1);
      assert.match(h.notices[0], /Chaos Blitz Room Week 6 did not publish/);
      assert.match(h.notices[0], /Script not shown to avoid spoilers/);
      assert.doesNotMatch(h.notices[0], /SECRET/);
      if (mode === "schedule") {
        assert.deepEqual(ep.qualityGateReport.v2RunLog.holdReasonCodes, ["schedule_unavailable"]);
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
