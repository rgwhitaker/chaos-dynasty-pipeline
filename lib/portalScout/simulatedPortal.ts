import {
  computeExpectedNil,
  evaluateNilBudgetFit,
  parseClassYearAndEligibility,
  toPositionGroup,
} from "./fitScoring";
import { buildRosterLookupIndex, matchTransferToRoster, type RawFullRosterPlayer } from "./rosterMatcher";
import type { PortalProspect } from "./types";

type MemberTeam = { teamKey: number; teamName: string; coachName: string };

interface Candidate {
  row: RawFullRosterPlayer;
  name: string;
  position: string;
  group: string;
  overall: number;
  key: string;
}

interface Team {
  name: string;
  member: boolean;
  stored: number;
  candidates: Candidate[];
}

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function seedHash(value: string): number {
  let h = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function measurement(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

function abilityTier(tier: string | number): string {
  if (typeof tier === "number") return "T" + tier;
  const cleaned = tier.trim().toLowerCase();
  if (cleaned.includes("plat")) return "Platinum";
  if (cleaned.includes("gold")) return "Gold";
  if (cleaned.includes("silv")) return "Silver";
  if (cleaned.includes("bron")) return "Bronze";
  return tier.trim();
}

function skillHeadroom(row: RawFullRosterPlayer): number | null {
  let total = 0;
  let found = false;
  for (const group of row.skill_groups ?? []) {
    const buyable = (group as { buyable?: unknown } | null)?.buyable;
    if (typeof buyable === "number" && Number.isFinite(buyable)) {
      total += Math.max(0, buyable);
      found = true;
    }
  }
  return found ? total : null;
}

export function buildSimulatedPortalProspects({
  players,
  memberByTeamName,
  teamNameByKey,
  periodKey,
  periodLabel,
}: {
  players: readonly RawFullRosterPlayer[];
  memberByTeamName: ReadonlyMap<string, MemberTeam>;
  teamNameByKey: ReadonlyMap<number, string>;
  periodKey: string;
  periodLabel?: string;
}): PortalProspect[] {
  const memberByKey = new Map<number, MemberTeam>();
  for (const member of memberByTeamName.values()) memberByKey.set(member.teamKey, member);

  const teams = new Map<string, Team>();
  for (const row of players) {
    if (!row) continue;
    const tk = typeof row.team_key === "number" ? row.team_key : undefined;
    const school =
      str(row.team_name) ||
      str(row.school) ||
      (tk !== undefined ? str(teamNameByKey.get(tk)) || str(memberByKey.get(tk)?.teamName) : "");
    if (!school) continue;
    const member = (tk !== undefined ? memberByKey.get(tk) : undefined) ?? memberByTeamName.get(school.toLowerCase());
    const id = member ? "member:" + member.teamKey : "cpu:" + school.toLowerCase();
    let team = teams.get(id);
    if (!team) {
      team = { name: member?.teamName ?? school, member: Boolean(member), stored: 0, candidates: [] };
      teams.set(id, team);
    }
    team.stored += 1;

    const first = str(row.first_name);
    const last = str(row.last_name);
    const name = first && last ? first + " " + last : str(row.name);
    const position = str(row.position);
    if (!name || !position || typeof row.overall !== "number" || !Number.isFinite(row.overall)) continue;
    const key = typeof row.player_key === "number" && Number.isFinite(row.player_key)
      ? String(row.player_key)
      : school + ":" + name + ":" + position;
    team.candidates.push({ row, name, position, group: toPositionGroup(position), overall: row.overall, key });
  }

  const all = [...teams.values()].sort((a, b) => a.name.localeCompare(b.name));
  const members = all.filter((t) => t.member);
  const cpu = all
    .filter((t) => !t.member)
    .sort((a, b) => b.stored - a.stored || a.name.localeCompare(b.name))[0];

  const compare = (team: Team) => (a: Candidate, b: Candidate): number =>
    b.overall - a.overall ||
    seedHash(periodKey + ":" + team.name + ":" + a.key) - seedHash(periodKey + ":" + team.name + ":" + b.key) ||
    a.key.localeCompare(b.key);

  const result: PortalProspect[] = [];
  const usedKeys = new Set<number>();
  const label = periodLabel || periodKey;

  const addTeam = (team: Team, count: number) => {
    const groups = new Set<string>();
    let selected = 0;
    for (const c of [...team.candidates].sort(compare(team))) {
      if (selected >= count) break;
      if (groups.has(c.group)) continue;
      groups.add(c.group);
      selected += 1;

      const row = c.row;
      const index = buildRosterLookupIndex([{ ...row, name: c.name, first_name: "", last_name: "", team_name: team.name }]);
      const enrichment = matchTransferToRoster(index, { name: c.name, transferFrom: team.name, position: c.position });
      const classLabel = str(row.class_year);
      const { classYear, yearsOfEligibility } = parseClassYearAndEligibility(classLabel);
      const expectedNil = computeExpectedNil({
        stars: 0,
        overall: c.overall,
        positionGroup: c.group,
        classYear,
        transfer: true,
      });
      const desiredNil = expectedNil;
      const nilEval = evaluateNilBudgetFit(desiredNil, expectedNil);

      let prospectKey =
        typeof row.player_key === "number" && Number.isFinite(row.player_key)
          ? row.player_key
          : seedHash(team.name + ":" + c.key);
      while (usedKeys.has(prospectKey)) prospectKey += 1;
      usedKeys.add(prospectKey);

      result.push({
        prospectKey,
        name: c.name,
        firstName: str(row.first_name),
        lastName: str(row.last_name),
        position: c.position,
        positionGroup: c.group,
        archetype: str(row.archetype),
        stars: 0,
        nationalRank: null,
        positionRank: null,
        stateRank: null,
        hometown: str(row.hometown),
        state: "",
        height: measurement(row.height),
        weight: measurement(row.weight),
        classLabel,
        classYear,
        yearsOfEligibility,
        stage: "Open",
        committed: false,
        signed: false,
        committedSchool: null,
        devTrait: enrichment?.devTrait ?? null,
        overall: c.overall,
        ratings: enrichment?.ratings ?? {},
        abilities: Array.isArray(row.abilities)
          ? row.abilities
              .filter((a) => a && typeof a.name === "string" && a.name.trim().length > 0)
              .map((a) => {
                const tier: unknown = a.tier ?? a.level;
                return {
                  name: String(a.name).trim(),
                  tier: typeof tier === "number" || typeof tier === "string" ? abilityTier(tier) : "",
                };
              })
          : [],
        skillCapHeadroom: enrichment?.skillCapHeadroom ?? skillHeadroom(row),
        rosterMatched: true,
        rosterMatchSeasonNote: "Ratings as of " + label,
        desiredNil,
        expectedNil,
        nilBudgetFit: nilEval.tier,
        nilBudgetFitLabel: nilEval.label,
        dealbreaker: "None listed",
        topSchools: [],
        transfer: true,
        transferFrom: team.name,
        transferFromRank: null,
        transferFromUserTeam: team.member,
        memberSchoolsInRace: [],
      });
    }
  };

  for (const team of members) addTeam(team, 2);
  if (cpu) addTeam(cpu, 6);
  return result;
}
