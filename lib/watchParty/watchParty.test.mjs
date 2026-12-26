import assert from "node:assert/strict";
import test from "node:test";
import { createTsLoader } from "../season/testLoader.mjs";

const loader = createTsLoader();
const channels = loader.load("lib/watchParty/channels.ts");
const rules = loader.load("lib/watchParty/rules.ts");

const {
  parseChannelInput,
  parseVodInput,
  buildLiveEmbedUrl,
  buildVodEmbedUrl,
  embedParents,
} = channels;
const {
  canVoteOrReact,
  canManageStreams,
  canSaveVod,
  isPollLocked,
  pollLockReason,
  postLiveAnnouncementOnce,
  pickGameForLiveCoach,
  isLiveNow,
  isWhoIsLivePrompt,
} = rules;

const coach = { signedIn: true, discordUserId: "111", isLeagueCoach: true, isCommissioner: false };
const otherCoach = { signedIn: true, discordUserId: "222", isLeagueCoach: true, isCommissioner: false };
const commissionerOnly = { signedIn: true, discordUserId: "333", isLeagueCoach: false, isCommissioner: true };
const outsider = { signedIn: true, discordUserId: "444", isLeagueCoach: false, isCommissioner: false };
const signedOut = { signedIn: false, discordUserId: null, isLeagueCoach: false, isCommissioner: false };

test("member only: signed out users cannot vote, react or manage streams", () => {
  assert.equal(canVoteOrReact(signedOut).ok, false);
  assert.equal(canVoteOrReact(signedOut).status, 401);
  assert.equal(canManageStreams(signedOut, "111").status, 401);
});

test("member only: signed in non members cannot vote or react", () => {
  const result = canVoteOrReact(outsider);
  assert.equal(result.ok, false);
  assert.equal(result.status, 403);
  assert.equal(canVoteOrReact(coach).ok, true);
  assert.equal(canVoteOrReact(commissionerOnly).ok, true);
});

test("member only: coaches manage only their own channels, commissioner manages anyone", () => {
  assert.equal(canManageStreams(coach, "111").ok, true);
  const denied = canManageStreams(coach, "222");
  assert.equal(denied.ok, false);
  assert.equal(denied.status, 403);
  assert.equal(canManageStreams(otherCoach, "111").ok, false);
  assert.equal(canManageStreams(commissionerOnly, "111").ok, true);
  assert.equal(canManageStreams(outsider, "444").ok, false);
});

test("member only: recordings only from coaches in the game or the commissioner", () => {
  assert.equal(canSaveVod(coach, ["111", "222"]).ok, true);
  assert.equal(canSaveVod(otherCoach, ["555", "666"]).ok, false);
  assert.equal(canSaveVod(commissionerOnly, ["555", "666"]).ok, true);
  assert.equal(canSaveVod(signedOut, ["111"]).status, 401);
});

test("embed: twitch live embed includes channel and parent domains", () => {
  const parents = embedParents("chaos-dynasty-pipeline-production.up.railway.app");
  const url = buildLiveEmbedUrl({ platform: "twitch", handle: "ChaosRob" }, parents);
  assert.ok(url.startsWith("https://player.twitch.tv/?channel=chaosrob"));
  assert.ok(url.includes("parent=chaos-dynasty-pipeline-production.up.railway.app"));
  assert.ok(url.includes("parent=localhost"));
});

test("embed: parent strips protocol, port and path, and falls back to defaults", () => {
  const parents = embedParents("https://Example.COM:3000/watch");
  assert.equal(parents[0], "example.com");
  const fallback = buildLiveEmbedUrl({ platform: "twitch", handle: "abc" }, []);
  assert.ok(fallback.includes("parent=chaos-dynasty-pipeline-production.up.railway.app"));
  const vod = buildVodEmbedUrl({ platform: "twitch", videoId: "123456789" }, embedParents("my.host"));
  assert.ok(vod.includes("video=123456789"));
  assert.ok(vod.includes("parent=my.host"));
});

test("embed: youtube needs a channel id, kick embeds by slug", () => {
  assert.equal(buildLiveEmbedUrl({ platform: "youtube", handle: "coachrob" }, []), null);
  assert.equal(
    buildLiveEmbedUrl({ platform: "youtube", handle: "coachrob", youtubeChannelId: "UCabcdefghijklmnopqrstuv" }, []),
    "https://www.youtube.com/embed/live_stream?channel=UCabcdefghijklmnopqrstuv&autoplay=0",
  );
  assert.equal(buildLiveEmbedUrl({ platform: "kick", handle: "CoachRob" }, []), "https://player.kick.com/coachrob?autoplay=false");
  assert.equal(buildVodEmbedUrl({ platform: "youtube", videoId: "dQw4w9WgXcQ" }, []), "https://www.youtube.com/embed/dQw4w9WgXcQ");
});

test("channels: parses links and bare handles", () => {
  assert.deepEqual(parseChannelInput("https://www.twitch.tv/ChaosRob"), {
    platform: "twitch",
    handle: "chaosrob",
    url: "https://www.twitch.tv/chaosrob",
  });
  assert.equal(parseChannelInput("ChaosRob", "twitch").handle, "chaosrob");
  assert.equal(parseChannelInput("https://youtube.com/@CoachRob").platform, "youtube");
  assert.equal(parseChannelInput("https://www.youtube.com/channel/UCabcdefghijklmnopqrstuv").youtubeChannelId, "UCabcdefghijklmnopqrstuv");
  assert.equal(parseChannelInput("https://kick.com/coachrob").platform, "kick");
  assert.ok("error" in parseChannelInput("https://example.com/coach"));
  assert.ok("error" in parseChannelInput("https://twitch.tv/videos/12345"));
  assert.ok("error" in parseChannelInput("coachrob"));
});

test("vods: parses recording links", () => {
  assert.equal(parseVodInput("https://www.twitch.tv/videos/2233445566").videoId, "2233445566");
  assert.equal(parseVodInput("https://youtu.be/dQw4w9WgXcQ").videoId, "dQw4w9WgXcQ");
  assert.equal(parseVodInput("https://www.youtube.com/watch?v=dQw4w9WgXcQ").videoId, "dQw4w9WgXcQ");
  assert.ok("error" in parseVodInput("https://www.twitch.tv/chaosrob"));
});

test("poll locking: locks on final score or after the week passes", () => {
  assert.equal(isPollLocked({ played: false, gameWeekIndex: 3, currentWeekIndex: 3 }), false);
  assert.equal(isPollLocked({ played: false, gameWeekIndex: 5, currentWeekIndex: 3 }), false);
  assert.equal(isPollLocked({ played: true, gameWeekIndex: 3, currentWeekIndex: 3 }), true);
  assert.equal(pollLockReason({ played: true, gameWeekIndex: 3, currentWeekIndex: 3 }), "final");
  assert.equal(pollLockReason({ played: false, gameWeekIndex: 2, currentWeekIndex: 3 }), "week_passed");
  assert.equal(isPollLocked({ played: false, gameWeekIndex: 2, currentWeekIndex: null }), false);
});

function memoryClaimStore() {
  const claims = new Map();
  return {
    claims,
    async claimLivePost(gameKey) {
      if (claims.has(gameKey)) return false;
      claims.set(gameKey, { posted: false });
      return true;
    },
    async completeLivePost(gameKey) {
      claims.set(gameKey, { posted: true });
    },
    async releaseLivePost(gameKey) {
      if (claims.get(gameKey) && !claims.get(gameKey).posted) claims.delete(gameKey);
    },
  };
}

test("go live dedupe: only one post per game", async () => {
  const store = memoryClaimStore();
  let sends = 0;
  const sender = {
    send: async () => {
      sends += 1;
      return { channelId: "c", messageId: "m" + sends };
    },
  };
  assert.equal(await postLiveAnnouncementOnce(store, sender, 42), "posted");
  assert.equal(await postLiveAnnouncementOnce(store, sender, 42), "duplicate");
  assert.equal(await postLiveAnnouncementOnce(store, sender, 42), "duplicate");
  assert.equal(await postLiveAnnouncementOnce(store, sender, 43), "posted");
  assert.equal(sends, 2);
});

test("go live dedupe: concurrent calls post once, failed sends can retry", async () => {
  const store = memoryClaimStore();
  let sends = 0;
  const slow = {
    send: async () => {
      sends += 1;
      await new Promise((r) => setTimeout(r, 5));
      return { channelId: "c", messageId: "m" };
    },
  };
  const results = await Promise.all([
    postLiveAnnouncementOnce(store, slow, 7),
    postLiveAnnouncementOnce(store, slow, 7),
  ]);
  assert.deepEqual(results.sort(), ["duplicate", "posted"]);
  assert.equal(sends, 1);

  const failing = { send: async () => null };
  assert.equal(await postLiveAnnouncementOnce(store, failing, 8), "failed");
  assert.equal(await postLiveAnnouncementOnce(store, slow, 8), "posted");
});

test("live game selection prefers the coach's nearest unplayed PvP game", () => {
  const games = [
    { gameKey: 1, weekIndex: 3, played: true, coachDiscordIds: ["111", "222"] },
    { gameKey: 2, weekIndex: 6, played: false, coachDiscordIds: ["111", "333"] },
    { gameKey: 3, weekIndex: 4, played: false, coachDiscordIds: ["222", "111"] },
  ];
  assert.equal(pickGameForLiveCoach("111", games, 3), 3);
  assert.equal(pickGameForLiveCoach("333", games, 3), 2);
  assert.equal(pickGameForLiveCoach("999", games, 3), null);
  assert.equal(pickGameForLiveCoach("111", games, 3, 2), 2);
  assert.equal(pickGameForLiveCoach("333", games, 3, 3), null);
});

test("live expiry: manual flags expire, detected flags go stale", () => {
  const now = Date.parse("2026-12-26T15:00:00Z");
  assert.equal(isLiveNow({ isLive: true, source: "manual", expiresAt: "2026-12-26T18:00:00Z", updatedAt: "2026-12-26T14:00:00Z" }, now), true);
  assert.equal(isLiveNow({ isLive: true, source: "manual", expiresAt: "2026-12-26T14:30:00Z", updatedAt: "2026-12-26T14:00:00Z" }, now), false);
  assert.equal(isLiveNow({ isLive: true, source: "twitch", expiresAt: null, updatedAt: "2026-12-26T14:55:00Z" }, now), true);
  assert.equal(isLiveNow({ isLive: true, source: "kick", expiresAt: null, updatedAt: "2026-12-26T14:00:00Z" }, now), false);
  assert.equal(isLiveNow({ isLive: false, source: "manual", expiresAt: null, updatedAt: "2026-12-26T14:59:00Z" }, now), false);
});

test("who's live prompt matching", () => {
  for (const p of ["who's live", "Who is live?", "whos live now", "who's streaming", "live now"]) {
    assert.equal(isWhoIsLivePrompt(p), true, p);
  }
  assert.equal(isWhoIsLivePrompt("who won last week"), false);
});

const detection = loader.load("lib/watchParty/detection.ts");

test("detection (#10): YouTube live polling is disabled by default even when YOUTUBE_API_KEY is set", async () => {
  assert.equal(detection.isYoutubeDetectionEnabled({}), false);
  assert.equal(detection.detectionAvailability({ YOUTUBE_API_KEY: "test-key" }).youtube, false);

  let fetchCalls = 0;
  const skipped = await detection.detectYoutubeLive("UCabcdefghijklmnopqrstuv", {
    env: { YOUTUBE_API_KEY: "test-key" },
    fetchImpl: async () => {
      fetchCalls += 1;
      return new Response("{}");
    },
  });
  assert.equal(skipped, null);
  assert.equal(fetchCalls, 0);

  assert.equal(
    detection.detectionAvailability({
      YOUTUBE_API_KEY: "test-key",
      WATCH_YOUTUBE_DETECTION: "on",
    }).youtube,
    true,
  );
  assert.equal(
    detection.detectionAvailability({
      YOUTUBE_API_KEY: "test-key",
      WATCH_YOUTUBE_DETECTION: "true",
    }).youtube,
    true,
  );
  assert.equal(
    detection.detectionAvailability({
      YOUTUBE_API_KEY: "test-key",
      WATCH_YOUTUBE_DETECTION: "off",
    }).youtube,
    false,
  );
});

test("go-live dedupe (#11): stale unposted claims expire after LIVE_POST_CLAIM_TTL_MS while posted claims never expire", async () => {
  const baseMs = Date.parse("2026-12-26T15:00:00Z");
  assert.equal(rules.LIVE_POST_CLAIM_TTL_MS, 10 * 60 * 1000);
  assert.equal(rules.isLivePostClaimStale("2026-12-26T14:55:00Z", null, baseMs), false);
  assert.equal(rules.isLivePostClaimStale("2026-12-26T14:50:00Z", null, baseMs), true);
  assert.equal(rules.isLivePostClaimStale("2026-12-26T14:00:00Z", "2026-12-26T14:00:05Z", baseMs), false);

  let nowMs = baseMs;
  const claims = new Map();
  const store = {
    async claimLivePost(gameKey) {
      const existing = claims.get(gameKey);
      if (existing && !rules.isLivePostClaimStale(existing.claimedAt, existing.postedAt, nowMs)) {
        return false;
      }
      claims.set(gameKey, { claimedAt: new Date(nowMs).toISOString(), postedAt: null });
      return true;
    },
    async completeLivePost(gameKey) {
      const existing = claims.get(gameKey);
      if (existing) existing.postedAt = new Date(nowMs).toISOString();
    },
    async releaseLivePost(gameKey) {
      const existing = claims.get(gameKey);
      if (existing && !existing.postedAt) claims.delete(gameKey);
    },
  };

  /* Simulate a crashed worker that claimed game 777 without posting or releasing */
  claims.set(777, { claimedAt: new Date(baseMs).toISOString(), postedAt: null });
  let sends = 0;
  const sender = {
    async send() {
      sends += 1;
      return { channelId: "c1", messageId: "m" + sends };
    },
  };

  /* Fresh claim blocks duplicate send */
  nowMs = baseMs + 5 * 60 * 1000;
  assert.equal(await postLiveAnnouncementOnce(store, sender, 777), "duplicate");
  assert.equal(sends, 0);

  /* Once past LIVE_POST_CLAIM_TTL_MS, stale unposted claim expires and alert posts */
  nowMs = baseMs + rules.LIVE_POST_CLAIM_TTL_MS + 1000;
  assert.equal(await postLiveAnnouncementOnce(store, sender, 777), "posted");
  assert.equal(sends, 1);

  /* After posting, even hours later it never re-posts */
  nowMs = baseMs + 6 * 60 * 60 * 1000;
  assert.equal(await postLiveAnnouncementOnce(store, sender, 777), "duplicate");
  assert.equal(sends, 1);
});

test("week label (#12): resolveWatchPartyWeek uses formatGranularWeekLabel without off-by-one fallback", () => {
  assert.deepEqual(rules.resolveWatchPartyWeek(undefined, 1, 2026), {
    weekIndex: 1,
    weekLabel: "Week 0",
  });
  assert.deepEqual(rules.resolveWatchPartyWeek("", 2, 2026), {
    weekIndex: 2,
    weekLabel: "Week 1",
  });
  assert.deepEqual(rules.resolveWatchPartyWeek(undefined, 0, 2026), {
    weekIndex: 0,
    weekLabel: "Preseason Setup",
  });
  assert.deepEqual(rules.resolveWatchPartyWeek("Week 0", 1, 2026), {
    weekIndex: 1,
    weekLabel: "Week 0",
  });
  assert.deepEqual(rules.resolveWatchPartyWeek("Conference Championships", 17, 2026), {
    weekIndex: 17,
    weekLabel: "Conference Championships",
  });
});
