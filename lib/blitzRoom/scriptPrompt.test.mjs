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
    console, Date, Math, JSON, Map, Set, Array, Object, Number, String, Boolean, RegExp, Error, Promise,
  })(mod.exports, (name) => deps[name], mod);
  return mod.exports;
}

const bible = loadTs("./characterBible.ts");
const disclosure = loadTs("./disclosure.ts");
const validateCopy = loadTs("../commentary/validateCopy.ts", { "@/lib/blitzRoom/characterBible": bible });
const speechTagsEarly = loadTs("./speechTags.ts");
const metaRules = loadTs("./metaRules.ts");
const scriptPrompt = loadTs("./scriptPrompt.ts", {
  "./metaRules": metaRules, "./speechTags": speechTagsEarly, "./characterBible": bible, "./disclosure": disclosure, "./scriptValidate": { stripCodeFences: (s) => s.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, "$1").trim() } });
const scriptValidate = loadTs("./scriptValidate.ts", {
  "./speechTags": speechTagsEarly,
  "@/lib/commentary/validateCopy": validateCopy,
  "./disclosure": disclosure,
  "./scriptPrompt": scriptPrompt,
});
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
const fallbackScript = loadTs("./fallbackScript.ts", { "./disclosure": disclosure });

function packetFor(mode) {
  return {
    mode,
    weekLabel: mode === "preseason_pilot" ? "Preseason" : "Week 3",
    seasonYear: 2026,
    previousWeekLabel: null,
    memory: {},
    allowedNumbers: [],
    allowedNames: [],
    coaches: [
      { name: "Rob", team: "Alabama", elo: 1520, ovr: 88 },
      { name: "Al", team: "Oregon", elo: 1500, ovr: 91 },
      { name: "Tony", team: "Clemson", elo: 1490, ovr: 86 },
    ],
    lastWeek: { completedGames: 0, results: [], biggestSwing: null },
    recruiting: [{ fact: "Rob leads the board with two commits" }],
    vinny: { upcomingPvp: [], futures: [{ coach: "Rob", team: "Alabama", titleOddsLabel: "3 to 1", seasonWinTotal: 10.5 }], cpuSpotlight: null, gradedPicks: [], seasonRecord: { ats: "0 and 0", ou: "0 and 0" }, boardKind: "futures" },
  };
}

const speechTags = loadTs("./speechTags.ts");
const showNotes = loadTs("./showNotes.ts", { "@/lib/commentary/validateCopy": validateCopy, "./disclosure": disclosure, "./speechTags": speechTags });

const words = (n, token = "coach") => Array.from({ length: n }, () => token).join(" ");

/** Natural conversation draft: Moe and Ice carry the show, Vinny hosts his segment, Dev chimes in when asked. */
function conversationDraft(opts = {}) {
  const moe = opts.moe ?? 200;
  const ice = opts.ice ?? 175;
  const vinny = opts.vinny ?? 80;
  const dev = opts.dev ?? 45;
  const token = opts.token ?? "coach";
  const turns = [
    { speaker: "moe", segment: "intro", text: "Welcome to The Chaos Blitz Room. I'm Big Moe alongside Dana Ice Reyes. " + words(Math.max(1, Math.round(moe * 0.3) - 12), token) },
    { speaker: "ice", segment: "intro", text: "Good to be here, Moe. " + words(Math.max(1, Math.round(ice * 0.3) - 5), token) },
    { speaker: "moe", segment: "rounds", text: words(Math.round(moe * 0.35), token) },
    { speaker: "ice", segment: "rounds", text: words(Math.round(ice * 0.35), token) },
    { speaker: "moe", segment: "rounds", text: "Dev, pull up who has the toughest slate. " + words(Math.max(1, moe - Math.round(moe * 0.3) - Math.round(moe * 0.35) - 12), token) },
    ...(dev > 0 ? [{ speaker: "dev", segment: "rounds", text: "Pulled it up. " + words(Math.max(1, dev - 3), token) }] : []),
    { speaker: "ice", segment: "rounds", text: words(Math.max(1, ice - Math.round(ice * 0.3) - Math.round(ice * 0.35)), token) },
    { speaker: "moe", segment: "vinny", text: "Let us bring in Vinny for his corner." },
    ...(vinny > 0 ? [{ speaker: "vinny", segment: "vinny", text: words(vinny, token) }] : []),
    { speaker: "ice", segment: "vinny", text: "That is a bold number, Vinny." },
    { speaker: "moe", segment: "close", text: "That is our show." },
  ];
  return disclosure.appendDisclosureTurn({
    title: "The Chaos Blitz Room",
    summary: "Summary.",
    showNotes: Array.from({ length: opts.showNotes ?? 4 }, (_, i) => "Note " + (i + 1)),
    turns,
  });
}

const spokenWords = (script) => scriptPrompt.measurePreviousDraft(script).words;
const failureCodes = (res) => res.failures.map((f) => f.code);

const noDash = (text) => {
  assert.ok(!text.includes("-" + "-"), "must not contain double hyphens");
  assert.ok(!text.includes("\u2014"), "must not contain em dashes");
};

test("pilot prompt targets 450 to 550 words, describes the show open and host roles, and drops quotas, cut in choreography, and word share math", () => {
  for (const mode of ["regular", "postseason", "preseason", "preseason_pilot"]) {
    const sys = scriptPrompt.buildBlitzScriptSystemPrompt(packetFor(mode));
    assert.match(sys, /Show open: start every episode with a real podcast and radio style open/);
    assert.match(sys, /welcoming listeners to The Chaos Blitz Room, introduces himself and his cohost Dana Ice Reyes/);
    assert.match(sys, /Vinny will join later for his segment and that Dev is in the booth/);
    assert.match(sys, /briefly previews the 2 or 3 outline storylines/);
    assert.match(sys, /Sound alive: weave in real human conversational habits/);
    assert.match(sys, /Ha, come on/);
    assert.match(sys, /Wait, are you serious\?/);
    assert.match(sys, /I mean\.\.\./);
    assert.match(sys, /light self corrections/);
    assert.match(sys, /teasing each other's takes/);
    assert.match(sys, /You may use only \[laugh\], \[chuckle\], \[sigh\], and \[pause\], and never more than 4 tags/);
    assert.match(sys, /Big Moe and Ice are the two main cohosts carrying the show/);
    assert.match(sys, /Vinny has his own dedicated segment marked segment vinny/);
    assert.match(sys, /Dev is the producer in the booth and does not need equal airtime/);
    assert.doesNotMatch(sys, /word share|45 percent|round robin|cut ins|BANTER RHYTHM EXAMPLE|Write \d+( to \d+)? turns/i);
    assert.match(sys, /Never use the word folks anywhere/);
    assert.match(sys, /3 to 5 show notes/);
    noDash(sys);
  }
  const pilot = scriptPrompt.buildBlitzScriptSystemPrompt(packetFor("preseason_pilot"));
  assert.match(pilot, /aim for 520 to 720 spoken words\. Hard gate window: 350 to 850 words and about 120s to 360s/);
  assert.match(pilot, /max 7000 spoken characters/);
  assert.equal(scriptPrompt.BANTER_FEW_SHOT_EXAMPLE, undefined);
  assert.equal(scriptPrompt.measureHostWordShares, undefined);
});

test("pilot bounds stay 350 to 850 words and 120s to 360s, and turn quotas are no longer enforced", () => {
  const pilot = scriptPrompt.MODE_BUDGETS.preseason_pilot;
  assert.equal(pilot.minWords, 350);
  assert.equal(pilot.maxWords, 850);
  assert.equal(pilot.minDurationSec, 120);
  assert.equal(pilot.maxDurationSec, 360);
  assert.equal(scriptPrompt.maxSpokenCharsForMode("preseason_pilot"), 7000);
  assert.equal(scriptPrompt.maxSpokenCharsForMode("regular"), 4200);

  const packet = packetFor("preseason_pilot");
  const fewLongTurns = conversationDraft({ moe: 220, ice: 190, vinny: 90, dev: 40 });
  const res = qualityGate.runDeterministicQualityGate(fewLongTurns, packet);
  assert.ok(!failureCodes(res).includes("turn_budget"), JSON.stringify(res.failures));
  const manyTurns = conversationDraft();
  manyTurns.turns.splice(3, 0, ...Array.from({ length: 50 }, (_, i) => ({ speaker: i % 2 ? "ice" : "moe", segment: "rounds", text: "Right, and that is the thing." })));
  assert.ok(!failureCodes(qualityGate.runDeterministicQualityGate(manyTurns, packet)).includes("turn_budget"));
});

test("natural host balance with Moe and Ice carrying most of the show passes Stage A with no word cap or turn floor failures", () => {
  const packet = packetFor("preseason_pilot");
  const draft = conversationDraft({ moe: 230, ice: 190, vinny: 90, dev: 45 });
  const total = spokenWords(draft);
  assert.ok(total >= 350 && total <= 850, "total " + total);
  const res = qualityGate.runDeterministicQualityGate(draft, packet);
  assert.equal(res.passed, true, JSON.stringify(res.failures));

  const moeHeavy = conversationDraft({ moe: 330, ice: 120, vinny: 60, dev: 30 });
  const heavyRes = qualityGate.runDeterministicQualityGate(moeHeavy, packet);
  assert.ok(!failureCodes(heavyRes).includes("speaker_word_cap"), JSON.stringify(heavyRes.failures));
  assert.ok(!failureCodes(heavyRes).includes("speaker_turn_floor"), JSON.stringify(heavyRes.failures));
});

test("role presence check catches missing Moe or Ice, missing Vinny in his segment, or missing Dev", () => {
  const packet = packetFor("preseason_pilot");
  const roleFailure = (script) => qualityGate.runDeterministicQualityGate(script, packet).failures.find((f) => f.code === "role_presence");

  const noIce = conversationDraft();
  for (const t of noIce.turns) if (t.speaker === "ice") t.speaker = "moe";
  assert.match(roleFailure(noIce).detail, /Ice never speaks/);

  const noMoe = conversationDraft();
  for (const t of noMoe.turns) if (t.speaker === "moe") t.speaker = "ice";
  assert.match(roleFailure(noMoe).detail, /Moe never speaks/);

  const vinnyOutsideSegment = conversationDraft();
  for (const t of vinnyOutsideSegment.turns) if (t.speaker === "vinny") t.segment = "rounds";
  assert.match(roleFailure(vinnyOutsideSegment).detail, /Vinny does not appear in his vinny segment/);

  assert.match(roleFailure(conversationDraft({ dev: 0 })).detail, /Dev never appears/);
  assert.equal(roleFailure(conversationDraft()), undefined);
});

test("deterministic fallback scripts still pass the role presence and speech tag checks", () => {
  for (const mode of ["preseason_pilot", "preseason", "regular", "postseason"]) {
    const pkt = packetFor(mode);
    const fb = fallbackScript.buildFallbackBlitzScript(pkt);
    const codes = failureCodes(qualityGate.runDeterministicQualityGate(fb, pkt));
    assert.ok(!codes.includes("role_presence"), mode + ": " + codes.join(","));
    assert.ok(!codes.includes("undocumented_speech_tag"), mode);
  }
});

test("outline prompt, parser, and deterministic fallback outline", () => {
  const packet = packetFor("preseason_pilot");
  const sys = scriptPrompt.buildBlitzOutlineSystemPrompt(packet);
  assert.match(sys, /Pick 2 to 3 real storylines worth talking about/);
  assert.match(sys, /what Big Moe and Ice would genuinely disagree on/);
  assert.match(sys, /Plan Vinny's dedicated segment as 2 or 3 sharp conversational angles/);
  assert.match(sys, /Plan exactly 1 really strong Dev lookup where Moe and Ice disagree on a claim and ask Dev to settle it/);
  assert.match(sys, /Plan the show open/);
  noDash(sys);
  assert.match(scriptPrompt.buildBlitzOutlineUserPrompt(packet), /League packet JSON/);

  const parsed = scriptPrompt.parseBlitzOutlineJson("```json\n" + JSON.stringify({
    storylines: ["Story A", "Story B", "Story C", "Story D"],
    moeIceDisagreement: "Moe trusts gut, Ice trusts Elo.",
    vinnySegment: "Vinny opens futures.",
    devLookupMoments: ["Ice asks Dev for the top roster."],
    showOpen: "Moe welcomes everyone.",
  }) + "\n```");
  assert.equal(parsed.source, "model");
  assert.equal(parsed.storylines.length, 3);
  assert.equal(parsed.showOpen, "Moe welcomes everyone.");
  assert.equal(scriptPrompt.parseBlitzOutlineJson("not json"), null);
  assert.equal(scriptPrompt.parseBlitzOutlineJson(JSON.stringify({ storylines: ["only one"], moeIceDisagreement: "x", vinnySegment: "y", devLookupMoments: ["z"] })), null);

  const fb = scriptPrompt.buildFallbackBlitzOutline(packet);
  assert.equal(fb.source, "fallback");
  assert.ok(fb.storylines.length >= 2 && fb.storylines.length <= 3);
  assert.ok(fb.devLookupMoments.length >= 1 && fb.devLookupMoments.length <= 2);
  assert.ok(fb.moeIceDisagreement && fb.vinnySegment && fb.showOpen);
  assert.match(fb.vinnySegment, /futures/);
  noDash(JSON.stringify(fb));
});

test("script user prompt includes the show outline so the script is written from it", () => {
  const packet = packetFor("preseason_pilot");
  const outline = scriptPrompt.buildFallbackBlitzOutline(packet);
  const user = scriptPrompt.buildBlitzScriptUserPrompt(packet, undefined, null, outline);
  assert.match(user, /\[SHOW OUTLINE\]/);
  assert.ok(user.includes(outline.storylines[0]));
  assert.ok(user.includes("Show open: " + outline.showOpen));
  assert.ok(user.indexOf("[SHOW OUTLINE]") < user.indexOf("Packet JSON:"));
  assert.match(user, /Aim for 520 to 720 spoken words, with 3 to 5 show notes/);
  noDash(user);
});

test("revision prompt keeps previous draft JSON and surgical mode for isolated failures", () => {
  const packet = packetFor("preseason_pilot");
  const prev = conversationDraft();
  prev.turns[2].text = "Listen up, folks. " + prev.turns[2].text;
  const gate = qualityGate.runDeterministicQualityGate(prev, packet);
  assert.ok(failureCodes(gate).includes("banned_generic_greeting"), JSON.stringify(gate.failures));
  const user = scriptPrompt.buildBlitzScriptUserPrompt(packet, gate.failures, prev, scriptPrompt.buildFallbackBlitzOutline(packet));
  assert.match(user, /Previous draft JSON/);
  assert.ok(!user.includes(disclosure.AI_DISCLOSURE_TEXT));
  assert.match(user, /\[SHOW OUTLINE\]/);
  if (gate.failures.every((f) => f.code === "banned_generic_greeting")) {
    assert.match(user, /SURGICAL EDIT MODE/);
    assert.match(user, /Only rewrite these offending turns: turn 2 \(moe\) \[banned_generic_greeting\]/);
  }
  noDash(user);
});

test("short draft revision asks to expand the conversation, and over length draft gets targeted trim", () => {
  const packet = packetFor("preseason_pilot");
  const short = conversationDraft({ moe: 100, ice: 80, vinny: 40, dev: 20 });
  const shortGate = qualityGate.runDeterministicQualityGate(short, packet);
  assert.ok(failureCodes(shortGate).includes("word_budget"), JSON.stringify(shortGate.failures));
  const shortUser = scriptPrompt.buildBlitzScriptUserPrompt(packet, shortGate.failures, short);
  assert.match(shortUser, /Shortfall: \d+ words below the 520 word target/);
  assert.match(shortUser, /Expand, do not trim/);
  assert.match(shortUser, /let Moe and Ice develop the outline storylines further/);

  const long = conversationDraft({ moe: 390, ice: 330, vinny: 130, dev: 60 });
  const total = spokenWords(long);
  assert.ok(total > 850, "long total " + total);
  const longGate = qualityGate.runDeterministicQualityGate(long, packet);
  const longUser = scriptPrompt.buildBlitzScriptUserPrompt(packet, longGate.failures, long);
  assert.match(longUser, new RegExp("Excess: " + total + " spoken words is " + (total - 720) + " words above the 720 word target ceiling"));
  assert.match(longUser, new RegExp("Trim ONLY about " + (total - 720) + " words"));
  assert.match(longUser, /keep every other turn intact, verbatim and in order/);
  assert.match(longUser, /Never collapse or rewrite the script short: do not drop below 520 words, and never below the 350 word minimum/);
  assert.doesNotMatch(longUser, /word share/i);
});

test("Stage B conversation feedback gets a conversation revision, not surgical lock, and role presence gets role guidance", () => {
  const packet = packetFor("preseason_pilot");
  const prev = conversationDraft();
  const user = scriptPrompt.buildBlitzScriptUserPrompt(packet, [{ code: "critic_banter_quality", stage: "stage_b", detail: "reads like turns rattling off stats" }], prev);
  assert.doesNotMatch(user, /SURGICAL EDIT MODE/);
  assert.match(user, /CONVERSATION REVISION/);
  assert.match(user, /two real cohosts, Moe and Ice/);

  const role = scriptPrompt.buildBlitzScriptUserPrompt(packet, [{ code: "role_presence", stage: "stage_a", detail: "Role presence failed: Dev never appears." }], prev);
  assert.doesNotMatch(role, /SURGICAL EDIT MODE/);
  assert.match(role, /ROLE PRESENCE: make sure Moe and Ice both speak/);
  assert.equal(scriptPrompt.isSurgicalRevision([{ code: "role_presence", stage: "stage_a", detail: "x" }]), false);
  assert.equal(scriptPrompt.isSurgicalRevision([{ code: "anti_slop", stage: "stage_a", detail: "x" }]), true);
});

test("natural show open passes Stage A while buckle up, without further ado, and folks still fail", () => {
  const packet = packetFor("preseason_pilot");
  const open = 'Welcome to The Chaos Blitz Room. I\'m Big Moe, and I\'m alongside my cohost Dana "Ice" Reyes. Vinny joins us later for his segment, and Dev is in the booth. We\'ve got a great show today: we\'re getting into who is really the team to beat, the recruiting race, and Vinny\'s opening futures. Ice, where do you want to start?';
  const draft = conversationDraft();
  draft.turns[0].text = open;
  draft.turns[1].text = "Welcome to The Chaos Blitz Room, Moe. Glad to be here, we've got a great show for you today.";
  draft.turns[2].text = "So, welcome to The Chaos Blitz Room again, let us get into it. " + draft.turns[2].text;
  const res = qualityGate.runDeterministicQualityGate(draft, packet);
  assert.ok(!failureCodes(res).some((c) => c === "banned_generic_greeting" || c === "anti_slop" || c === "mid_episode_title_restatement"), JSON.stringify(res.failures));
  assert.equal(res.passed, true, JSON.stringify(res.failures));

  for (const bad of ["Buckle up, everybody.", "Without further ado, here is the board.", "Welcome back, folks.", "Welcome back to another exciting episode."]) {
    const d = conversationDraft();
    d.turns[0].text = bad + " " + d.turns[0].text;
    const r = qualityGate.runDeterministicQualityGate(d, packet);
    assert.ok(failureCodes(r).some((c) => c === "anti_slop" || c === "banned_generic_greeting"), bad + " should fail: " + JSON.stringify(r.failures));
  }
});

test("allowed xAI speech tags pass Stage A sparingly, are not counted as words, and are hidden from the display transcript", () => {
  const packet = packetFor("preseason_pilot");
  const base = conversationDraft();
  const baseWords = spokenWords(base);
  const draft = conversationDraft();
  draft.turns[3].text += " [laugh]";
  draft.turns[4].text += " [Chuckle]";
  draft.turns[8].text += " [sigh] [pause]";
  const res = qualityGate.runDeterministicQualityGate(draft, packet);
  assert.equal(res.passed, true, JSON.stringify(res.failures));
  assert.equal(spokenWords(draft), baseWords);
  const transcript = showNotes.formatTranscriptText(draft);
  assert.doesNotMatch(transcript, /\[(laugh|chuckle|sigh|pause)\]/i);

  const tooMany = conversationDraft();
  for (const i of [2, 3, 4, 6, 8]) tooMany.turns[i].text += " [laugh]";
  assert.ok(failureCodes(qualityGate.runDeterministicQualityGate(tooMany, packet)).includes("speech_tag_overuse"));
});

test("undocumented bracket or angle tags fail Stage A and are stripped before synthesis", () => {
  const packet = packetFor("preseason_pilot");
  for (const bad of ["[applause]", "[music]", "[long-pause]", "<whisper>secret</whisper>", "[laugh"]) {
    const d = conversationDraft();
    d.turns[3].text += " " + bad;
    const r = qualityGate.runDeterministicQualityGate(d, packet);
    assert.ok(failureCodes(r).includes("undocumented_speech_tag"), bad + ": " + JSON.stringify(r.failures));
  }
  const revision = scriptPrompt.buildBlitzScriptUserPrompt(packet, [{ code: "undocumented_speech_tag", stage: "stage_a", turnIndex: 3, speaker: "ice", detail: "bad tag" }], conversationDraft());
  assert.match(revision, /SURGICAL EDIT MODE/);
  assert.match(revision, /Only rewrite these offending turns: turn 3 \(ice\) \[undocumented_speech_tag\]/);
  const overuse = scriptPrompt.buildBlitzScriptUserPrompt(packet, [{ code: "speech_tag_overuse", stage: "stage_a", detail: "too many" }], conversationDraft());
  assert.match(overuse, /SPEECH TAGS: remove or replace every bracket or angle tag/);
  assert.doesNotMatch(overuse, /SURGICAL EDIT MODE/);

  assert.equal(speechTags.prepareTextForTts("Oh come on. [laugh] Not [applause] again <whisper>x</whisper>.", "xai"), "Oh come on. [laugh] Not again x.");
  assert.equal(speechTags.prepareTextForTts("Oh come on. [laugh] Not again.", "elevenlabs"), "Oh come on. Not again.");
  assert.equal(speechTags.prepareTextForTts("Wait [Chuckle] what?", "xai"), "Wait [chuckle] what?");
  assert.deepEqual(Array.from(speechTags.ALLOWED_SPEECH_TAGS), ["laugh", "chuckle", "sigh", "pause"]);
});

test("quality gate loop hands the previous draft to the next generation attempt", async () => {
  const packet = packetFor("preseason_pilot");
  const short = conversationDraft({ moe: 60, ice: 50, vinny: 20, dev: 10 });
  const seen = [];
  const result = await critic.runScriptWithQualityGate({
    packet,
    generateScript: async (attempt, priorFailures, previousScript) => {
      seen.push({ attempt, previousScript });
      return short;
    },
    callCritic: null,
  });
  assert.equal(result.passed, false);
  assert.equal(seen.length, 3);
  assert.equal(seen[0].previousScript, null);
  assert.ok(seen[1].previousScript);
});

test("v3: Vinny corner guidance bans odds laundry lists in outline and script prompts", () => {
  const packet = packetFor("preseason_pilot");
  const sys = scriptPrompt.buildBlitzScriptSystemPrompt(packet);
  assert.match(sys, /Vinny never dumps a list of odds or rattles off a string of numbers/);
  assert.match(sys, /never runs through several teams' futures odds and win totals back to back/);
  assert.match(sys, /picks just 2 or 3 sharp conversational angles/);
  assert.match(sys, /one under the radar team he actually likes, and one pick that goes against the crowd/);
  assert.match(sys, /only a few numbers at most, woven naturally into his opinions/);
  const outlineSys = scriptPrompt.buildBlitzOutlineSystemPrompt(packet);
  assert.match(outlineSys, /2 or 3 sharp conversational angles/);
  assert.match(outlineSys, /Never plan a list of odds or a run of several teams' numbers/);
  const fb = scriptPrompt.buildFallbackBlitzOutline(packet);
  assert.match(fb.vinnySegment, /2 or 3 sharp angles/);
  noDash(sys + outlineSys + fb.vinnySegment);
});

test("v3: Dev is only invoked for deep stats that settle a Moe and Ice disagreement, never surface facts", () => {
  const packet = packetFor("preseason_pilot");
  const sys = scriptPrompt.buildBlitzScriptSystemPrompt(packet);
  assert.match(sys, /Only bring Dev in for deeper, non obvious stats from the league packet that settle a specific claim or disagreement between Moe and Ice/);
  assert.match(sys, /passing defense, the roster talent gap, offense versus defense rating splits/);
  assert.match(sys, /Dev pull up the numbers|asking Dev to pull up the numbers/);
  assert.match(sys, /one host is explicitly proven right or wrong and gets roasted or vindicated/);
  assert.match(sys, /never ask Dev for obvious surface facts like who is number 1, who is rated highest, or basic standings/);
  assert.match(sys, /Give me a sec\.\.\. alright, yeah, got it right here/);
  const outlineSys = scriptPrompt.buildBlitzOutlineSystemPrompt(packet);
  assert.match(outlineSys, /deeper, non obvious stat from the packet/);
  assert.match(outlineSys, /never plan a Dev lookup for obvious surface facts like who is number 1/);
  for (const mode of ["preseason_pilot", "preseason", "regular", "postseason"]) {
    const fb = scriptPrompt.buildFallbackBlitzOutline(packetFor(mode));
    for (const m of fb.devLookupMoments) {
      assert.doesNotMatch(m, /rated highest|where each coach stands/i, mode + ": " + m);
    }
    assert.ok(fb.devLookupMoments.some((m) => /disagree|pushes back|settle/i.test(m)), mode + ": " + fb.devLookupMoments.join(" | "));
  }
});

test("v4: Vinny schtick, setup tease, and multi turn corner are in the bible, outline, and script prompts", () => {
  const vinny = bible.CHARACTER_BIBLE.vinny;
  assert.ok(vinny.recurringMannerisms.some((m) => /Signature schtick: in every single episode, tells one wild, off the wall, weirdly specific/.test(m)));
  assert.ok(vinny.recurringMannerisms.some((m) => /Never attributes fake quotes, endorsements, or anything defamatory/.test(m)));
  for (const mode of ["preseason_pilot", "regular"]) {
    const packet = packetFor(mode);
    const sys = scriptPrompt.buildBlitzScriptSystemPrompt(packet);
    assert.match(sys, /Vinny's schtick, required in every single episode:/);
    assert.match(sys, /never attribute fake quotes, endorsements, or anything defamatory to real people/);
    assert.match(sys, /when Moe or Ice welcome Vinny into his corner, one of them teases that a story is coming/);
    assert.match(sys, /genuine multi turn back and forth conversation of at least 3 to 5 turns across Vinny, Moe, and Ice, never a one turn monologue/);
    assert.match(sys, /picks just 2 or 3 sharp conversational angles|never runs through several teams' futures odds/);
    const outlineSys = scriptPrompt.buildBlitzOutlineSystemPrompt(packet);
    assert.match(outlineSys, /multi turn back and forth of at least 3 to 5 turns across Vinny, Moe, and Ice/);
    assert.match(outlineSys, /Vinny's signature schtick/);
    const fb = scriptPrompt.buildFallbackBlitzOutline(packet);
    assert.match(fb.vinnySegment, /at least 3 to 5 turns/);
    assert.match(fb.vinnySegment, /celebrity anecdote tied to his football point/);
    noDash(sys + outlineSys + fb.vinnySegment);
  }
});

test("v4: Dev lookup targets 1 for preseason_pilot, 1 to 2 otherwise, and follows the 4 beat arc", () => {
  const pilot = packetFor("preseason_pilot");
  assert.match(scriptPrompt.buildBlitzScriptSystemPrompt(pilot), /in preseason_pilot use exactly 1 really strong Dev lookup, and in every other mode use 1 to 2 strong Dev lookups/);
  assert.match(scriptPrompt.buildBlitzOutlineSystemPrompt(pilot), /Plan exactly 1 really strong Dev lookup/);
  assert.match(scriptPrompt.buildBlitzOutlineSystemPrompt(pilot), /"devLookupMoments": string\[\] \(1 item\)/);
  assert.match(scriptPrompt.buildBlitzOutlineSystemPrompt(packetFor("regular")), /Plan 1 to 2 strong Dev lookups/);
  assert.match(scriptPrompt.buildBlitzOutlineSystemPrompt(packetFor("regular")), /"devLookupMoments": string\[\] \(1 to 2 items\)/);
  const sys = scriptPrompt.buildBlitzScriptSystemPrompt(pilot);
  assert.match(sys, /beat 1, one host makes a specific, debatable claim without reciting the exact stat yet/);
  assert.match(sys, /beat 2, the other host pushes back/);
  assert.match(sys, /beat 3, Dev takes a beat in the booth and drops the specific non obvious stat/);
  assert.match(sys, /beat 4, in the very next turn one host is explicitly proven right or wrong/);
  assert.match(sys, /Never ask Dev to confirm a number or rank that a host already stated earlier in the episode/);
  for (const mode of ["preseason_pilot", "preseason", "regular", "postseason"]) {
    const fb = scriptPrompt.buildFallbackBlitzOutline(packetFor(mode));
    if (mode === "preseason_pilot") assert.equal(fb.devLookupMoments.length, 1, mode);
    else assert.ok(fb.devLookupMoments.length >= 1 && fb.devLookupMoments.length <= 2, mode);
    assert.ok(fb.devLookupMoments.every((m) => /Arc: the claim without the stat/.test(m)), mode);
  }
});

test("v4: prompt actively encourages 2 to 3 chuckle or laugh tags within the max 4 cap, and 0 tags still passes Stage A", () => {
  const packet = packetFor("preseason_pilot");
  const sys = scriptPrompt.buildBlitzScriptSystemPrompt(packet);
  assert.match(sys, /Actively place 2 to 3 natural, well placed \[chuckle\] or \[laugh\] tags/);
  assert.match(sys, /the setup tease before Vinny's corner or Vinny's off the wall celebrity anecdote, or around roasting whoever lost the Dev stat check/);
  assert.match(sys, /never more than 4 tags/);
  assert.match(scriptPrompt.buildBlitzOutlineSystemPrompt(packet), /Plan 2 to 3 natural \[chuckle\] or \[laugh\] moments/);
  const fb = scriptPrompt.buildFallbackBlitzOutline(packet);
  assert.ok(fb.laughMoments.length >= 2 && fb.laughMoments.length <= 3);
  assert.match(scriptPrompt.buildBlitzScriptUserPrompt(packet, undefined, null, fb), /Laugh moments \(place 2 to 3 natural \[chuckle\] or \[laugh\] tags\)/);
  const res = qualityGate.runDeterministicQualityGate(conversationDraft(), packet);
  assert.equal(res.passed, true, JSON.stringify(res.failures));
});

test("v4: spoken radio guidance contrasts robotic and real dialogue and bans prompt labels", () => {
  const sys = scriptPrompt.buildBlitzScriptSystemPrompt(packetFor("preseason_pilot"));
  assert.match(sys, /Write for the EAR, not the eye/);
  assert.match(sys, /BAD \(robotic AI, written for the eye\)/);
  assert.match(sys, /GOOD \(real spoken sports radio, written for the ear\)/);
  assert.match(sys, /Ninety-six! Who's touching that\?/);
  assert.match(sys, /Alright, Vinny's here, and I'm sure he's got a doozy of a story for us today/);
  assert.match(sys, /Call it the preseason preview or the kickoff show, never 'our preseason pilot'/);
  assert.match(sys, /playful ribbing aimed straight at the real coaches/);
  assert.doesNotMatch(sys, /->/);
  noDash(sys);

  for (const label of ["Bold take, Alabama is cooked.", "That's a sleeper value.", "That wraps our preseason pilot.", "The favorite I trust most.", "Interesting spot.", "Fade them relative to the total."]) {
    const d = conversationDraft();
    d.turns[3].text = label + " " + d.turns[3].text;
    const r = qualityGate.runDeterministicQualityGate(d, packetFor("preseason_pilot"));
    assert.ok(failureCodes(r).includes("anti_slop"), label + ": " + JSON.stringify(r.failures));
  }
  const meta = conversationDraft();
  meta.showNotes[0] = "Recap of the preseason pilot";
  assert.ok(failureCodes(qualityGate.runDeterministicQualityGate(meta, packetFor("preseason_pilot"))).includes("anti_slop"));
});

test("v4: preseason modes strip Elo from prompt context and fail Stage A on any Elo mention, while regular and postseason allow Elo", () => {
  for (const mode of ["preseason_pilot", "preseason"]) {
    const packet = packetFor(mode);
    const json = scriptPrompt.packetJsonForPrompt(packet);
    assert.doesNotMatch(json, /elo/i, mode + ": " + json);
    assert.match(json, /"ovr":88/);
    const sys = scriptPrompt.buildBlitzScriptSystemPrompt(packet);
    assert.equal((sys.match(/\belo\b/gi) || []).length, 1, mode + " system prompt should mention Elo only in the never mention Elo rule");
    assert.match(sys, /never mention Elo anywhere/);
    const outlineSys = scriptPrompt.buildBlitzOutlineSystemPrompt(packet);
    assert.equal((outlineSys.match(/\belo\b/gi) || []).length, 1, mode + " outline prompt should mention Elo only in the prohibition rule");
    assert.doesNotMatch(scriptPrompt.buildBlitzOutlineUserPrompt(packet), /elo/i);
    assert.doesNotMatch(JSON.stringify(scriptPrompt.buildFallbackBlitzOutline(packet)), /elo/i, mode + " fallback outline");
    const criticPrompt = critic.buildContinuityCriticPrompt(conversationDraft(), packet).systemPrompt;
    assert.doesNotMatch(criticPrompt.replace(/Preseason Elo rule:[^]*?allow Elo freely\./, ""), /elo versus ap/i);

    for (const where of ["turn", "note", "summary", "title"]) {
      const d = conversationDraft();
      if (where === "turn") d.turns[3].text += " The Elo says otherwise.";
      if (where === "note") d.showNotes[1] = "Elo check";
      if (where === "summary") d.summary = "Elo preview.";
      if (where === "title") d.title = "Elo Chaos";
      const r = qualityGate.runDeterministicQualityGate(d, packet);
      assert.ok(r.failures.some((f) => f.code === "preseason_elo_mention"), mode + " " + where + ": " + JSON.stringify(r.failures));
    }
    const fb = fallbackScript.buildFallbackBlitzScript(packet);
    assert.doesNotMatch(JSON.stringify(fb), /\belo\b/i, mode + " fallback script");
  }
  for (const mode of ["regular", "postseason"]) {
    const packet = packetFor(mode);
    assert.match(scriptPrompt.packetJsonForPrompt(packet), /"elo":1520/);
    assert.match(scriptPrompt.buildBlitzScriptSystemPrompt(packet), /Elo/);
    const d = conversationDraft();
    d.turns[3].text += " The Elo says otherwise.";
    const r = qualityGate.runDeterministicQualityGate(d, packet);
    assert.ok(!r.failures.some((f) => f.code === "preseason_elo_mention"), mode);
  }
});

test("v5: Vinny must tell a mandatory off the wall celebrity anecdote every episode, flat one liners are banned, and the setup tease replaces forced post razzing", () => {
  for (const mode of ["preseason_pilot", "preseason", "regular", "postseason"]) {
    const packet = packetFor(mode);
    const sys = scriptPrompt.buildBlitzScriptSystemPrompt(packet);
    assert.match(sys, /Vinny's schtick, required in every single episode/);
    assert.match(sys, /one wild, off the wall, weirdly specific, totally deadpan celebrity anecdote tied to his football point/);
    assert.match(sys, /Never use a flat lazy one liner like 'I was on the phone with Nick Saban last week' or 'I had dinner with X'/);
    assert.match(sys, /one of them teases that a story is coming, for example 'Alright, Vinny's here, and I'm sure he's got a doozy of a story for us today\.\.\.'/);
    assert.match(sys, /brief deadpan nod or chuckle only if it lands naturally\. Never force an awkward or nonsensical comeback/);
    assert.doesNotMatch(sys, /razz/i, mode + " script prompt still forces razzing");
    assert.doesNotMatch(sys, /Bill Murray at a steakhouse/);
    assert.match(sys, /bumped into Bill Murray at the dog park/);

    const outlineSys = scriptPrompt.buildBlitzOutlineSystemPrompt(packet);
    assert.match(outlineSys, /required every episode: one wild, off the wall, weirdly specific/);
    assert.match(outlineSys, /Plan Moe or Ice teasing in the setup when welcoming Vinny/);
    assert.match(outlineSys, /do not plan a forced comeback afterward/);
    assert.doesNotMatch(outlineSys, /razz/i);

    const fb = scriptPrompt.buildFallbackBlitzOutline(packet);
    assert.match(fb.vinnySegment, /tease in the setup/);
    assert.match(fb.vinnySegment, /never a flat one liner/);
    assert.doesNotMatch(fb.vinnySegment, /razz/i);
    noDash(sys + outlineSys + fb.vinnySegment);
  }
  const mannerism = bible.CHARACTER_BIBLE.vinny.recurringMannerisms.join(" ");
  assert.match(mannerism, /in every single episode/);
  assert.match(mannerism, /Never a flat lazy one liner/);
});
