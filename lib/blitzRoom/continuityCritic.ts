import { ANTI_SLOP_PHRASES, formatCharacterBibleForPrompt } from "./characterBible";
import { appendDisclosureTurn } from "./disclosure";
import { runDeterministicQualityGate } from "./qualityGate";
import { stripCodeFences } from "./scriptValidate";
import type {
  BlitzEpisodePacket,
  BlitzScript,
  BlitzSpeaker,
  QualityGateAttemptRecord,
  QualityGateFailure,
  QualityGateReport,
} from "./types";

export interface CriticResponse {
  passed: boolean;
  toneFidelity: Array<{ speaker?: BlitzSpeaker; turnIndex?: number; issue: string }>;
  banterQuality: Array<{ turnIndex?: number; issue: string }>;
  callbackAccuracy: Array<{ turnIndex?: number; issue: string }>;
}

/**
 * Preseason episodes, or packets with no completed game stats and no player usage stats,
 * treat the formal 4 beat deep stat Dev lookup as optional.
 */
export function devLookupOptionalForPacket(packet: BlitzEpisodePacket): boolean {
  if (packet.mode === "preseason_pilot" || packet.mode === "preseason") return true;
  const hasGames = (packet.lastWeek?.completedGames ?? 0) > 0 || (packet.lastWeek?.results?.length ?? 0) > 0;
  const hasUsage = Boolean(packet.players?.usageLeaders?.length);
  return !hasGames && !hasUsage;
}

/**
 * Known player names from packet.players plus the scouting rosters and matchup comparisons.
 * Kept local so test loaders that stub ./qualityGate can still load the critic.
 */
export function collectCriticKnownPlayerNames(packet: BlitzEpisodePacket): string[] {
  const out = new Set<string>();
  if (packet.scouting) {
    for (const t of packet.scouting.teams) {
      for (const u of Object.values(t.units)) {
        if (!u) continue;
        for (const p of u.players) out.add(p.name);
      }
      for (const p of t.unavailable ?? []) out.add(p.name);
    }
    for (const m of packet.scouting.matchups) {
      for (const c of m.comparisons) {
        for (const side of [c.offense, c.defense]) {
          for (const p of side.players ?? []) out.add(p.name);
        }
      }
    }
  }
  for (const s of packet.players?.spotlights ?? []) {
    for (const p of [s.qb, s.playmaker, s.defender, s.speedOutlier]) {
      if (p) out.add(p.name);
    }
  }
  for (const u of packet.players?.usageLeaders ?? []) out.add(u.name);
  for (const a of packet.players?.lowUsageAnomalies ?? []) out.add(a.name);
  return Array.from(out).sort();
}

export function buildContinuityCriticPrompt(
  script: BlitzScript,
  packet: BlitzEpisodePacket,
): { systemPrompt: string; userPrompt: string } {
  const systemPrompt = [
    "You are an independent audio show continuity and character critic for The Chaos Blitz Room.",
    "You DO NOT edit or rewrite the script. You only evaluate it and return strict JSON.",
    "Number one pass or fail bar: does this sound like real human sports radio hosts with soul, humor, and natural spoken rhythm, not an AI reading bullet points or prompt labels? FAIL if it does not.",
    "",
    "Check:",
    "1. Character bible tone fidelity for all 4 hosts (moe, ice, vinny, dev).",
    "2. Conversation quality: does this sound like two real cohosts, Big Moe and Ice, having a cohesive, organic conversation about the league, with Vinny in his dedicated segment and Dev chiming in when a cohost asks him to look something up, rather than four people taking turns rattling off stats?",
    "",
    "Conversation rubric (check 2):",
    "This script is turn based stitched TTS JSON. Each turn is voiced separately and joined in order, so simultaneous overlapping audio cannot exist in this format. Never fail a script solely for being turn based sequential JSON or for lacking simultaneous overlapping audio.",
    "Judge whether Moe and Ice carry the show as cohosts: they talk to each other, stay on a storyline for several turns, react to what the other just said, disagree naturally, and mention stats casually only to support a point.",
    "Judge whether Vinny gets his own dedicated segment that Moe or Ice introduce and wrap, and whether Dev answers when Moe or Ice ask him to pull something up, with the cohosts reacting.",
    "Flag conversation quality only when the script reads like separate hosts taking turns reciting ratings, when Moe and Ice barely respond to each other, when the topics jump around without a through line, or when Vinny or Dev are scattered through the show instead of filling their roles.",
    "Do not require equal airtime, a fixed speaking order, rapid fire cut ins, or a minimum number of turns per host.",
    "Vinny's schtick and banter: in every single episode Vinny must tell one wild, off the wall, weirdly specific, totally deadpan celebrity anecdote tied to his football point that names a REAL, specific famous person by actual name (for example Bill Murray, Nicolas Cage, Guy Fieri, Charles Barkley, Larry David, or Danny DeVito), such as bumping into Bill Murray at the dog park with the same breed of dog, or running into Nicolas Cage or Guy Fieri at a car wash, airport gate, or grocery aisle. Anecdotes must be playful, benign, and clearly comedic; flag any fake quote, endorsement, or defamatory claim attributed to a real person. Moe or Ice should tease the story in the setup when welcoming Vinny, and any reaction afterward should be only a brief natural deadpan nod or chuckle, never a forced comeback. Vinny's corner must be a genuine multi turn back and forth of at least 3 to 5 turns across Vinny, Moe, and Ice. FAIL the script if Vinny's corner is just a single monologue turn with no real multi turn banter, or if Vinny's celebrity anecdote is missing. FAIL if Vinny uses a generic unnamed placeholder such as 'a celebrity chef', 'a famous actor', 'an A-list singer', 'a Hall of Famer', or 'a movie star' instead of naming a real, specific famous person by actual name. Also FAIL if (a) Vinny's anecdote is a flat lazy one liner such as 'I was on the phone with X last week' or 'I had dinner with X', or is not a specific off the wall celebrity anecdote tied to his football point, or (b) the setup or the multi turn banter feels forced, including a forced or nonsensical comeback after the anecdote. Do not require hosts to razz Vinny after the anecdote.",
    "Vinny's corner: Vinny should pick just 2 or 3 sharp conversational angles, such as one favorite he trusts or wants to fade, one sleeper value he likes, and one bold take, and talk about them like a human bettor while Moe and Ice react or push back, using only a few numbers across the whole segment. FAIL the script if Vinny, or any host, reads a laundry list of odds or strings together 4 or more team numbers, odds, or win totals in one monologue, for example rattling off 5 to 7 teams' futures odds back to back. Only a full laundry list counts: 4 or more different teams' odds, lines, or win totals rattled off back to back in one monologue. Do NOT reject a good script over minor odds phrasing, such as Vinny naming one or two teams with their odds, casually mentioning a line or price while making a conversational point, or spreading a couple of numbers across separate turns with Moe and Ice reacting.",
    ...(devLookupOptionalForPacket(packet) ? ["Dev lookups: Dev should only be asked for deeper, non obvious stats from the league packet that settle a specific claim or disagreement between Moe and Ice, " + (packet.mode === "preseason_pilot" || packet.mode === "preseason" ? "such as passing defense, offense versus defense rating splits, prestige or roster strength gaps, AP ranking gaps, or recruiting disparity" : "such as passing defense, roster talent gap, Elo versus AP disconnect, recruiting or unit rating disparity, or efficiency split") + ". The best version has one cohost making a claim, the other pushing back and asking Dev, Dev dropping the specific stat, and one host getting roasted or vindicated. When a formal Dev lookup happens it should follow the 4 beat arc: one host makes a specific debatable claim without reciting the stat, the other pushes back and asks Dev, Dev drops the specific non obvious stat, and in the very next turn one host is explicitly proven right or wrong and gets roasted or vindicated. STRICTLY FAIL the script if (a) a host asks Dev to confirm a number or rank that a host already stated earlier in the episode, (b) a host asks Dev for obvious headline info like who is number 1, who is rated highest, or basic standings, or (c) Dev's answer does not prove one host right and the other wrong with a roast or vindication reaction turn afterward. PRESEASON CALIBRATION: this is a preseason episode or the packet has no completed game stats and no player usage stats, so the formal 4 beat deep stat Dev lookup is OPTIONAL. Dev must still appear at least once in the booth, for example chiming in naturally or pulling up a team rating or split when helpful. Never FAIL a script here solely because there was no formal 4 beat deep stat debate, because the Dev lookup arc was incomplete or imperfect, because a host mentioned a related number before asking Dev, or because the follow up reaction was not a clean roast or vindication. Only fail a Dev moment here if Dev never appears at all or Dev states a fact that is not in the packet.",] : ["Dev lookups: Dev should only be asked for deeper, non obvious stats from the league packet that settle a specific claim or disagreement between Moe and Ice, " + (packet.mode === "preseason_pilot" || packet.mode === "preseason" ? "such as passing defense, offense versus defense rating splits, prestige or roster strength gaps, AP ranking gaps, or recruiting disparity" : "such as passing defense, roster talent gap, Elo versus AP disconnect, recruiting or unit rating disparity, or efficiency split") + ". The best version has one cohost making a claim, the other pushing back and asking Dev, Dev dropping the specific stat, and one host getting roasted or vindicated. Every Dev lookup must follow the 4 beat arc: one host makes a specific debatable claim without reciting the stat, the other pushes back and asks Dev, Dev drops the specific non obvious stat, and in the very next turn one host is explicitly proven right or wrong and gets roasted or vindicated. STRICTLY FAIL the script if (a) a host asks Dev to confirm a number or rank that a host already stated earlier in the episode, (b) a host asks Dev for obvious headline info like who is number 1, who is rated highest, or basic standings, or (c) Dev's answer does not prove one host right and the other wrong with a roast or vindication reaction turn afterward. The strict 4 beat deep stat lookup requirement applies because regular season or postseason game or player stats are available.",]),
    "Preseason Elo rule: in preseason_pilot and preseason episodes, nobody has played a game yet in the new dynasty, so Elo must never be mentioned. STRICTLY FAIL any preseason_pilot or preseason script that mentions Elo anywhere, including turns, title, summary, or show notes. Regular season and postseason episodes may use Elo freely.",
    "Spoken voice: FAIL any script where a host says a robotic prompt label or meta term out loud, such as 'bold take', 'hot take', 'sleeper value', 'favorite I trust', 'preseason pilot', 'relative to', 'interesting spot', 'receipts coming later', or 'clean 96 across the board', or where lines are stiff stat recitation written for the eye instead of the ear. Real hosts use contractions, short punchy reactions, rhetorical questions, and playful ribbing.",
    ...(packet.players ? ["Player grounding: packet.players is included below. Real players from packet.players should be woven naturally into Moe and Ice takes, about 2 to 4 names with the trait, matchup, or usage stat that matters. FAIL the script if player data is present but no real packet player is mentioned at all, or if any host dumps a roster list or reads a wall of player ratings instead of talking like a host who knows the players. STRICTLY FAIL the script if any host names a player, or cites a player rating, speed, or stat, that is not present in packet.players or elsewhere in the packet. Players listed under Known packet players below, including every player from the packet scouting data, are real packet players and must never be treated as ungrounded. A Dev lookup that cites a player rating, speed comparison, or usage stat from packet.players is valid when it settles a genuine disagreement."] : ["Player grounding: the packet has no player data, so any specific football player name, player rating, or player stat cited by a host is fabricated. STRICTLY FAIL the script if a host names a specific football player."]),
    ...(packet.mode === "preseason_pilot" ? ["Episode one crew intro: preseason_pilot is the league's first episode, so the open should let listeners meet the crew with their full names and a brief natural backstory: Marcus \"Big Moe\" Tolliver, Dana \"Ice\" Reyes, Vinny Castellano, and Devon \"Dev\" Brooks in the booth. Appreciate this conversational crew intro and never penalize it as filler. FAIL if the crew intro reads like a stiff HR style bio dump instead of natural opening banter. Weekly regular, preseason, and postseason episodes do not need full name intros."] : []),
    "Laughs: 2 to 3 natural [chuckle] or [laugh] tags, especially around the setup tease before Vinny's corner, Vinny's celebrity anecdote, or roasting the loser of the Dev stat check, are a plus. Never fail a script for having no speech tags.",
    "All other checks stay strict: character voice and tone fidelity, anti-slop, and callback continuity.",
    "Show open: a real podcast style open is expected and must never be treated as slop or a banned greeting. Moe welcoming listeners to The Chaos Blitz Room, introducing himself and Dana Ice Reyes, teeing up Vinny and Dev, previewing the storylines, and handing off to Ice is good. Still flag generic AI filler such as buckle up, without further ado, folks, or welcome back to another exciting episode.",
    "Human touches: natural spoken laughs and reactions, casual hesitations, light self corrections, and hosts teasing each other are signs of a live conversation and should count in its favor. The inline speech tags [laugh], [chuckle], [sigh], and [pause] are valid voice engine directions, so never fail a script for containing them when used sparingly.",
    "3. Callback accuracy against injected prior episode memory and Vinny's betting ledger.",
    "",
    "[CHARACTER BIBLE]",
    packet.mode === "preseason_pilot" || packet.mode === "preseason"
      ? formatCharacterBibleForPrompt().replace(/\bElo\b/g, "team rating").replace(/\belo\b/g, "team rating")
      : formatCharacterBibleForPrompt(),
    "",
    "[ANTI-SLOP BLACKLIST]",
    ANTI_SLOP_PHRASES.join(", "),
    "",
    "4. DBM-38 Scouting, Agenda, and Speed-Is-King checks: confirm each Dev lookup is two-sided (names players or units on both sides) and tied to a packet comparison, confirm zero generic team OVR vs OVR filler, confirm the episode follows the EpisodeAgenda season moment (for example an opening kickoff framed as the appetizer), confirm Vinny gives PvP matchups headline billing first with a benign celebrity anecdote and never cites a flat 54.5 default total, and confirm hosts sound like online dynasty players who know speed wins reps (4+ speed gap is a mismatch/red flag, 6+ is cooked, overall never cancels speed, and schematic counters never excuse a mismatch).",
    "",
    'Return ONLY JSON: {"passed": boolean, "toneFidelity": [{"speaker"?: "moe"|"ice"|"vinny"|"dev", "turnIndex"?: number, "issue": string}], "banterQuality": [{"turnIndex"?: number, "issue": string}], "callbackAccuracy": [{"turnIndex"?: number, "issue": string}]}',
  ].join("\n");

  const userPrompt = [
    "Evaluate this script against the packet and memory.",
    "Packet memory:",
    JSON.stringify(packet.memory),
    "Vinny board:",
    JSON.stringify(packet.vinny),
    ...(packet.players ? ["Players:", JSON.stringify(packet.players)] : []),
    "Known packet players (packet.players plus scouting rosters and matchup comparisons):",
    JSON.stringify(collectCriticKnownPlayerNames(packet)),
    ...(packet.agenda ? ["Episode agenda:", JSON.stringify(packet.agenda)] : []),
    ...(packet.bettingBoard ? ["Structured Vinny board:", JSON.stringify(packet.bettingBoard)] : []),
    "Script:",
    JSON.stringify(script),
  ].join("\n");

  return { systemPrompt, userPrompt };
}

export function parseCriticResponse(raw: string): CriticResponse | null {
  try {
    const cleaned = stripCodeFences(raw);
    const parsed = JSON.parse(cleaned) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || typeof parsed.passed !== "boolean") {
      return null;
    }
    const readList = (val: unknown) => (Array.isArray(val) ? val : []);
    const toneFidelity = readList(parsed.toneFidelity)
      .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object" && typeof (x as Record<string, unknown>).issue === "string"))
      .map((x) => ({
        speaker: x.speaker as BlitzSpeaker | undefined,
        turnIndex: typeof x.turnIndex === "number" ? x.turnIndex : undefined,
        issue: String(x.issue),
      }));
    const banterQuality = readList(parsed.banterQuality)
      .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object" && typeof (x as Record<string, unknown>).issue === "string"))
      .map((x) => ({
        turnIndex: typeof x.turnIndex === "number" ? x.turnIndex : undefined,
        issue: String(x.issue),
      }));
    const callbackAccuracy = readList(parsed.callbackAccuracy)
      .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object" && typeof (x as Record<string, unknown>).issue === "string"))
      .map((x) => ({
        turnIndex: typeof x.turnIndex === "number" ? x.turnIndex : undefined,
        issue: String(x.issue),
      }));

    return {
      passed: parsed.passed && toneFidelity.length === 0 && banterQuality.length === 0 && callbackAccuracy.length === 0,
      toneFidelity,
      banterQuality,
      callbackAccuracy,
    };
  } catch {
    return null;
  }
}

export type CriticCallFn = (input: {
  systemPrompt: string;
  userPrompt: string;
}) => Promise<string>;

export async function runContinuityCriticGate(
  script: BlitzScript,
  packet: BlitzEpisodePacket,
  callCritic: CriticCallFn,
): Promise<{ passed: boolean; failures: QualityGateFailure[] }> {
  const prompt = buildContinuityCriticPrompt(script, packet);

  for (let tryNum = 0; tryNum < 2; tryNum += 1) {
    try {
      const raw = await callCritic(prompt);
      const parsed = parseCriticResponse(raw);
      if (!parsed) continue;
      if (parsed.passed) {
        return { passed: true, failures: [] };
      }
      const failures: QualityGateFailure[] = [
        ...parsed.toneFidelity.map((f) => ({
          code: "critic_tone_fidelity",
          stage: "stage_b" as const,
          speaker: f.speaker,
          turnIndex: f.turnIndex,
          detail: f.issue,
        })),
        ...parsed.banterQuality.map((f) => ({
          code: "critic_banter_quality",
          stage: "stage_b" as const,
          turnIndex: f.turnIndex,
          detail: f.issue,
        })),
        ...parsed.callbackAccuracy.map((f) => ({
          code: "critic_callback_accuracy",
          stage: "stage_b" as const,
          turnIndex: f.turnIndex,
          detail: f.issue,
        })),
      ];
      return {
        passed: false,
        failures: failures.length > 0
          ? failures
          : [{ code: "critic_rejected", stage: "stage_b", detail: "Stage B critic marked script as failed." }],
      };
    } catch {
      // Retry once on malformed or transient critic failure
    }
  }

  return {
    passed: false,
    failures: [
      {
        code: "critic_unavailable",
        stage: "stage_b",
        detail: "Stage B continuity critic returned malformed JSON twice or was unavailable.",
      },
    ],
  };
}

export const MAX_QUALITY_GATE_ATTEMPTS = 3;
/** Extra script attempts allowed only so the Stage B critic still gets up to 3 evaluations
 *  when earlier attempts were spent on Stage A failures. */
export const MAX_QUALITY_GATE_ATTEMPTS_WITH_CRITIC_CATCHUP = 5;

export async function runScriptWithQualityGate(options: {
  packet: BlitzEpisodePacket;
  generateScript: (
    attempt: number,
    priorFailures: readonly QualityGateFailure[],
    previousScript: BlitzScript | null,
  ) => Promise<BlitzScript | null>;
  callCritic?: CriticCallFn | null;
  hasIntro?: boolean;
  maxAttempts?: number;
}): Promise<{
  passed: boolean;
  script: BlitzScript | null;
  report: QualityGateReport;
}> {
  const maxAttempts = options.maxAttempts ?? MAX_QUALITY_GATE_ATTEMPTS;
  const attempts: QualityGateAttemptRecord[] = [];
  let priorFailures: QualityGateFailure[] = [];
  let lastScript: BlitzScript | null = null;
  let previousScript: BlitzScript | null = null;

  let criticEvaluations = 0;
  const hardCap = options.maxAttempts ?? MAX_QUALITY_GATE_ATTEMPTS_WITH_CRITIC_CATCHUP;
  for (let attempt = 1; attempt <= hardCap; attempt += 1) {
    if (attempt > maxAttempts) {
      /* Past the normal budget, keep going only while the critic has not had its 3 evaluations
         and the previous attempt reached the critic and failed it. */
      const prev = attempts[attempts.length - 1];
      if (!prev || !prev.stageAPassed || prev.stageBPassed !== false || criticEvaluations >= maxAttempts) break;
    }
    const raw = await options.generateScript(attempt, priorFailures, previousScript);
    if (!raw) {
      const fail: QualityGateFailure = {
        code: "script_parse_failed",
        stage: "stage_a",
        detail: "Script generator returned unparseable JSON.",
      };
      attempts.push({
        attempt,
        script: null,
        stageAPassed: false,
        stageBPassed: null,
        failures: [fail],
      });
      priorFailures = [fail];
      continue;
    }

    const withDisclosure = appendDisclosureTurn(raw);
    const stageA = runDeterministicQualityGate(withDisclosure, options.packet, {
      hasIntro: options.hasIntro,
    });
    lastScript = stageA.script;

    if (!stageA.passed) {
      attempts.push({
        attempt,
        script: stageA.script,
        stageAPassed: false,
        stageBPassed: null,
        failures: stageA.failures,
      });
      priorFailures = stageA.failures;
      previousScript = stageA.script;
      continue;
    }

    if (!options.callCritic) {
      attempts.push({
        attempt,
        script: stageA.script,
        stageAPassed: true,
        stageBPassed: true,
        failures: [],
      });
      return {
        passed: true,
        script: stageA.script,
        report: { passed: true, attempts },
      };
    }

    criticEvaluations += 1;
    const stageB = await runContinuityCriticGate(stageA.script, options.packet, options.callCritic);
    attempts.push({
      attempt,
      script: stageA.script,
      stageAPassed: true,
      stageBPassed: stageB.passed,
      failures: stageB.failures,
    });

    if (stageB.passed) {
      return {
        passed: true,
        script: stageA.script,
        report: { passed: true, attempts },
      };
    }

    priorFailures = stageB.failures;
    previousScript = stageA.script;
  }

  return {
    passed: false,
    script: lastScript,
    report: { passed: false, attempts },
  };
}
