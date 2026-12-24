import test from "node:test";
import assert from "node:assert/strict";
import { gunzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import { createTsLoader } from "./testLoader.mjs";

const season = createTsLoader().load("lib/season/index.ts");

function rosterPayload(players) {
  return { league_id: 5659488, data_version: 48, data: Array.from({ length: players }, (_, i) => ({ player_key: i + 1, team_key: 1000 + (i % 138), ovr: 70 + (i % 30) })) };
}

function makeStorage(initial = []) {
  const objects = new Map(initial.map((p) => [p, Buffer.from("existing")]));
  const uploads = [];
  return {
    objects,
    uploads,
    async objectExists(_bucket, path) {
      return objects.has(path);
    },
    async uploadGzip(_bucket, path, body) {
      if (objects.has(path)) return false;
      objects.set(path, Buffer.from(body));
      uploads.push(path);
      return true;
    },
  };
}

const baseInput = {
  dynastyId: "default",
  leagueId: 5659488,
  seasonYear: 2026,
  weekIndex: 2,
  periodKey: "5659488:2026:4340",
  apiPeriodId: 4340,
};

test("full roster storage: uploads gzipped scope=all roster once to the private bucket path and writes a small index row", async () => {
  const indexStore = new season.InMemoryFullRosterStorageIndexStore();
  const storage = makeStorage();
  const fetched = [];
  const res = await season.archiveFullRosterToStorage({
    ...baseInput,
    indexStore,
    storage,
    fetchEndpoint: async (p) => {
      fetched.push(p);
      return rosterPayload(11730);
    },
  });

  assert.equal(res.status, "uploaded");
  assert.equal(res.storagePath, "default/2026/5659488:2026:4340/rosters-all.json.gz");
  assert.equal(res.itemCount, 11730);
  assert.deepEqual(fetched, ["/rosters?scope=all&season=2026"]);
  assert.deepEqual(storage.uploads, ["default/2026/5659488:2026:4340/rosters-all.json.gz"]);

  const stored = storage.objects.get(res.storagePath);
  const raw = gunzipSync(stored);
  assert.equal(JSON.parse(raw.toString("utf8")).data.length, 11730);
  assert.equal(res.storedBytes, stored.byteLength);
  assert.equal(res.rawBytes, raw.byteLength);

  assert.equal(indexStore.rows.length, 1);
  const row = indexStore.rows[0];
  assert.equal(row.storageBucket, "dynasty-period-snapshots");
  assert.equal(row.storagePath, res.storagePath);
  assert.equal(row.itemCount, 11730);
  assert.equal(row.contentSha256, createHash("sha256").update(raw).digest("hex"));
});

test("full roster storage: idempotent on period key, a second run skips without API or Storage calls", async () => {
  const indexStore = new season.InMemoryFullRosterStorageIndexStore();
  const storage = makeStorage();
  await season.archiveFullRosterToStorage({ ...baseInput, indexStore, storage, fetchEndpoint: async () => rosterPayload(50) });

  const again = await season.archiveFullRosterToStorage({
    ...baseInput,
    indexStore,
    storage,
    fetchEndpoint: async () => {
      throw new Error("must not refetch an indexed period");
    },
  });
  assert.equal(again.status, "skipped_indexed");
  assert.equal(storage.uploads.length, 1);
  assert.equal(indexStore.rows.length, 1);

  /* A different period gets its own object. */
  const next = await season.archiveFullRosterToStorage({
    ...baseInput,
    periodKey: "5659488:2026:4400",
    apiPeriodId: 4400,
    indexStore,
    storage,
    fetchEndpoint: async () => rosterPayload(50),
  });
  assert.equal(next.status, "uploaded");
  assert.equal(next.storagePath, "default/2026/5659488:2026:4400/rosters-all.json.gz");
  assert.equal(indexStore.rows.length, 2);
});

test("full roster storage: an existing object without an index row is indexed and never overwritten", async () => {
  const indexStore = new season.InMemoryFullRosterStorageIndexStore();
  const path = "default/2026/5659488:2026:4340/rosters-all.json.gz";
  const storage = makeStorage([path]);
  const res = await season.archiveFullRosterToStorage({ ...baseInput, indexStore, storage, fetchEndpoint: async () => rosterPayload(10) });
  assert.equal(res.status, "indexed_existing_object");
  assert.equal(storage.uploads.length, 0);
  assert.equal(storage.objects.get(path).toString("utf8"), "existing");
  assert.equal(indexStore.rows.length, 1);
});

test("full roster storage: usage guard stops uploads above 850 MB and logs a warning", async () => {
  const indexStore = new season.InMemoryFullRosterStorageIndexStore();
  indexStore.rows.push({
    dynastyId: "default",
    periodKey: "old",
    storageBucket: "dynasty-period-snapshots",
    storagePath: "old",
    itemCount: 1,
    rawBytes: 1,
    storedBytes: 851 * 1024 * 1024,
    contentSha256: "x",
  });
  const storage = makeStorage();
  const warnings = [];
  const res = await season.archiveFullRosterToStorage({
    ...baseInput,
    indexStore,
    storage,
    fetchEndpoint: async () => {
      throw new Error("must not fetch when the guard trips");
    },
    logger: { warn: (m) => warnings.push(m) },
  });
  assert.equal(res.status, "skipped_guard");
  assert.equal(storage.uploads.length, 0);
  assert.equal(indexStore.rows.length, 1);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /storage guard/);
  assert.equal(season.FULL_ROSTER_STORAGE_GUARD_BYTES, 850 * 1024 * 1024);
});

test("full roster storage: failures are returned as failed (never thrown) and leave no index row so catch-up retries", async () => {
  const indexStore = new season.InMemoryFullRosterStorageIndexStore();
  const storage = makeStorage();
  const failFetch = await season.archiveFullRosterToStorage({
    ...baseInput,
    indexStore,
    storage,
    fetchEndpoint: async () => {
      throw new Error("api down");
    },
  });
  assert.equal(failFetch.status, "failed");
  assert.equal(indexStore.rows.length, 0);

  const failUpload = await season.archiveFullRosterToStorage({
    ...baseInput,
    indexStore,
    storage: {
      async objectExists() { return false; },
      async uploadGzip() { throw new Error("storage down"); },
    },
    fetchEndpoint: async () => rosterPayload(10),
  });
  assert.equal(failUpload.status, "failed");
  assert.equal(indexStore.rows.length, 0);

  const empty = await season.archiveFullRosterToStorage({ ...baseInput, indexStore, storage, fetchEndpoint: async () => ({ data: [] }) });
  assert.equal(empty.status, "skipped_empty");
  assert.equal(indexStore.rows.length, 0);

  const retry = await season.archiveFullRosterToStorage({ ...baseInput, indexStore, storage, fetchEndpoint: async () => rosterPayload(10) });
  assert.equal(retry.status, "uploaded");
  assert.equal(indexStore.rows.length, 1);
});
