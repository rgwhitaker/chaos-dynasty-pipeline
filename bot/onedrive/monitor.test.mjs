import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

class OnedriveHttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
    this.name = "OnedriveHttpError";
  }
}

function loadMonitorHarness(overrides = {}) {
  const source = readFileSync(new URL("./monitor.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;

  let storedDeltaLink = overrides.initialDeltaLink ?? "delta-initial";
  const deltaSaves = [];
  const logs = [];
  const processedPaths = new Set();

  const deps = {
    "@/bot/channels": { fetchSendableTextChannel: async () => undefined },
    "@/bot/config": {
      getOnedriveConfig: () => ({
        clientId: "cid", clientSecret: "csec", tenantId: "tid",
        monitoredPath: "Xbox", pollIntervalMs: 60_000,
      }),
      getOnedriveNotifyChannelId: () => undefined,
      isOnedriveConfigured: () => true,
    },
    "@/bot/logger": {
      logBot: (m) => logs.push(["info", m]),
      logWarn: (m) => logs.push(["warn", m]),
      logError: (m) => logs.push(["error", m]),
    },
    "@/bot/store/botStateStore": {
      getBotStateStore: () => ({
        getOnedriveDeltaLink: async () => storedDeltaLink,
        setOnedriveDeltaLink: async (val) => {
          storedDeltaLink = val ?? undefined;
          deltaSaves.push(val);
        },
      }),
    },
    "@/bot/store/extractedDataStore": {
      getExtractedDataStore: () => ({
        hasProcessedPath: async (p) => processedPaths.has(p),
        saveExtractedData: async (rec) => {
          processedPaths.add(rec.sourcePath);
          return { id: "rec-1", ...rec };
        },
      }),
    },
    "@/lib/grok/screenshot": {
      generateScreenshotData: overrides.generateScreenshotData ?? (async () => ({ data: {}, model: "grok" })),
    },
    "@/lib/onedrive/client": {
      OnedriveHttpError,
      fetchDelta: overrides.fetchDelta,
      listChildrenRecursive: overrides.listChildrenRecursive ?? (async () => []),
      downloadItemAsDataUrl: overrides.downloadItemAsDataUrl ?? (async () => "data:image/png;base64,AA=="),
      itemRelativePath: (item) => item.name,
      moveItem: async () => {},
    },
    "@/lib/onedrive/pathParser": {
      inferScreenshotMeta: () => ({ dataType: "box-score", weekNumber: 1 }),
      isSupportedImage: (name) => /\.(png|jpe?g)$/i.test(name),
    },
  };

  const mod = { exports: {} };
  const context = { console, Map, Set, Promise, Math, Array, Object, Error };
  context.globalThis = context;
  vm.runInNewContext(`(function(exports, require, module) {${compiled}\n})`, context)(
    mod.exports,
    (name) => {
      if (name in deps) return deps[name];
      throw new Error(`Unexpected dependency: ${name}`);
    },
    mod,
  );

  return {
    monitor: mod.exports,
    getStoredDelta: () => storedDeltaLink,
    deltaSaves,
    logs,
  };
}

const sampleItem = { id: "item-1", name: "game.png", file: { mimeType: "image/png" } };

test("failed item leaves delta link unchanged; next run retries, succeeds, and advances link", async () => {
  let attempt = 0;
  const h = loadMonitorHarness({
    fetchDelta: async () => ({ items: [sampleItem], deltaLink: "delta-next" }),
    generateScreenshotData: async () => {
      attempt++;
      if (attempt === 1) throw new Error("transient grok failure");
      return { data: {}, model: "grok" };
    },
  });

  const r1 = await h.monitor.syncOnedrive();
  assert.equal(r1.failed, 1);
  assert.equal(h.getStoredDelta(), "delta-initial");

  const r2 = await h.monitor.syncOnedrive();
  assert.equal(r2.failed, 0);
  assert.equal(r2.processed, 1);
  assert.equal(h.getStoredDelta(), "delta-next");
});

test("poison file failing 3 times is given up on and delta link advances", async () => {
  const h = loadMonitorHarness({
    fetchDelta: async () => ({ items: [sampleItem], deltaLink: "delta-after-poison" }),
    generateScreenshotData: async () => { throw new Error("corrupt image"); },
  });

  const r1 = await h.monitor.syncOnedrive();
  assert.equal(r1.failed, 1);
  assert.equal(h.getStoredDelta(), "delta-initial");

  const r2 = await h.monitor.syncOnedrive();
  assert.equal(r2.failed, 1);
  assert.equal(h.getStoredDelta(), "delta-initial");

  const r3 = await h.monitor.syncOnedrive();
  assert.equal(r3.failed, 0);
  assert.equal(h.getStoredDelta(), "delta-after-poison");
  assert.equal(
    h.logs.filter(([lvl, m]) => lvl === "error" && m.includes('giving up on "game.png" after 3 attempts')).length,
    1,
  );
});

test("410 Gone clears delta link, rescans once, and logs once", async () => {
  const deltaCalls = [];
  const h = loadMonitorHarness({
    initialDeltaLink: "delta-expired",
    fetchDelta: async (_cfg, link) => {
      deltaCalls.push(link);
      if (link === "delta-expired") {
        throw new OnedriveHttpError(410, "OneDrive request failed (410 Gone): expired");
      }
      return { items: [sampleItem], deltaLink: "delta-fresh" };
    },
  });

  const res = await h.monitor.syncOnedrive();
  assert.equal(res.processed, 1);
  assert.deepEqual(deltaCalls, ["delta-expired", undefined]);
  assert.deepEqual(h.deltaSaves, [null, "delta-fresh"]);
  assert.equal(
    h.logs.filter(([lvl, m]) => lvl === "info" && m.includes("delta token expired")).length,
    1,
  );
});

test("concurrent syncOnedrive and importFromOnedrivePath calls are serialized via shared lock", async () => {
  const order = [];
  let releaseFirst;
  const firstHold = new Promise((r) => { releaseFirst = r; });

  const h = loadMonitorHarness({
    fetchDelta: async () => {
      order.push("sync-start");
      if (order.length === 1) await firstHold;
      order.push("sync-end");
      return { items: [], deltaLink: "delta-2" };
    },
    listChildrenRecursive: async () => {
      order.push("import-start");
      order.push("import-end");
      return [];
    },
  });

  const p1 = h.monitor.syncOnedrive();
  const p2 = h.monitor.syncOnedrive();
  const p3 = h.monitor.importFromOnedrivePath("Xbox");
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(order, ["sync-start"]);
  releaseFirst();
  await Promise.all([p1, p2, p3]);
  assert.deepEqual(order, [
    "sync-start", "sync-end",
    "sync-start", "sync-end",
    "import-start", "import-end",
  ]);
});
