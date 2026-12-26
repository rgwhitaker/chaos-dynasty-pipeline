import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createTsLoader } from "../season/testLoader.mjs";

const root = new URL("../../", import.meta.url);
const read = (rel) => readFileSync(new URL(rel, root), "utf8");

const loader = createTsLoader({
  "@/bot/dynastyMembers": {
    isDynastySyncAccount: (m) => String(m?.user_name ?? "").trim().toLowerCase() === "pc-sync-01",
  },
  "@/bot/ui/teamLogos": {
    teamLogoSlug: (s) => String(s).toLowerCase().replace(/\s+/g, "-"),
  },
  "@/bot/dynastyStatus": { getDynastyStatusSnapshot: async () => { throw new Error("unused"); } },
  "@/bot/store/dynastyMemberLinks": { getDynastyMemberLinkStore: () => ({ listForLeague: async () => [] }) },
  "@/lib/supabase/service": {
    hasSupabaseServiceCredentials: () => true,
    getSupabaseServiceClient: () => { throw new Error("unused"); },
  },
});

const tenure = loader.load("lib/coaches/tenureSync.ts");
const validation = loader.load("lib/coaches/avatarValidation.ts");
const avatars = loader.load("lib/coaches/avatarService.ts");
const rollover = loader.load("lib/hof/rollover.ts");

/* Item 1: Hall of Fame approval panel in the real Commissioner console */

test("HoF approval panel renders next to the Commissioner console, behind the role gate", () => {
  const src = read("app/commissioner/page.tsx");
  const unavailable = src.indexOf("Commissioner Controls Unavailable");
  const gate = src.indexOf("if (!hasCommissionerRoleStrict(liveLookup))");
  const notFoundCall = src.indexOf("notFound();", gate);
  const consoleIdx = src.indexOf("<CommissionerConsole ");
  const panels = [...src.matchAll(/<CommissionerHallOfFamePanel \/>/g)].map((m) => m.index);
  assert.ok(unavailable > 0 && gate > unavailable && notFoundCall > gate && consoleIdx > notFoundCall);
  assert.equal(panels.length, 1, "panel should render exactly once");
  assert.ok(panels[0] > consoleIdx, "panel must be in the role gated console view");
  const unavailableBlock = src.slice(unavailable, src.indexOf("const cookieStore"));
  assert.doesNotMatch(unavailableBlock, /CommissionerHallOfFamePanel/);
});

/* Item 3: tenure sync */

const coaches = [
  { id: "c-rob", discordUserId: "d-rob", slug: "rob", displayName: "Rob" },
  { id: "c-al", discordUserId: "d-al", slug: "al", displayName: "Al" },
];
function t(over) {
  return {
    id: "t1", coachId: "c-rob", gameVersion: "CFB 27", dynastyId: "default", leagueId: 1,
    memberUserId: 10, teamKey: 100, schoolName: "Alabama", schoolSlug: "alabama",
    startSeasonYear: 2026, endSeasonYear: null, isActive: true, notes: null, ...over,
  };
}
const base = {
  coaches,
  links: [
    { discordUserId: "d-rob", memberUserId: 10, displayName: "Rob" },
    { discordUserId: "d-al", memberUserId: 20, displayName: "Al" },
  ],
  seasonYear: 2026,
  gameVersion: "CFB 27",
  dynastyId: "default",
  leagueId: 1,
};
const members = [
  { memberUserId: 10, userName: "RibFalcon", teamKey: 100, teamName: "Alabama" },
  { memberUserId: 20, userName: "Alonius38", teamKey: 200, teamName: "Oregon" },
];

test("tenure sync is a no op when schools are unchanged", () => {
  const actions = tenure.planCoachTenureSync({
    ...base,
    tenures: [t({}), t({ id: "t2", coachId: "c-al", memberUserId: 20, teamKey: 200, schoolName: "Oregon", schoolSlug: "oregon" })],
    members,
  });
  assert.deepEqual(actions, []);
});

test("tenure sync closes the old tenure and opens a new one on a midseason school change", () => {
  const actions = tenure.planCoachTenureSync({
    ...base,
    tenures: [t({}), t({ id: "t2", coachId: "c-al", memberUserId: 20, teamKey: 200, schoolName: "Oregon", schoolSlug: "oregon" })],
    members: [{ ...members[0], teamKey: 300, teamName: "Georgia" }, members[1]],
  });
  assert.deepEqual(JSON.parse(JSON.stringify(actions)), [
    { kind: "close_tenure", tenureId: "t1", endSeasonYear: 2026 },
    { kind: "open_tenure", discordUserId: "d-rob", memberUserId: 10, teamKey: 300, schoolName: "Georgia", schoolSlug: "georgia", startSeasonYear: 2026 },
  ]);
});

test("tenure sync at season rollover closes the old school at the previous season", () => {
  const actions = tenure.planCoachTenureSync({
    ...base,
    seasonYear: 2027,
    rollover: true,
    tenures: [t({}), t({ id: "t2", coachId: "c-al", memberUserId: 20, teamKey: 200, schoolName: "Oregon", schoolSlug: "oregon" })],
    members: [{ ...members[0], teamKey: 300, teamName: "Georgia" }, members[1]],
  });
  assert.equal(actions[0].kind, "close_tenure");
  assert.equal(actions[0].endSeasonYear, 2026);
  assert.equal(actions[1].kind, "open_tenure");
  assert.equal(actions[1].startSeasonYear, 2027);
});

test("tenure sync adds a newly linked member and skips pc-sync-01 and unlinked members", () => {
  const actions = tenure.planCoachTenureSync({
    ...base,
    coaches: [coaches[0]],
    links: [...base.links, { discordUserId: "d-sync", memberUserId: 99 }, { discordUserId: "d-new", memberUserId: 30, displayName: "Rob" }],
    tenures: [t({})],
    members: [
      members[0],
      members[1],
      { memberUserId: 99, userName: "pc-sync-01", teamKey: 900, teamName: "Navy" },
      { memberUserId: 40, userName: "Unlinked", teamKey: 400, teamName: "Army" },
      { memberUserId: 30, userName: "NewGuy", teamKey: 500, teamName: "Miami" },
    ],
  });
  const kinds = actions.map((a) => a.kind + ":" + a.discordUserId);
  assert.deepEqual(kinds, [
    "create_coach:d-al",
    "open_tenure:d-al",
    "create_coach:d-new",
    "open_tenure:d-new",
  ]);
  assert.equal(actions[0].slug, "al");
  assert.equal(actions[2].slug, "rob-dnew");
});

test("syncCoachTenures writes planned changes through the store", async () => {
  const calls = [];
  const store = {
    listCoachTenureRows: async () => ({ coaches: [coaches[0]], tenures: [t({})] }),
    insertCoach: async (c) => { calls.push(["insertCoach", c.discordUserId]); return "c-" + c.slug; },
    closeTenure: async (id, end) => { calls.push(["close", id, end]); },
    refreshTenure: async () => {},
    openTenure: async (o) => { calls.push(["open", o.coachId, o.schoolName, o.startSeasonYear]); },
  };
  const res = await tenure.syncCoachTenures({
    seasonYear: 2027,
    rollover: true,
    deps: {
      store,
      loadSnapshot: async () => ({
        response: {
          league_id: 1,
          data: [
            { user_id: 10, user_name: "RibFalcon", team_key: 300, team_name: "Georgia" },
            { user_id: 20, user_name: "Alonius38", team_key: 200, team_name: "Oregon" },
          ],
        },
        links: base.links,
      }),
    },
  });
  assert.deepEqual(calls, [
    ["close", "t1", 2026],
    ["open", "c-rob", "Georgia", 2027],
    ["insertCoach", "d-al"],
    ["open", "c-al", "Oregon", 2027],
  ]);
  assert.equal(res.createdCoaches, 1);
  assert.equal(res.closedTenures, 1);
  assert.equal(res.openedTenures, 2);
});

test("tenure sync runs on weekly gate release and at season rollover, and HoF uses the closing season tenure", () => {
  assert.match(read("bot/syncGate.ts"), /syncTenures\(gate\)/);
  const season = read("bot/seasonContext.ts");
  const hofIdx = season.indexOf("queueHallOfFameProposalsForSeasonClose({");
  const syncIdx = season.indexOf("syncCoachTenures({");
  assert.ok(hofIdx > 0 && syncIdx > hofIdx, "rollover sync runs after HoF proposals");
  assert.match(read("lib/hof/rollover.ts"), /tenureForSeason\(coach\.tenures, input\.closingSeasonYear\)/);

  const tenures = [
    { startSeasonYear: 2026, endSeasonYear: 2026, isActive: false, schoolName: "Alabama" },
    { startSeasonYear: 2027, endSeasonYear: null, isActive: true, schoolName: "Georgia" },
  ];
  assert.equal(rollover.tenureForSeason(tenures, 2026).schoolName, "Alabama");
  assert.equal(rollover.tenureForSeason(tenures, 2027).schoolName, "Georgia");
});

/* Item 4: avatar reservation and league budget */

const now = Date.parse("2026-12-26T16:00:00Z");
const ago = (h) => new Date(now - h * 3600_000).toISOString();
function run(id, coachId, h, status = "generated", imageCount = 3) {
  return { id, coachId, createdAt: ago(h), status, imageCount };
}

test("concurrent reservations: only the earliest runs inside the daily limit proceed", () => {
  const leagueRuns = [run("a", "c1", 5), run("r1", "c1", 0.003), run("r2", "c1", 0.002), run("r3", "c1", 0.001)];
  const decide = (id) => validation.evaluateAvatarReservation({ reservationId: id, coachId: "c1", leagueRuns, reservedImages: 3, nowMs: now });
  assert.equal(decide("r1").allowed, true);
  assert.equal(decide("r2").allowed, true);
  assert.equal(decide("r3").allowed, false);
  assert.match(decide("r3").reason, /Daily avatar generation limit reached/);
});

test("failed reservations do not count against the coach", () => {
  const leagueRuns = [run("a", "c1", 5, "failed", 0), run("b", "c1", 4, "failed", 0), run("c", "c1", 3), run("r1", "c1", 0)];
  const d = validation.evaluateAvatarReservation({ reservationId: "r1", coachId: "c1", leagueRuns, reservedImages: 3, nowMs: now });
  assert.equal(d.allowed, true);
});

test("league wide daily image budget blocks runs once the league total is used", () => {
  const leagueRuns = [];
  for (let i = 0; i < 10; i += 1) leagueRuns.push(run("x" + i, "c" + i, 2 + i * 0.1, "selected", 3));
  leagueRuns.push(run("r1", "c99", 0));
  const blocked = validation.evaluateAvatarReservation({ reservationId: "r1", coachId: "c99", leagueRuns, reservedImages: 3, nowMs: now });
  assert.equal(blocked.allowed, false);
  assert.match(blocked.reason, /League daily avatar image budget limit reached/);
  const ok = validation.evaluateAvatarReservation({ reservationId: "r1", coachId: "c99", leagueRuns, reservedImages: 3, nowMs: now, leagueDailyImageBudget: 60 });
  assert.equal(ok.allowed, true);
  assert.equal(validation.leagueDailyImageBudget({}), 30);
  assert.equal(validation.leagueDailyImageBudget({ AVATAR_LEAGUE_DAILY_IMAGE_BUDGET: "12" }), 12);
});

test("avatar run is recorded before the xAI call", () => {
  const src = read("lib/coaches/avatarService.ts");
  const body = src.slice(src.indexOf("export async function generateCoachAvatarOptions"));
  const reserve = body.indexOf("await store.createAvatarGeneration(");
  const decide = body.indexOf("evaluateAvatarReservation(");
  const xai = body.indexOf("callXaiImageEdit({");
  assert.ok(reserve > 0 && decide > reserve && xai > decide);
});

/* Item 6: discard previous unselected runs */

test("starting a new run discards earlier unselected runs and deletes their files", async () => {
  const discarded = [];
  const removed = [];
  const mk = (id, status, options, source) => ({
    id, coachId: "c1", status, options, sourceStoragePath: source,
  });
  const runs = [
    mk("old-unselected", "generated", [{ storagePath: "candidates/c1/old-0.webp" }, { storagePath: "candidates/c1/old-1.webp" }], "c1/old.jpg"),
    mk("old-selected", "selected", [{ storagePath: "candidates/c1/sel-0.webp" }], null),
    mk("old-discarded", "discarded", [{ storagePath: "candidates/c1/dis-0.webp" }], null),
    mk("in-flight", "generated", [], null),
    mk("current", "generated", [], null),
    { id: "other-coach", coachId: "c2", status: "generated", options: [{ storagePath: "x" }], sourceStoragePath: null },
  ];
  const count = await avatars.discardUnselectedAvatarRuns({
    store: { markAvatarGenerationDiscarded: async (id) => { discarded.push(id); } },
    coachId: "c1",
    exceptGenerationId: "current",
    runs,
    removeFiles: async (bucket, paths) => { removed.push([bucket, ...paths]); },
  });
  assert.equal(count, 1);
  assert.deepEqual(discarded, ["old-unselected"]);
  assert.deepEqual(removed, [
    ["coach-avatars", "candidates/c1/old-0.webp", "candidates/c1/old-1.webp"],
    ["coach-avatar-sources", "c1/old.jpg"],
  ]);
  const src = read("lib/coaches/avatarService.ts");
  assert.match(src, /await discardUnselectedAvatarRuns\(/);
});

/* Items 5 and 7: migration */

test("hardening migration revokes anon and authenticated and blocks coach deletes", () => {
  const sql = read("supabase/migrations/20261226000035_coach_hof_hardening.sql");
  for (const table of ["coaches", "coach_tenures", "coach_avatar_generations", "hall_of_fame_inductees"]) {
    assert.match(sql, new RegExp("revoke all on table public\\." + table + " from anon, authenticated;"));
  }
  assert.match(sql, /before delete on public\.coaches/);
  assert.doesNotMatch(sql, new RegExp("-" + "-|\u2014"));
});
