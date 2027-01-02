const aiUsageMeteringStub = {
  meteredFetch: async (_usage, _info, send) => send(),
  withMeteredStream: async (_usage, _info, run) => run({ capture() {}, fail() {} }),
  withAiUsageScope: (_scope, fn) => fn(),
};
import assert from "node:assert/strict";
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
    console, Date, Math, JSON, Map, Set, Array, Object, Number, String, Boolean, RegExp, Error,
    Buffer, Promise, setTimeout, AbortSignal, process, encodeURIComponent, fetch,
  })(mod.exports, (name) => deps[name], mod);
  return mod.exports;
}

const speechTagsEarly = loadTs("./speechTags.ts");
const voices = loadTs("./voices.ts");
const bible = loadTs("./characterBible.ts");
const disclosure = loadTs("./disclosure.ts");
const validateCopy = loadTs("../commentary/validateCopy.ts", { "@/lib/blitzRoom/characterBible": bible });
const metaRules = loadTs("./metaRules.ts");
const scriptPrompt = loadTs("./scriptPrompt.ts", {
  "./metaRules": metaRules,
  "./speechTags": speechTagsEarly, "./characterBible": bible, "./disclosure": disclosure });
const scriptValidate = loadTs("./scriptValidate.ts", {
  "./speechTags": speechTagsEarly,
  "@/lib/commentary/validateCopy": validateCopy,
  "./disclosure": disclosure,
  "./scriptPrompt": scriptPrompt,
});
const fallbackScript = loadTs("./fallbackScript.ts", { "./disclosure": disclosure });
const qualityGate = loadTs("./qualityGate.ts", {
  "./metaRules": metaRules,
  "./speechTags": speechTagsEarly,
  "./characterBible": bible,
  "./disclosure": disclosure,
  "./scriptPrompt": scriptPrompt,
  "./scriptValidate": scriptValidate,
  "@/lib/commentary/validateCopy": validateCopy,
});
const critic = loadTs("./continuityCritic.ts", {
  "./characterBible": bible,
  "./disclosure": disclosure,
  "./qualityGate": qualityGate,
  "./scriptValidate": scriptValidate,
});
const xaiTts = loadTs("./tts/xai.ts", { "../voices": voices, "@/lib/ai/metering": aiUsageMeteringStub });
const elevenTts = loadTs("./tts/elevenlabs.ts", { "../voices": voices, "@/lib/ai/metering": aiUsageMeteringStub });
const chirpTts = loadTs("./tts/googleChirp3.ts", { "../voices": voices, "@/lib/ai/metering": aiUsageMeteringStub });
const ttsIndex = loadTs("./tts/index.ts", {
  "./xai": xaiTts,
  "./elevenlabs": elevenTts,
  "./googleChirp3": chirpTts,
});

const coachName = loadTs("../dynasty/coachName.ts");
const weekSchedule = loadTs("../weekSchedule.ts");
const elo = loadTs("../elo.ts");
const lines = loadTs("./lines.ts");
const memory = loadTs("./memory.ts", { "@/lib/commentary/validateCopy": validateCopy });
const mode = loadTs("./mode.ts", { "@/lib/elo": elo, "@/lib/weekSchedule": weekSchedule });
const playerInsightsMod = loadTs("./playerInsights.ts");
const seasonLabels = loadTs("../season/labels.ts", { "@/lib/weekSchedule": weekSchedule });
const seasonPhase = loadTs("../season/phase.ts", { "@/lib/elo": elo, "@/lib/weekSchedule": weekSchedule, "./labels": seasonLabels });
const metaRulesPkt = loadTs("./metaRules.ts");
const scoutingMod = loadTs("./scouting.ts", { "./metaRules": metaRulesPkt });
const bettingBoardMod = loadTs("./bettingBoard.ts", { "./lines": lines });
const agendaMod = loadTs("./agenda.ts");
const readinessMod = loadTs("./readiness.ts");
const packetMod = loadTs("./packet.ts", {
  "@/lib/season/phase": seasonPhase,
  "./scouting": scoutingMod,
  "./bettingBoard": bettingBoardMod,
  "./agenda": agendaMod,
  "./readiness": readinessMod,
  "./playerInsights": playerInsightsMod,
  "@/lib/dynasty/coachName": coachName,
  "@/lib/weekSchedule": weekSchedule,
  "./lines": lines,
  "./memory": memory,
  "./mode": mode,
});

function makePilotPacket() {
  return packetMod.buildBlitzEpisodePacket({
    seasonYear: 2026,
    weekIndex: 0,
    previousWeekIndex: null,
    isPilot: true,
    members: [
      { user_id: 1, user_name: "RibFalcon", team_key: 101, team_name: "Alabama" },
      { user_id: 2, user_name: "Alonius38", team_key: 102, team_name: "Oregon" },
      { user_id: 3, user_name: "vAutoBoard", team_key: 103, team_name: "Clemson" },
      { user_id: 4, user_name: "Buckeye3333", team_key: 104, team_name: "Ohio State" },
    ],
    links: [
      { memberUserId: 1, teamKey: 101, displayName: "Rob" },
      { memberUserId: 2, teamKey: 102, displayName: "Al" },
      { memberUserId: 3, teamKey: 103, displayName: "Tony" },
      { memberUserId: 4, teamKey: 104, displayName: "Kevin" },
    ],
    standings: [
      { team_key: 101, name: "Alabama", overall: 91, offense: 92, defense: 90, rank: 1 },
      { team_key: 102, name: "Oregon", overall: 89, offense: 90, defense: 88, rank: 4 },
      { team_key: 103, name: "Clemson", overall: 87, offense: 86, defense: 88, rank: 8 },
      { team_key: 104, name: "Ohio State", overall: 90, offense: 91, defense: 89, rank: 2 },
    ],
    eloRankings: [],
    completedLastWeekGames: [],
    upcomingGames: [],
  });
}

test("BLITZ_VOICE_IDS is frozen with verified live xAI voice IDs and never drifts", () => {
  assert.equal(Object.isFrozen(voices.BLITZ_VOICE_IDS), true);
  assert.equal(Object.isFrozen(voices.BLITZ_VOICE_IDS.xai), true);
  assert.equal(voices.voiceFor("xai", "moe"), "lux");
  assert.equal(voices.voiceFor("xai", "ice"), "helix");
  assert.equal(voices.voiceFor("xai", "vinny"), "zagan");
  assert.equal(voices.voiceFor("xai", "dev"), "sirius");

  for (let i = 0; i < 20; i += 1) {
    assert.equal(voices.voiceFor("xai", "moe"), "lux");
    assert.equal(voices.voiceFor("xai", "dev"), "sirius");
  }
});

test("TTS providers shape requests properly, use frozen voices, retry per turn, and detect missing keys", async () => {
  assert.equal(ttsIndex.selectTtsProviderId("xai"), "xai");
  assert.equal(ttsIndex.selectTtsProviderId("elevenlabs"), "elevenlabs");
  assert.equal(ttsIndex.selectTtsProviderId("google_chirp3"), "google_chirp3");

  const unconfigured = xaiTts.createXaiTtsProvider({ apiKey: "" });
  assert.equal(unconfigured.isConfigured(), false);

  let calls = 0;
  let capturedBody = null;
  const provider = xaiTts.createXaiTtsProvider({
    apiKey: "test-key",
    baseUrl: "https://api.x.ai/v1/tts",
    fetchImpl: async (_url, init) => {
      calls += 1;
      capturedBody = JSON.parse(init.body);
      if (calls === 1) {
        return { ok: false, status: 503, text: async () => "temporary" };
      }
      return { ok: true, status: 200, arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer };
    },
  });

  const audio = await provider.synthesizeTurn({ speaker: "vinny", text: "The line never lies.", usage: { feature: "blitz_tts" } });
  assert.equal(calls, 2);
  assert.equal(capturedBody.voice_id, "zagan");
  assert.equal(capturedBody.language, "en");
  assert.equal(capturedBody.output_format.codec, "mp3");
  assert.equal(audio.length, 4);
});

test("Stage A deterministic quality gate passes fallback script and catches anti-slop, never-says, imbalance, and missing disclosure", () => {
  const pkt = makePilotPacket();
  const good = fallbackScript.buildFallbackBlitzScript(pkt);
  const passRes = qualityGate.runDeterministicQualityGate(good, pkt);
  assert.equal(passRes.passed, true, "Fallback pilot script failures: " + JSON.stringify(passRes.failures));

  const badSlop = structuredClone(good);
  badSlop.turns[0].text = "Buckle up, let's dive in for 2026 Preseason.";
  const slopRes = qualityGate.runDeterministicQualityGate(badSlop, pkt);
  assert.equal(slopRes.passed, false);
  assert.ok(slopRes.failures.some((f) => f.code === "anti_slop"));

  const badNever = structuredClone(good);
  badNever.turns[1].text = "I feel like Alabama got robbed in 2026.";
  const neverRes = qualityGate.runDeterministicQualityGate(badNever, pkt);
  assert.equal(neverRes.passed, false);
  assert.ok(neverRes.failures.some((f) => f.code === "character_never_says"));

  const noDisclosure = structuredClone(good);
  noDisclosure.turns.pop();
  const discRes = qualityGate.runDeterministicQualityGate(noDisclosure, pkt);
  assert.equal(discRes.passed, false);
  assert.ok(discRes.failures.some((f) => f.code === "missing_disclosure"));
});

test("Stage B critic + bounded 3-attempt revision loop passes on revision and halts after 3rd failure", async () => {
  const pkt = makePilotPacket();
  const good = fallbackScript.buildFallbackBlitzScript(pkt);

  let genCalls = 0;
  let criticCalls = 0;
  const passOnAttempt2 = await critic.runScriptWithQualityGate({
    packet: pkt,
    generateScript: async (attempt) => {
      genCalls = attempt;
      return good;
    },
    callCritic: async () => {
      criticCalls += 1;
      if (criticCalls === 1) {
        return JSON.stringify({
          passed: false,
          toneFidelity: [{ speaker: "moe", turnIndex: 0, issue: "too polite" }],
          banterQuality: [],
          callbackAccuracy: [],
        });
      }
      return JSON.stringify({ passed: true, toneFidelity: [], banterQuality: [], callbackAccuracy: [] });
    },
  });
  assert.equal(passOnAttempt2.passed, true);
  assert.equal(genCalls, 2);
  assert.equal(passOnAttempt2.report.attempts.length, 2);

  /* Malformed critic JSON retried once then fails with critic_unavailable; 3rd attempt halts */
  const failAll3 = await critic.runScriptWithQualityGate({
    packet: pkt,
    generateScript: async () => good,
    callCritic: async () => "not json at all",
  });
  assert.equal(failAll3.passed, false);
  assert.equal(failAll3.report.attempts.length, 3);
  assert.ok(failAll3.report.attempts[2].failures.some((f) => f.code === "critic_unavailable"));
});
