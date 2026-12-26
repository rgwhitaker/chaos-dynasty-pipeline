import assert from "node:assert/strict";
import test from "node:test";
import { createTsLoader } from "../season/testLoader.mjs";

const loader = createTsLoader();
const identity = loader.load("lib/coaches/identity.ts");
const roasts = loader.load("lib/grok/roasts.ts");

test("canonical coaches (#4): LEAGUE_OWNERS derives from coaches keyed by Discord ID with preferred names and current schools", () => {
  const names = roasts.LEAGUE_OWNERS.map((entry) => entry.owner);
  assert.deepEqual(names, ["Rob", "Al", "Tony", "Kevin", "Grice", "Derek", "JPATT"]);

  for (const entry of roasts.LEAGUE_OWNERS) {
    assert.ok(entry.discordUserId && /^\d+$/.test(entry.discordUserId), "every entry has a numeric Discord ID");
    assert.notEqual(entry.owner.toLowerCase(), "pc-sync-01");
  }

  /* Verify current CFB 27 schools (not legacy Iowa/UNLV/Stanford/Florida/Indiana/Rutgers) */
  assert.equal(roasts.findLeagueOwnerByDiscordId("223514170543308800")?.team, "Alabama");
  assert.equal(roasts.findLeagueOwnerByDiscordId("749815094547841034")?.team, "Oregon");
  assert.equal(roasts.findLeagueOwnerByDiscordId("1391142587934703717")?.team, "Clemson");
  assert.equal(roasts.findLeagueOwnerByDiscordId("1262477200737828877")?.team, "Ohio State");
  assert.equal(roasts.findLeagueOwnerByDiscordId("368190541781008384")?.team, "Miami");
  assert.equal(roasts.findLeagueOwnerByDiscordId("673571562334453796")?.team, "Georgia");
  assert.equal(roasts.findLeagueOwnerByDiscordId("356284036358078465")?.team, "Texas");

  /* Case-insensitive name lookup resolves JPATT cleanly */
  assert.equal(roasts.findLeagueOwnerByName("jpatt")?.owner, "JPATT");
  assert.equal(roasts.findLeagueOwnerByName("Jpatt")?.owner, "JPATT");
  assert.equal(roasts.findLeagueOwnerByName("kev")?.owner, "Kevin");
  assert.equal(roasts.findLeagueOwnerByName("Albert")?.owner, "Al");
});

test("canonical coaches (#4): excludes pc-sync-01 and reflects live coaches table updates", () => {
  const sampleRows = [
    {
      id: "c-rob",
      discordUserId: "223514170543308800",
      slug: "rob",
      displayName: "Rob",
      gamertag: "RibFalcon",
      avatarUrl: null,
      avatarStoragePath: null,
      avatarUpdatedAt: null,
      bio: null,
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
      tenures: [
        {
          id: "t-rob",
          coachId: "c-rob",
          gameVersion: "CFB 27",
          dynastyId: "default",
          leagueId: 5659488,
          memberUserId: 169583228,
          teamKey: 832438274,
          schoolName: "Alabama",
          schoolSlug: "alabama",
          startSeasonYear: 2026,
          endSeasonYear: null,
          isActive: true,
          notes: null,
        },
      ],
    },
    {
      id: "c-sync",
      discordUserId: "999999999999999999",
      slug: "pc-sync-01",
      displayName: "pc-sync-01",
      gamertag: "pc-sync-01",
      avatarUrl: null,
      avatarStoragePath: null,
      avatarUpdatedAt: null,
      bio: null,
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
      tenures: [],
    },
  ];

  const built = identity.buildCanonicalCoachesFromRows(sampleRows);
  assert.equal(built.length, 1);
  assert.equal(built[0].displayName, "Rob");
  assert.equal(built[0].note, "the commissioner");

  assert.equal(
    identity.resolveCanonicalCoachDisplayName({ fallbackName: "pc-sync-01" }),
    undefined,
  );
  assert.equal(
    identity.resolveCanonicalCoachDisplayName({ discordUserId: "356284036358078465", fallbackName: "I Jpatt I" }),
    "JPATT",
  );
});
