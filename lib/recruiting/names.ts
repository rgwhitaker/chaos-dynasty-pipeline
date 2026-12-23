/**
 * Pure school-name normalization and alias matching for recruiting data.
 * Intentionally has zero imports from `bot/` or I/O so `lib/recruiting/`
 * remains completely pure and reusable across features.
 */

export function normalizeSchoolName(value: string): string {
  const cleaned = value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/&/g, " and ")
    .replace(/['\u2019.,]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  if (!cleaned) return "";
  const tokens = cleaned.split(/\s+/);
  if (tokens[tokens.length - 1] === "st") {
    tokens[tokens.length - 1] = "state";
  }
  return tokens.join("-");
}

const SCHOOL_ALIASES: Record<string, string> = {
  // Miami disambiguation
  miami: "miami-fl",
  "miami-fl": "miami-fl",
  "miami-florida": "miami-fl",
  "miami-hurricanes": "miami-fl",
  "the-u": "miami-fl",
  "miami-oh": "miami-oh",
  "miami-ohio": "miami-oh",
  miamioh: "miami-oh",
  "miami-redhawks": "miami-oh",
  // Common abbreviations and alternates
  "ole-miss": "ole-miss",
  mississippi: "ole-miss",
  "ole-miss-rebels": "ole-miss",
  pitt: "pittsburgh",
  pittsburgh: "pittsburgh",
  "nc-state": "nc-state",
  "north-carolina-state": "nc-state",
  "app-state": "appalachian-state",
  "appalachian-state": "appalachian-state",
  ulm: "ul-monroe",
  "louisiana-monroe": "ul-monroe",
  "ul-monroe": "ul-monroe",
  louisiana: "louisiana",
  "louisiana-lafayette": "louisiana",
  "ul-lafayette": "louisiana",
  ull: "louisiana",
  usf: "south-florida",
  "south-florida": "south-florida",
  fau: "florida-atlantic",
  "florida-atlantic": "florida-atlantic",
  fiu: "fiu",
  "florida-international": "fiu",
  "southern-miss": "southern-miss",
  "southern-mississippi": "southern-miss",
  "middle-tennessee": "middle-tennessee",
  "middle-tennessee-state": "middle-tennessee",
  mtsu: "middle-tennessee",
  cal: "california",
  california: "california",
  "uc-berkeley": "california",
  hawaii: "hawaii",
  "hawai-i": "hawaii",
  connecticut: "uconn",
  uconn: "uconn",
  massachusetts: "umass",
  umass: "umass",
  "texas-am": "texas-am",
  "texas-a-and-m": "texas-am",
  tamu: "texas-am",
  "sam-houston": "sam-houston",
  "sam-houston-state": "sam-houston",
  "boston-college": "boston-college",
  bc: "boston-college",
  "florida-state": "florida-state",
  fsu: "florida-state",
  "georgia-tech": "georgia-tech",
  gt: "georgia-tech",
  "virginia-tech": "virginia-tech",
  vt: "virginia-tech",
  "penn-state": "penn-state",
  psu: "penn-state",
  "western-kentucky": "western-kentucky",
  wku: "western-kentucky",
  "ohio-state": "ohio-state",
  "ohio-state-buckeyes": "ohio-state",
  osu: "ohio-state",
  "oklahoma-state": "oklahoma-state",
  "oregon-state": "oregon-state",
  "michigan-state": "michigan-state",
  "washington-state": "washington-state",
  "florida-gators": "florida",
  "texas-longhorns": "texas",
  "texas-tech": "texas-tech",
  "lsu-tigers": "lsu",
  "usc-trojans": "usc",
  "ucla-bruins": "ucla",
  "notre-dame": "notre-dame",
  nd: "notre-dame",
  "san-jose-state": "san-jose-state",
  sjsu: "san-jose-state",
  "san-diego-state": "san-diego-state",
  sdsu: "san-diego-state",
  "fresno-state": "fresno-state",
  "boise-state": "boise-state",
  "colorado-state": "colorado-state",
  "utah-state": "utah-state",
  "new-mexico-state": "new-mexico-state",
  "georgia-state": "georgia-state",
  "georgia-southern": "georgia-southern",
  "coastal-carolina": "coastal-carolina",
  "james-madison": "james-madison",
  jmu: "james-madison",
  "old-dominion": "old-dominion",
  odu: "old-dominion",
  "kennesaw-state": "kennesaw-state",
  "jacksonville-state": "jacksonville-state",
  "west-virginia": "west-virginia",
  wvu: "west-virginia",
  "south-carolina": "south-carolina",
  "north-carolina": "north-carolina",
  unc: "north-carolina",
  "wake-forest": "wake-forest",
  "virginia-cavaliers": "virginia",
  uva: "virginia",
};

export function canonicalSchoolKey(value: string): string {
  const norm = normalizeSchoolName(value);
  if (!norm) return "";
  if (norm in SCHOOL_ALIASES) return SCHOOL_ALIASES[norm];
  return norm;
}

/**
 * Match a raw school string (such as `previous_school` on a RecruitEvent)
 * against a list of league teams. Uses exact canonical key match first, then
 * checks whether a team's canonical key is a prefix of the school string when
 * the team name includes a mascot (e.g. "Ohio State Buckeyes" -> "Ohio State"),
 * while refusing ambiguous collisions like "Miami" vs "Miami (OH)".
 */
export function matchLeagueTeamByName<T extends { teamKey: number; teamName: string }>(
  schoolName: string | undefined,
  leagueTeams: readonly T[],
): T | undefined {
  if (!schoolName || !schoolName.trim()) return undefined;
  const targetKey = canonicalSchoolKey(schoolName);
  if (!targetKey) return undefined;

  for (const team of leagueTeams) {
    if (canonicalSchoolKey(team.teamName) === targetKey) {
      return team;
    }
  }

  // Secondary check: handle "School Mascot" (e.g. "Ohio State Buckeyes" vs "Ohio State")
  // only when the shorter key does NOT collide with a known distinct school like "miami-oh".
  const targetNorm = normalizeSchoolName(schoolName);
  const candidates = leagueTeams.filter((team) => {
    const teamKey = canonicalSchoolKey(team.teamName);
    const teamNorm = normalizeSchoolName(team.teamName);
    if (!teamKey || !teamNorm) return false;
    // Never let "miami-fl" prefix-match "miami-oh" or vice versa
    if (
      (teamKey === "miami-fl" && targetKey === "miami-oh") ||
      (teamKey === "miami-oh" && targetKey === "miami-fl")
    ) {
      return false;
    }
    return (
      targetNorm.startsWith(`${teamNorm}-`) ||
      teamNorm.startsWith(`${targetNorm}-`)
    );
  });

  if (candidates.length === 1) {
    return candidates[0];
  }
  return undefined;
}
