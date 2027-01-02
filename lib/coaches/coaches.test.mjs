import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function loadTs(relPath, mocks = {}) {
  const source = readFileSync(new URL(relPath, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(`(function(exports, require) {${compiled}\n})`, {
    console,
    Buffer,
    Uint8Array,
    URL,
    Date,
    Math,
    Number,
    String,
    Array,
    Map,
    Set,
    Object,
    Error,
    process: { env: {} },
  })(exports, (name) => {
    if (name in mocks) return mocks[name];
    throw new Error(`Unexpected import: ${name}`);
  });
  return exports;
}

const seedMod = loadTs("./seed.ts", {
  "@/bot/dynastyMembers": {
    isDynastySyncAccount: (m) => String(m?.user_name ?? "").trim().toLowerCase() === "pc-sync-01",
  },
  "@/bot/ui/teamLogos": {
    teamLogoSlug: (s) => String(s).toLowerCase().replace(/\s+/g, "-"),
  },
});

const validationMod = loadTs("./avatarValidation.ts");

const profileMod = loadTs("./profileData.ts", {
  "@/bot/dynastyStatus": { getDynastyApiClient: () => { throw new Error("unused"); } },
  "@/bot/store/dynastyMemberLinks": { getDynastyMemberLinkStore: () => ({ listForLeague: async () => [] }) },
  "@/bot/ui/teamLogos": { teamLogoSlug: (s) => String(s).toLowerCase().replace(/\s+/g, "-") },
  "@/lib/auth/webSession": { getWebSession: async () => ({ signedIn: false, discordUserId: null, isCommissioner: false }) },
  "@/lib/hof/store": { getHallOfFameStore: () => ({ listInductees: async () => [] }) },
  "@/lib/records/types": {
    filterActiveRecords: (rows) => rows.filter((r) => r.recordKey === "streak_pvp_wins"),
    RECORD_CATALOG: {
      streak_pvp_wins: { category: "streaks", displayLabel: "Longest PvP Win Streak" },
    },
    RECORD_CATEGORY_LABELS: {
      streaks: "Streaks",
      elo: "Peak Elo",
    },
  },
  "@/lib/supabase/service": {
    getSupabaseServiceClient: () => { throw new Error("unused"); },
    hasSupabaseServiceCredentials: () => false,
  },
  "@/lib/website/dashboardData": { loadRecordsData: async () => ({ records: [] }) },
  "@/lib/website/historyData": { loadHistoryData: async () => ({}) },
  "./avatarValidation": validationMod,
  "./seed": seedMod,
  "./store": { getCoachStore: () => ({}) },
});

test("canonical coach seed includes all 7 coaches and excludes pc-sync-01", () => {
  assert.equal(seedMod.SEED_COACHES.length, 7);
  const slugs = seedMod.SEED_COACHES.map((c) => c.slug).sort();
  assert.deepEqual(Array.from(slugs), ["al", "derek", "grice", "jpatt", "kevin", "rob", "tony"]);
  assert.equal(seedMod.isExcludedCoachCandidate("pc-sync-01"), true);
  assert.equal(seedMod.isExcludedCoachCandidate("Rob"), false);

  const fallback = seedMod.buildFallbackCoaches();
  assert.equal(fallback.length, 7);
  const rob = fallback.find((c) => c.slug === "rob");
  assert.equal(rob.discordUserId, "223514170543308800");
  assert.equal(rob.activeTenure.schoolName, "Alabama");
  assert.equal(rob.activeTenure.gameVersion, "CFB 27");
  assert.equal(rob.activeTenure.leagueId, 5659488);
});

test("resolveActiveTenure picks active tenure or latest season when none active", () => {
  const active = seedMod.resolveActiveTenure([
    { id: "1", isActive: false, startSeasonYear: 2026, schoolName: "Alabama" },
    { id: "2", isActive: true, startSeasonYear: 2027, schoolName: "Texas" },
  ]);
  assert.equal(active.id, "2");

  const latest = seedMod.resolveActiveTenure([
    { id: "1", isActive: false, startSeasonYear: 2026, schoolName: "Alabama" },
    { id: "3", isActive: false, startSeasonYear: 2028, schoolName: "Georgia" },
  ]);
  assert.equal(latest.id, "3");
});

test("aggregateCoachProfile combines real records, Elo, H2H, Record Book, recruiting, and HoF awards", () => {
  const coaches = seedMod.buildFallbackCoaches();
  const rob = coaches.find((c) => c.slug === "rob");
  const tony = coaches.find((c) => c.slug === "tony");

  const result = profileMod.aggregateCoachProfile({
    coach: rob,
    allCoaches: coaches,
    historyAll: {
      nav: { weekLabel: "Wk 4", syncKind: "Weekly", leagueName: "ChaosTwo", seasonYear: 2026 },
      records: [
        {
          memberUserId: rob.activeTenure.memberUserId,
          coachName: "Rob",
          teamName: "Alabama",
          wins: 10,
          losses: 2,
          ties: 0,
          currentElo: 1588.4,
          peakElo: 1612.1,
        },
        {
          memberUserId: tony.activeTenure.memberUserId,
          coachName: "Tony",
          teamName: "Clemson",
          wins: 8,
          losses: 4,
          ties: 0,
          currentElo: 1540.0,
          peakElo: 1550.0,
        },
      ],
      eloSeries: {
        coaches: [{ memberUserId: rob.activeTenure.memberUserId, coachName: "Rob" }],
        points: [
          { season: 2026, week: 0, label: "Start", values: { [String(rob.activeTenure.memberUserId)]: 1500 } },
          { season: 2026, week: 1, label: "Wk 1", values: { [String(rob.activeTenure.memberUserId)]: 1588.4 } },
        ],
      },
      matrix: {
        cells: {
          [String(rob.activeTenure.memberUserId)]: {
            [String(tony.activeTenure.memberUserId)]: {
              wins: 2,
              losses: 1,
              ties: 0,
              record: "2-1",
              diagonal: false,
              leader: "row",
            },
          },
        },
      },
      champions: [
        {
          seasonYear: 2026,
          nationalChampion: { crowned: true, coachName: "Rob", teamName: "Alabama", result: "31-24" },
        },
      ],
    },
    historyCurrentSeason: {
      records: [
        {
          memberUserId: rob.activeTenure.memberUserId,
          coachName: "Rob",
          teamName: "Alabama",
          wins: 4,
          losses: 0,
          ties: 0,
          currentElo: 1588.4,
          peakElo: 1612.1,
        },
      ],
    },
    recordBookRows: [
      {
        recordKey: "streak_pvp_wins",
        category: "streaks",
        displayValue: "5",
        season: 2026,
        weekLabel: "Wk 4",
        holderTeamKey: rob.activeTenure.teamKey,
        holderTeamName: "Alabama",
      },
    ],
    recruitingClasses: [
      {
        team_key: rob.activeTenure.teamKey,
        name: "Alabama",
        class_year: 2026,
        rank: 3,
        commits: { total: 18, five_star: 4, four_star: 10, three_star: 4, two_star: 0, one_star: 0 },
        points: 289.4,
      },
    ],
    hofInductees: [
      {
        id: "h1",
        coachId: rob.id,
        status: "approved",
        gameVersion: "CFB 27",
        seasonYear: 2026,
        headline: "2026 National Champion",
      },
      {
        id: "h2",
        coachId: rob.id,
        status: "pending",
        gameVersion: "CFB 27",
        seasonYear: 2026,
        headline: "Should Not Show While Pending",
      },
    ],
    mentions: [],
  });

  assert.equal(result.careerRecord.wins, 10);
  assert.equal(result.seasonRecord.wins, 4);
  assert.equal(result.elo.current, 1588);
  assert.equal(result.elo.peak, 1612);
  assert.equal(result.elo.rank, 1);
  assert.equal(result.elo.points.length, 2);
  assert.equal(result.headToHead.length, 6);
  const vsTony = result.headToHead.find((r) => r.opponentSlug === "tony");
  assert.equal(vsTony.wins, 2);
  assert.equal(vsTony.losses, 1);
  assert.equal(result.recordBookEntries.length, 1);
  assert.equal(result.recordBookEntries[0].label, "Longest PvP Win Streak");
  assert.equal(result.recruitingClasses.length, 1);
  assert.equal(result.recruitingClasses[0].rank, 3);
  /* Only National Champion + approved HoF (pending HoF must be excluded) */
  assert.equal(result.titlesAndAwards.length, 2);
});

test("validateAvatarUpload enforces size bounds, MIME types, and magic bytes", () => {
  const makeJpeg = (size) => {
    const b = new Uint8Array(size);
    b[0] = 0xff; b[1] = 0xd8; b[2] = 0xff;
    return b;
  };
  const makePng = (size) => {
    const b = new Uint8Array(size);
    b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    return b;
  };
  const makeWebp = (size) => {
    const b = new Uint8Array(size);
    b.set([0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]);
    return b;
  };

  assert.equal(validationMod.validateAvatarUpload({ bytes: makeJpeg(4096), declaredMime: "image/jpeg" }).ok, true);
  assert.equal(validationMod.validateAvatarUpload({ bytes: makePng(4096), declaredMime: "image/png" }).ok, true);
  assert.equal(validationMod.validateAvatarUpload({ bytes: makeWebp(4096), declaredMime: "image/webp" }).ok, true);

  /* Too small */
  assert.equal(validationMod.validateAvatarUpload({ bytes: makeJpeg(100), declaredMime: "image/jpeg" }).ok, false);
  /* Too large (> 5MB) */
  assert.equal(
    validationMod.validateAvatarUpload({ bytes: makeJpeg(validationMod.AVATAR_MAX_BYTES + 1), declaredMime: "image/jpeg" }).ok,
    false,
  );
  /* Disallowed MIME */
  assert.equal(validationMod.validateAvatarUpload({ bytes: makeJpeg(4096), declaredMime: "image/svg+xml" }).ok, false);
  /* Spoofed MIME with garbage bytes */
  const fake = new Uint8Array(4096);
  fake.fill(0x41);
  assert.equal(validationMod.validateAvatarUpload({ bytes: fake, declaredMime: "image/jpeg" }).ok, false);
});

test("checkAvatarRateLimit enforces 3/day and 10/30d limits while ignoring failed runs", () => {
  const now = Date.parse("2026-12-26T18:00:00Z");
  const hrsAgo = (h) => new Date(now - h * 3600 * 1000).toISOString();
  const daysAgo = (d) => new Date(now - d * 24 * 3600 * 1000).toISOString();

  /* 2 generated + 2 failed in last 24h -> allowed */
  const okRes = validationMod.checkAvatarRateLimit({
    nowMs: now,
    runs: [
      { createdAt: hrsAgo(1), status: "generated" },
      { createdAt: hrsAgo(2), status: "selected" },
      { createdAt: hrsAgo(3), status: "failed" },
      { createdAt: hrsAgo(4), status: "failed" },
    ],
  });
  assert.equal(okRes.allowed, true);
  assert.equal(okRes.dailyUsed, 2);

  /* 3 in 24h -> blocked */
  const dayBlocked = validationMod.checkAvatarRateLimit({
    nowMs: now,
    runs: [
      { createdAt: hrsAgo(1), status: "generated" },
      { createdAt: hrsAgo(2), status: "selected" },
      { createdAt: hrsAgo(3), status: "discarded" },
    ],
  });
  assert.equal(dayBlocked.allowed, false);
  assert.ok(dayBlocked.retryAfterSeconds > 0);

  /* 10 over last 20 days (none in last 24h) -> monthly blocked */
  const monthRuns = Array.from({ length: 10 }, (_, i) => ({
    createdAt: daysAgo(i + 2),
    status: "selected",
  }));
  const monthBlocked = validationMod.checkAvatarRateLimit({ nowMs: now, runs: monthRuns });
  assert.equal(monthBlocked.allowed, false);
  assert.equal(monthBlocked.monthlyUsed, 10);
});

test("canEditCoachAvatar restricts editing to the coach themselves or Commissioner", () => {
  assert.equal(
    validationMod.canEditCoachAvatar({
      viewerSignedIn: false,
      viewerDiscordId: null,
      viewerIsCommissioner: false,
      targetDiscordId: "223514170543308800",
    }),
    false,
  );
  assert.equal(
    validationMod.canEditCoachAvatar({
      viewerSignedIn: true,
      viewerDiscordId: "749815094547841034",
      viewerIsCommissioner: false,
      targetDiscordId: "223514170543308800",
    }),
    false,
  );
  assert.equal(
    validationMod.canEditCoachAvatar({
      viewerSignedIn: true,
      viewerDiscordId: "223514170543308800",
      viewerIsCommissioner: false,
      targetDiscordId: "223514170543308800",
    }),
    true,
  );
  assert.equal(
    validationMod.canEditCoachAvatar({
      viewerSignedIn: true,
      viewerDiscordId: "223514170543308800",
      viewerIsCommissioner: true,
      targetDiscordId: "749815094547841034",
    }),
    true,
  );
});
