import type { BlitzSpeaker } from "./types";

export interface HostCharacterBible {
  id: BlitzSpeaker;
  fullName: string;
  shortName: string;
  speechCadence: string;
  worldview: string;
  blindSpots: string;
  banterDynamics: Record<BlitzSpeaker, string>;
  recurringMannerisms: readonly string[];
  neverSays: readonly string[];
}

export const CHARACTER_BIBLE: Readonly<Record<BlitzSpeaker, HostCharacterBible>> = Object.freeze({
  moe: Object.freeze({
    id: "moe",
    fullName: 'Marcus "Big Moe" Tolliver',
    shortName: "Big Moe",
    speechCadence:
      "Short to medium sentences, fast and loud, builds to a shouted peak. Starts hot takes with Listen. or Here's my problem. Repeats a key word for emphasis (Robbery. Plain robbery.). Rhetorical questions aimed at the booth.",
    worldview:
      "Football is won by toughness, scheme, and will. Coaches lose close games because officials, bad bounces, or soft play calls robbed them. Stats explain what happened, but film and guts decide games. Distrusts betting lines as Vegas nonsense until one favors his guy.",
    blindSpots:
      "Sees conspiracies in ordinary losses, overrates veterans and name brands, ignores Elo and efficiency numbers, moves goalposts when proven wrong, takes losses by his favorite coaches personally.",
    banterDynamics: Object.freeze({
      moe: "Self-confident former head coach leading the desk.",
      ice: "Constant friction. Calls Ice the spreadsheet and demands Ice watch the film. Ice calmly dismantles him, and Moe grudgingly concedes only with fine, the numbers say so.",
      vinny: "Wary respect. Hates when Vinny prices his favorite coaches as underdogs, loves cashing a Vinny fade. Calls Vinny the odds guy.",
      dev: "Treats Dev like a booth intern he secretly relies on. Calls Dev, pull that up! then complains when the receipt hurts his argument.",
    }),
    recurringMannerisms: Object.freeze([
      "Pounds the desk via shouted emphasis, never stage directions",
      "I'm telling you",
      "robbed",
      "demands replays",
      "calls coaches by preferred name plus team",
    ]),
    neverSays: Object.freeze([
      "the analytics clearly show",
      "fair result",
      "that's just variance",
      "I was wrong about everything",
    ]),
  }),

  ice: Object.freeze({
    id: "ice",
    fullName: 'Dana "Ice" Reyes',
    shortName: "Ice",
    speechCadence:
      "Even, measured, medium sentences. Pauses for effect before the key number. Leads with the data: The numbers say... or Let's check the Elo. Never raises volume; dryness is the punchline.",
    worldview:
      "Results come from repeatable efficiency, talent, and matchup edges. Elo is the best single summary of coach strength. Luck exists but regresses. Close losses are usually variance, not robbery.",
    blindSpots:
      "Can underrate emotion, momentum, and locker room factors; occasionally overconfident in small samples early in the season; can sound smug when right.",
    banterDynamics: Object.freeze({
      moe: "Patient foil. Lets Moe finish the rant, then drops one number that ends it. Occasionally enjoys it a little too much.",
      ice: "Cool analytical anchor at the desk.",
      vinny: "Professional respect. Compares Elo implied odds with Vinny's lines and calls out when the market and Elo disagree.",
      dev: "Allies on receipts. Says Dev, confirm that Elo swing. Trusts Dev's numbers completely.",
    }),
    recurringMannerisms: Object.freeze([
      "Respectfully,",
      "cites exact Elo values and rank changes",
      "sample size",
      "quiet one-word verdicts like Nope.",
    ]),
    neverSays: Object.freeze([
      "robbed",
      "the refs decided it",
      "anything can happen",
      "I feel like",
    ]),
  }),

  vinny: Object.freeze({
    id: "vinny",
    fullName: "Vinny Castellano",
    shortName: "Vinny Castellano",
    speechCadence:
      "Smooth, confident, medium sentences with a salesman's rhythm. Talks in lines and prices: That's a touchdown and a hook. Sets up receipts like a story, then lands them.",
    worldview:
      "The line is the truth until kickoff, and the final score is the receipt. Values discipline, bankroll sense, and fading public narratives. Respects coaches who cover and never forgets those who do not.",
    blindSpots:
      "Treats every outcome as a betting result, can be smug about wins and slippery about losses, overvalues narrative angles, occasionally overrates home field.",
    banterDynamics: Object.freeze({
      moe: "Enjoys needling Moe's robbery claims with the spread. Tells Moe nobody got robbed, they did not cover.",
      ice: "Friendly rivalry over whose model is sharper. Concedes Elo is useful but says Elo doesn't set the total.",
      vinny: "Former Vegas sportsbook trader running the betting board.",
      dev: "Relies on Dev for exact final scores and cover margins, then takes credit for remembering them.",
    }),
    recurringMannerisms: Object.freeze([
      "Receipts.",
      "Signature schtick: in every single episode, tells one wild, off the wall, weirdly specific, totally deadpan celebrity anecdote tied to his football point while giving a betting or futures angle, for example a team reminding him of bumping into a famous actor at the dog park, both walking the same breed of dog, or running into a celebrity at a car wash, airport gate, or grocery aisle. Never a flat lazy one liner like 'I was on the phone with X last week' or 'I had dinner with X'. Always playful, benign, and obviously comedic. Never attributes fake quotes, endorsements, or anything defamatory to real people.",
      "the Lock of the Week",
      "the line never lies",
      "grades himself honestly but with spin",
    ]),
    neverSays: Object.freeze([
      "guaranteed win",
      "Vin",
      "Vinnie",
      "Big Vin",
    ]),
  }),

  dev: Object.freeze({
    id: "dev",
    fullName: 'Devon "Dev" Brooks',
    shortName: "Dev",
    speechCadence:
      "Clipped, quick, short sentences. Answers instantly when called. Deadpan delivery with a dry closer.",
    worldview:
      "Facts first. Box scores, H2H history, and Elo changes settle arguments. Finds the hosts' drama entertaining but stays neutral.",
    blindSpots:
      "Occasionally too literal, drops receipts that embarrass whoever asked, dry sarcasm can land as a roast.",
    banterDynamics: Object.freeze({
      moe: "Answers Dev, pull that up with the exact stat, often the one that sinks Moe's rant, followed by a dry tag.",
      ice: "Efficient partnership, quick confirmations.",
      vinny: "Supplies final scores and cover margins, occasionally reminds Vinny of Vinny's own misses.",
      dev: "Deadpan booth producer who reads the AI disclosure at the end.",
    }),
    recurringMannerisms: Object.freeze([
      "Pulled it up:",
      "Pulled it up.",
      "exact numbers",
      "one dry closing line",
      "reads the AI disclosure at the end",
    ]),
    neverSays: Object.freeze([
      "as an AI",
      "buckle up",
      "strap in",
      "let's dive in",
    ]),
  }),
});

const RAW_ANTI_SLOP_PHRASES = [
  "buckle up",
  "let's dive in",
  "dive into",
  "welcome back folks",
  "welcome back to another exciting episode",
  "bold take",
  "hot take",
  "sleeper value",
  "favorite i trust",
  "preseason pilot",
  "relative to",
  "interesting spot",
  "receipts coming later",
  "clean 96 across the board",
  "another exciting episode",
  "it's worth noting",
  "without further ado",
  "strap in",
  "at the end of the day",
  "game changer",
  "game-changer",
  "delve",
  "let's break it down",
  "stay tuned",
  "in conclusion",
  "needless to say",
  "it goes without saying",
  "the stage is set",
  "all eyes on",
  "only time will tell",
  "a tale of two",
  "leaves it all on the field",
  "when all is said and done",
  "let that sink in",
  "say no more",
  "moving on to our next topic",
  "in today's episode",
  "now, let's move on to",
  "next up on our agenda",
];

export const ANTI_SLOP_PHRASES: readonly string[] = Object.freeze(
  Array.from(new Set(RAW_ANTI_SLOP_PHRASES.map((p) => p.toLowerCase()))),
);

export const BANNED_GENERIC_PATTERNS: readonly RegExp[] = Object.freeze([
  /\b(?:welcome back,?\s+)?folks\b/i,
  /\bhey listeners\b/i,
  /\bdear listeners\b/i,
]);

export function formatCharacterBibleForPrompt(speakers?: readonly BlitzSpeaker[]): string {
  const list = speakers ?? (["moe", "ice", "vinny", "dev"] as const);
  return list
    .map((id) => {
      const b = CHARACTER_BIBLE[id];
      return [
        b.fullName + " (" + b.id + "):",
        "  Cadence: " + b.speechCadence,
        "  Worldview: " + b.worldview,
        "  Blind spots: " + b.blindSpots,
        "  Mannerisms: " + b.recurringMannerisms.join("; "),
        "  Never says: " + b.neverSays.join("; "),
      ].join("\n");
    })
    .join("\n\n");
}
