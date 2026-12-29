import assert from "node:assert/strict";
import test from "node:test";
import { createTsLoader } from "../lib/season/testLoader.mjs";

delete process.env.XAI_API_KEY;
process.env.DISCORD_COMMISSIONER_ROLE_ID = "role-commish";
process.env.DISCORD_GUILD_ID = "guild-1";

async function setup(options = {}) {
  const errors = [];
  const posts = [];
  let store;
  let rendered = 0;
  const logger = {
    logBot: () => {},
    logWarn: () => {},
    logError: (...args) => errors.push(args),
  };
  const loader = createTsLoader({
    "@/bot/logger": logger,
    "@/lib/supabase/service": { hasSupabaseServiceCredentials: () => false, getSupabaseServiceClient: () => null },
    "@/lib/blitzRoom/tts": { getBlitzTtsProvider: () => ({ id: "xai", isConfigured: () => true }) },
  });
  const storeMod = loader.load("bot/store/blitzRoomStore.ts");
  store = new storeMod.InMemoryBlitzRoomStore();
  await store.enqueueEpisode({
    dynastyId: "default",
    episodeKey: "approval",
    seasonYear: 2026,
    stageIndex: 0,
    weekIndex: 5,
    episodeType: "regular",
    weekLabel: "Week 5",
    status: "needs_commissioner_review",
  });
  const [id] = store.episodes.keys();
  await store.updateEpisodeFields(id, {
    packetJson: { vinny: { upcomingPvp: [], cpuSpotlight: null } },
    scriptJson: { turns: [] },
    attempts: 3,
  });
  if (options.finishFails) store.finishEpisode = async () => false;

  const real = loader.load("bot/blitzRoom.ts");
  const buttonLoader = createTsLoader({
    "@/bot/store/blitzRoomStore": { getBlitzRoomStore: () => store },
    "@/bot/blitzRoom": {
      isBlitzRoomEnabled: () => true,
      runPilotDryRun: async () => {},
      renderAndDeliverApprovedEpisode: (client, episode, token, packet, script, deps) => {
        rendered += 1;
        return real.renderAndDeliverApprovedEpisode(client, episode, token, packet, script, {
          ...deps,
          memoryStore: {},
          tts: { id: "xai", isConfigured: () => true },
          synthesizeAudio: async () => {
            const during = await store.getEpisodeById(id);
            assert.equal(during.status, "generating");
            assert.equal(during.claimToken, token);
            assert.ok(Date.parse(during.leaseUntil) > Date.now());
            if (options.textFallback) throw new Error("TTS unavailable");
            return { mp3Buffer: Buffer.from("audio"), durationSec: 10, bytes: 5 };
          },
          postToLobby: async () => {
            posts.push(id);
            return { channelId: "lobby", messageId: "posted" };
          },
        });
      },
    },
  });
  const buttons = buttonLoader.load("bot/blitzRoomButtons.ts");
  const replies = [];
  const interaction = {
    customId: "blitz:review:approve-confirm:" + id,
    member: { roles: ["role-commish"] },
    user: { id: "rob" },
    client: {},
    reply: async (p) => replies.push(p.content),
    deferReply: async () => {},
    editReply: async (p) => replies.push(p.content),
  };
  return { store, storeMod, id, buttons, interaction, replies, errors, posts, rendered: () => rendered };
}

test("Approve Anyway saves a claim and lease before rendering and marks the episode delivered", async () => {
  const t = await setup();
  await t.buttons.handleBlitzRoomButton(t.interaction);
  const ep = await t.store.getEpisodeById(t.id);
  assert.equal(ep.status, "delivered");
  assert.ok(ep.deliveredAt);
  assert.equal(ep.claimToken, null);
  assert.equal(ep.leaseUntil, null);
  assert.equal(ep.qualityGateReport.approvedBy, "rob");
  assert.equal((await t.store.listDeliveredEpisodes()).length, 1);

  await t.buttons.handleBlitzRoomButton(t.interaction);
  assert.equal(t.rendered(), 1);
  assert.equal(t.posts.length, 1);
});

for (const textFallback of [false, true]) {
  test("Approve Anyway recovers delivery when finishEpisode returns false" + (textFallback ? " for text fallback" : ""), async () => {
    const t = await setup({ finishFails: true, textFallback });
    await t.buttons.handleBlitzRoomButton(t.interaction);
    const ep = await t.store.getEpisodeById(t.id);
    assert.equal(ep.status, "delivered");
    assert.ok(ep.deliveredAt);
    assert.equal(ep.claimToken, null);
    assert.equal(ep.leaseUntil, null);
    assert.equal(t.errors.length, textFallback ? 2 : 1);
  });
}

test("Supabase approval claim writes the token and lease atomically", async () => {
  const calls = [];
  let row = { id: "ep-1", status: "needs_commissioner_review" };
  const client = {
    from(table) {
      assert.equal(table, "dynasty_blitz_episodes");
      return {
        update(payload) {
          let id;
          let statuses;
          const q = {
            eq(col, value) { assert.equal(col, "id"); id = value; return q; },
            in(col, values) { assert.equal(col, "status"); statuses = values; return q; },
            async select() {
              calls.push(payload);
              if (row.id !== id || !statuses.includes(row.status)) return { data: [], error: null };
              row = { ...row, ...payload };
              return { data: [{ id }], error: null };
            },
          };
          return q;
        },
      };
    },
  };
  const loader = createTsLoader({
    "@/lib/supabase/service": { hasSupabaseServiceCredentials: () => true, getSupabaseServiceClient: () => client },
  });
  const store = loader.load("bot/store/blitzRoomStore.ts").getBlitzRoomStore();
  assert.equal(await store.claimApprovedEpisode("ep-1", "claim-1"), true);
  assert.equal(row.status, "generating");
  assert.equal(row.claim_token, "claim-1");
  assert.ok(Date.parse(row.lease_until) > Date.now());
  assert.equal(await store.claimApprovedEpisode("ep-1", "claim-2"), false);
  assert.equal(row.claim_token, "claim-1");
  assert.equal(calls.length, 2);
});
