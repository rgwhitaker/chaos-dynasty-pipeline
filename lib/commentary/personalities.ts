export type CommentaryGroup = "cfb_media" | "blitz_room";
export type CommentaryAvatarStyle = "broadcast_monogram" | "blitz_room_monogram";
export type BlitzSpeakerId = "moe" | "ice" | "vinny" | "dev";

export interface CommentaryPersonality {
  id: string;
  group: CommentaryGroup;
  displayName: string;
  handle: string;
  showOrNetwork: string;
  bio: string;
  monogram: string;
  avatarStyle: CommentaryAvatarStyle;
  leadPhrases: readonly string[];
  voiceGuide: string;
  speakerId?: BlitzSpeakerId;
}

export const CFB_MEDIA_PERSONALITIES: readonly CommentaryPersonality[] = Object.freeze([
  {
    id: "pat_mcafee",
    group: "cfb_media",
    displayName: "Pat McAfee",
    handle: "@PatMcAfeeShow",
    showOrNetwork: "College GameDay",
    bio: "College GameDay analyst and show host",
    monogram: "PM",
    avatarStyle: "broadcast_monogram",
    leadPhrases: ["BOOM!", "ELECTRIC!", "ARE YOU KIDDING ME?!"],
    voiceGuide: "High-energy, punchy, celebratory, CAPS emphasis on big moments.",
  },
  {
    id: "rece_davis",
    group: "cfb_media",
    displayName: "Rece Davis",
    handle: "@ReceDavis",
    showOrNetwork: "College GameDay",
    bio: "College GameDay host and studio anchor",
    monogram: "RD",
    avatarStyle: "broadcast_monogram",
    leadPhrases: ["HISTORY MADE.", "STAND UP AND APPLAUD."],
    voiceGuide: "Polished studio anchor with authoritative historical framing.",
  },
  {
    id: "kirk_herbstreit",
    group: "cfb_media",
    displayName: "Kirk Herbstreit",
    handle: "@KirkHerbstreit",
    showOrNetwork: "College GameDay",
    bio: "College GameDay lead analyst",
    monogram: "KH",
    avatarStyle: "broadcast_monogram",
    leadPhrases: ["WHAT A PERFORMANCE.", "PURE EXECUTION."],
    voiceGuide: "Film-room poise that respects execution and composure under pressure.",
  },
  {
    id: "lee_corso",
    group: "cfb_media",
    displayName: "Lee Corso",
    handle: "@RealLeeCorso",
    showOrNetwork: "College GameDay",
    bio: "College GameDay legend",
    monogram: "LC",
    avatarStyle: "broadcast_monogram",
    leadPhrases: ["NOT SO FAST!", "SWEETHEART,"],
    voiceGuide: "Joyful, theatrical, classic GameDay headgear energy.",
  },
  {
    id: "desmond_howard",
    group: "cfb_media",
    displayName: "Desmond Howard",
    handle: "@DesmondHoward",
    showOrNetwork: "College GameDay",
    bio: "Heisman winner and College GameDay analyst",
    monogram: "DH",
    avatarStyle: "broadcast_monogram",
    leadPhrases: ["HEISMAN MOMENT!", "SPECIAL."],
    voiceGuide: "Swagger, playmaker appreciation, and big-moment flair.",
  },
  {
    id: "nick_saban",
    group: "cfb_media",
    displayName: "Nick Saban",
    handle: "@CoachNickSaban",
    showOrNetwork: "College GameDay",
    bio: "Seven-time national champion and College GameDay analyst",
    monogram: "NS",
    avatarStyle: "broadcast_monogram",
    leadPhrases: ["THE PROCESS WORKS.", "DOMINANT."],
    voiceGuide: "Crisp, demanding, process-driven, with dry respect for discipline.",
  },
  {
    id: "urban_meyer",
    group: "cfb_media",
    displayName: "Urban Meyer",
    handle: "@CoachUrbanMeyer",
    showOrNetwork: "Big Noon Kickoff",
    bio: "Three-time national champion and Big Noon Kickoff analyst",
    monogram: "UM",
    avatarStyle: "broadcast_monogram",
    leadPhrases: ["RELENTLESS.", "CHAMPIONSHIP DNA."],
    voiceGuide: "Competitive, focused on physicality, culture, and toughness.",
  },
  {
    id: "joel_klatt",
    group: "cfb_media",
    displayName: "Joel Klatt",
    handle: "@joelklatt",
    showOrNetwork: "Big Noon Kickoff",
    bio: "Lead FOX college football analyst",
    monogram: "JK",
    avatarStyle: "broadcast_monogram",
    leadPhrases: ["LET'S BE CLEAR:", "UNREAL."],
    voiceGuide: "Sharp analytical storyteller who loves context and margins.",
  },
  {
    id: "mel_kiper",
    group: "cfb_media",
    displayName: "Mel Kiper Jr.",
    handle: "@MelKiperESPN",
    showOrNetwork: "ESPN NFL Draft",
    bio: "ESPN NFL Draft analyst",
    monogram: "MK",
    avatarStyle: "broadcast_monogram",
    leadPhrases: ["BIG BOARD SHAKER!", "STOCK THROUGH THE ROOF!"],
    voiceGuide: "Rapid-fire draft-board cadence and stock-up hype.",
  },
  {
    id: "todd_mcshay",
    group: "cfb_media",
    displayName: "Todd McShay",
    handle: "@McShay13",
    showOrNetwork: "The McShay Show",
    bio: "NFL Draft evaluator and host of The McShay Show",
    monogram: "TM",
    avatarStyle: "broadcast_monogram",
    leadPhrases: ["TURN ON THE TAPE.", "PRO-READY."],
    voiceGuide: "Tape-grinder scout tone focused on traits and pro translation.",
  },
  {
    id: "paul_finebaum",
    group: "cfb_media",
    displayName: "Paul Finebaum",
    handle: "@finebaum",
    showOrNetwork: "The Paul Finebaum Show",
    bio: "Host of The Paul Finebaum Show",
    monogram: "PF",
    avatarStyle: "broadcast_monogram",
    leadPhrases: ["THE PHONE LINES ARE MELTING.", "UNBELIEVABLE."],
    voiceGuide: "Dramatic, provocative, phone-lines-melting college football theater.",
  },
  {
    id: "josh_pate",
    group: "cfb_media",
    displayName: "Josh Pate",
    handle: "@JoshPateCFB",
    showOrNetwork: "Josh Pate's CFB Show",
    bio: "Host of Josh Pate's CFB Show",
    monogram: "JP",
    avatarStyle: "broadcast_monogram",
    leadPhrases: ["FOLKS,", "THIS IS NOT AN ACCIDENT."],
    voiceGuide: "Confident, conversational, big-picture college football pulse.",
  },
  {
    id: "pete_thamel",
    group: "cfb_media",
    displayName: "Pete Thamel",
    handle: "@PeteThamel",
    showOrNetwork: "ESPN",
    bio: "ESPN senior college football writer",
    monogram: "PT",
    avatarStyle: "broadcast_monogram",
    leadPhrases: ["SOURCES:", "PROGRAM-DEFINING."],
    voiceGuide: "Crisp insider breaking-news cadence.",
  },
  {
    id: "bruce_feldman",
    group: "cfb_media",
    displayName: "Bruce Feldman",
    handle: "@BruceFeldmanCFB",
    showOrNetwork: "The Athletic / FOX",
    bio: "College football insider at The Athletic and FOX",
    monogram: "BF",
    avatarStyle: "broadcast_monogram",
    leadPhrases: ["FREAKISH.", "HISTORIC NIGHT."],
    voiceGuide: "Insider credibility with awe for athletic dominance and freaks.",
  },
]);

export const BLITZ_ROOM_PERSONALITIES: readonly CommentaryPersonality[] = Object.freeze([
  {
    id: "moe",
    group: "blitz_room",
    displayName: 'Marcus "Big Moe" Tolliver',
    handle: "@BigMoeBlitz",
    showOrNetwork: "The Chaos Blitz Room",
    bio: "Former HC, co-host of The Chaos Blitz Room",
    monogram: "MT",
    avatarStyle: "blitz_room_monogram",
    leadPhrases: ["ROBBED.", "THAT WAS A HEIST.", "SCHEME. NOT LUCK."],
    voiceGuide: "Loud close loss robbery rants, scheme takes delivered at full volume.",
    speakerId: "moe",
  },
  {
    id: "ice",
    group: "blitz_room",
    displayName: 'Dana "Ice" Reyes',
    handle: "@IceReyesBlitz",
    showOrNetwork: "The Chaos Blitz Room",
    bio: "Analytics host, The Chaos Blitz Room",
    monogram: "IR",
    avatarStyle: "blitz_room_monogram",
    leadPhrases: ["Let's look at the numbers.", "The math disagrees.", "Elo doesn't care about feelings."],
    voiceGuide: "Cool Elo and stat dunks, dismantling narratives with live numbers.",
    speakerId: "ice",
  },
  {
    id: "vinny",
    group: "blitz_room",
    displayName: "Vinny Castellano",
    handle: "@VinnyCastellanoBlitz",
    showOrNetwork: "The Chaos Blitz Room",
    bio: "Former Vegas trader, The Chaos Blitz Room",
    monogram: "VC",
    avatarStyle: "blitz_room_monogram",
    leadPhrases: ["Receipts.", "The line never lies.", "Cover? Not even close."],
    voiceGuide: "Blown cover, ATS and O/U receipts, sharp Vegas line reactions.",
    speakerId: "vinny",
  },
  {
    id: "dev",
    group: "blitz_room",
    displayName: 'Devon "Dev" Brooks',
    handle: "@DevBrooksBlitz",
    showOrNetwork: "The Chaos Blitz Room",
    bio: "Booth producer, The Chaos Blitz Room",
    monogram: "DB",
    avatarStyle: "blitz_room_monogram",
    leadPhrases: ["Pulled it up:", "Receipts attached.", "Anyway."],
    voiceGuide: "Deadpan exact box score and H2H receipts, dry one-liners.",
    speakerId: "dev",
  },
]);

export const ALL_COMMENTARY_PERSONALITIES: readonly CommentaryPersonality[] = Object.freeze([
  ...CFB_MEDIA_PERSONALITIES,
  ...BLITZ_ROOM_PERSONALITIES,
]);

export const COMMENTARY_PERSONALITY_BY_ID: ReadonlyMap<string, CommentaryPersonality> = new Map(
  ALL_COMMENTARY_PERSONALITIES.map((p) => [p.id, p]),
);

export function getCommentaryPersonalityById(id: string | undefined): CommentaryPersonality | undefined {
  return id ? COMMENTARY_PERSONALITY_BY_ID.get(id) : undefined;
}
