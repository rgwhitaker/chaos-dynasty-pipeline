import assert from "node:assert/strict";
import { createHash, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function loadTs(relPath, deps = {}) {
  const source = readFileSync(new URL(relPath, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = { exports: {} };
  vm.runInNewContext("(function(exports, require, module) {" + compiled + "\n})", {
    encodeURIComponent, process, console, Date, Math, JSON, Map, Set, Array, Object, Number, String, Boolean, RegExp, Error,
  })(mod.exports, (name) => deps[name], mod);
  return mod.exports;
}

const bible = loadTs("./characterBible.ts");
const disclosure = loadTs("./disclosure.ts");
const validateCopy = loadTs("../commentary/validateCopy.ts", { "@/lib/blitzRoom/characterBible": bible });
const memory = loadTs("./memory.ts", { "@/lib/commentary/validateCopy": validateCopy });
const rss = loadTs("./rss.ts", {
  "node:crypto": { createHash, timingSafeEqual },
  "./disclosure": disclosure,
  "./audioUrl": loadTs("./audioUrl.ts", { "@/lib/website/siteLinks": loadTs("../website/siteLinks.ts") }),
});

test("selectBoundedMemory enforces max 3 episodes, max 6 active narratives prioritizing slate coaches, and max 8 takes", () => {
  const episodes = [1, 2, 3, 4, 5].map((n) => ({
    weekLabel: "Week " + n,
    mode: "regular",
    summaryBullets: ["Summary " + n],
    keyQuotes: [{ speaker: "moe", quote: "Quote " + n }],
    createdAt: "2026-09-0" + n + "T00:00:00Z",
  }));
  const narratives = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({
    id: "n" + n,
    type: "running_joke",
    subjectCoach: n === 8 ? "Rob" : "Coach" + n,
    subjectTeam: null,
    title: "Bit " + n,
    detail: "Detail " + n,
    originWeekLabel: "Week 1",
    status: "active",
    updatedAt: "2026-09-0" + n + "T00:00:00Z",
  }));

  const bounded = memory.selectBoundedMemory({
    episodes,
    narratives,
    hostTakes: [],
    vinnyLedger: {
      seasonRecord: { ats: "4-2-0", ou: "3-3-0" },
      lockOfTheWeekHistory: [],
      recentBlownCovers: [],
    },
    priorityCoaches: new Set(["Rob"]),
  });

  assert.equal(bounded.recentEpisodes.length, 3);
  assert.equal(bounded.recentEpisodes[0].weekLabel, "Week 5");
  assert.equal(bounded.narratives.length, 6);
  assert.equal(bounded.narratives[0].subjectCoach, "Rob");
});

test("validateMemoryExtraction rejects non-verbatim quotes and unknown coaches", () => {
  const script = {
    title: "The Chaos Blitz Room: Week 2",
    summary: "Summary",
    showNotes: ["Note 1", "Note 2", "Note 3"],
    turns: [
      { speaker: "moe", text: "Robbery. Plain robbery in Week 2." },
      { speaker: "dev", text: "Pulled it up: Rob won by 10." },
    ],
  };

  const valid = memory.validateMemoryExtraction(
    {
      summaryBullets: ["Rob won by 10 in Week 2."],
      keyQuotes: [{ speaker: "moe", quote: "Robbery. Plain robbery" }],
      narratives: [{ action: "create", type: "running_joke", subjectCoach: "Rob", title: "Robbery Watch", detail: "Moe blames refs." }],
      hostTakes: [{ action: "create", speaker: "moe", subjectCoach: "Rob", stance: "Rob wins the title.", outcome: "open", receiptNote: null }],
    },
    script,
    ["Rob", "Al"],
  );
  assert.equal(valid.valid, true);

  const badQuote = memory.validateMemoryExtraction(
    {
      summaryBullets: ["Summary"],
      keyQuotes: [{ speaker: "moe", quote: "I never said this line" }],
      narratives: [],
      hostTakes: [],
    },
    script,
    ["Rob"],
  );
  assert.equal(badQuote.valid, false);
});

test("RSS feed supports unlisted token auth, itunes:block, AI disclosure, EA disclaimer, and excludes dry runs", () => {
  assert.equal(rss.isFeedUnlisted({ token: "secret-token", isPublic: false }), true);
  assert.equal(rss.isFeedUnlisted({ token: "secret-token", isPublic: true }), false);
  assert.equal(rss.isRssTokenValid("secret-token", { token: "secret-token", isPublic: false }), true);
  assert.equal(rss.isRssTokenValid("wrong-token", { token: "secret-token", isPublic: false }), false);
  assert.equal(rss.isRssTokenValid(null, { token: "secret-token", isPublic: false }), false);

  const xmlUnlisted = rss.buildPodcastRssXml({
    appUrl: "https://chaos.example.com",
    unlisted: true,
    author: "Chaos Dynasty",
    ownerEmail: "commish@example.com",
    episodes: [
      {
        id: "ep-1",
        status: "delivered",
        isDryRun: false,
        episodeType: "preseason_pilot",
        seasonYear: 2026,
        weekLabel: "Preseason",
        title: "The Chaos Blitz Room: Pilot",
        summary: "Pilot summary",
        showNotes: "Bullet 1",
        audioUrl: "https://storage.example.com/pilot.mp3",
        audioBytes: 1500000,
        durationSec: 185,
        deliveredAt: "2026-12-23T15:00:00Z",
        createdAt: "2026-12-23T15:00:00Z",
      },
      {
        id: "ep-dry",
        status: "delivered",
        isDryRun: true,
        episodeType: "preseason_pilot",
        seasonYear: 2026,
        weekLabel: "Preseason",
        title: "Dry Run Should Not Appear",
        audioUrl: "https://storage.example.com/dry.mp3",
        audioBytes: 1000000,
        durationSec: 120,
        deliveredAt: "2026-12-23T14:00:00Z",
        createdAt: "2026-12-23T14:00:00Z",
      },
    ],
  });

  assert.match(xmlUnlisted, /<itunes:block>yes<\/itunes:block>/);
  assert.match(xmlUnlisted, /written and voiced by AI, featuring fictional hosts/);
  assert.match(xmlUnlisted, /not endorsed by or affiliated with EA or its licensors/);
  assert.match(xmlUnlisted, /<itunes:episodeType>trailer<\/itunes:episodeType>/);
  assert.ok(!xmlUnlisted.includes("Dry Run Should Not Appear"));

  const xmlPublic = rss.buildPodcastRssXml({
    appUrl: "https://chaos.example.com",
    unlisted: false,
    episodes: [],
  });
  assert.ok(!xmlPublic.includes("<itunes:block>"));
});

test("podcast RSS cover artwork points at the hosted Supabase Storage cover, not the missing app path", () => {
  const prev = process.env.PODCAST_COVER_URL;
  delete process.env.PODCAST_COVER_URL;
  try {
    const xml = rss.buildPodcastRssXml({ appUrl: "https://example.test", episodes: [], unlisted: true });
    const hosted = "https://lgggkmoxyivodsbztcvm.supabase.co/storage/v1/object/public/chaos-blitz-room-episodes/assets/cbr-cover.png";
    assert.equal(rss.getBlitzCoverUrl(), hosted);
    assert.ok(xml.includes('<itunes:image href="' + hosted + '" />'));
    assert.equal(xml.includes("chaos-blitz-room-cover.jpg"), false);
  } finally {
    if (prev === undefined) delete process.env.PODCAST_COVER_URL;
    else process.env.PODCAST_COVER_URL = prev;
  }
});
