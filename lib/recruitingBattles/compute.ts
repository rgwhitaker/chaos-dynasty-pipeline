/**
 * Recruiting Battles board: pure logic.
 *
 * Finds recruits that two or more Chaos coaches are chasing, who leads, and who
 * gained or lost ground. Member-only rival framing: CPU schools are never listed
 * as chasers, and a CPU school is only named when it leads the recruit outright.
 *
 * No imports from bot/ or any I/O so this stays easy to test.
 */
import { canonicalSchoolKey } from "@/lib/recruiting/names";
import type { RawRecruitSnapshotItem } from "@/lib/rumorMill/types";

export interface BattleMemberInput {
  coachName: string;
  teamName: string;
  userName?: string | null;
}

export interface BattleMember {
  coachName: string;
  teamName: string;
}

export interface BattleSchool {
  coachName: string;
  teamName: string;
  influence: number;
  influenceThisWeek: number;
  /** Change in influence since last week. Null when there is no earlier week to compare. */
  delta: number | null;
  /** True when the school was not in the recruit's top schools last week. */
  enteredThisWeek: boolean;
  isLeader: boolean;
  /** Share of the top influence in this battle, 0 to 100, for the bar width. */
  barPct: number;
}

export interface CpuLeader {
  teamName: string;
  influence: number;
}

export interface RecruitingBattle {
  recruitKey: number;
  name: string;
  position: string;
  stars: number;
  nationalRank: number | null;
  stage: string;
  committed: boolean;
  committedTo: { teamName: string; coachName: string | null } | null;
  transfer: boolean;
  schools: BattleSchool[];
  leaderCoachNames: string[];
  leaderTied: boolean;
  cpuLeader: CpuLeader | null;
  /** Coaches who gained the most ground this week. */
  gainedCoachNames: string[];
  gainedAmount: number;
  /** Coaches who lost ground this week (only possible with week over week data). */
  lostCoachNames: string[];
  isFlip: boolean;
  flipFromCoachName: string | null;
  flipToCoachName: string | null;
  isNewBattle: boolean;
  /** Gap between the top two member schools. */
  margin: number;
  heat: number;
}

export interface RecruitingBattlesResult {
  battles: RecruitingBattle[];
  members: BattleMember[];
  hasPreviousWeek: boolean;
  battleOfTheWeek: { recruitKey: number; blurb: string } | null;
  counts: { total: number; flips: number; newBattles: number; committed: number };
}

const SYNC_ACCOUNT = "pc-sync-01";
const EXCLUDED_SCHOOL_KEYS = new Set(["north dakota state"]);

function norm(value: string | null | undefined): string {
  return String(value ?? "").trim().toLowerCase();
}

function schoolKey(value: string | null | undefined): string {
  return canonicalSchoolKey(String(value ?? ""));
}

/** Keep only real league coaches: never the sync account, never North Dakota State. */
export function filterBattleMembers(members: readonly BattleMemberInput[]): BattleMember[] {
  const out: BattleMember[] = [];
  const seen = new Set<string>();
  for (const m of members) {
    const coachName = String(m.coachName ?? "").trim();
    const teamName = String(m.teamName ?? "").trim();
    if (!coachName || !teamName) continue;
    if (norm(m.userName) === SYNC_ACCOUNT || norm(coachName) === SYNC_ACCOUNT) continue;
    const key = schoolKey(teamName);
    if (!key || EXCLUDED_SCHOOL_KEYS.has(norm(teamName)) || key.includes("north dakota state")) continue;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ coachName, teamName });
  }
  return out;
}

export function recruitDisplayName(r: RawRecruitSnapshotItem): string {
  const first = String(r.first_name ?? "").trim();
  const last = String(r.last_name ?? "").trim();
  if (first && last) return first + " " + last;
  return String(r.name ?? "").trim() || "Unknown recruit";
}

function committedSchoolName(r: RawRecruitSnapshotItem): string | null {
  const school = (r as { school?: unknown }).school;
  if (!school) return null;
  if (typeof school === "string") return school.trim() || null;
  if (typeof school === "object" && "name" in (school as Record<string, unknown>)) {
    const n = (school as { name?: unknown }).name;
    return typeof n === "string" && n.trim() ? n.trim() : null;
  }
  return null;
}

interface MemberEntry {
  member: BattleMember;
  influence: number;
  influenceThisWeek: number;
}

function memberEntries(
  recruit: RawRecruitSnapshotItem,
  bySchool: ReadonlyMap<string, BattleMember>,
): { entries: MemberEntry[]; top: { name: string; influence: number } | null } {
  const entries: MemberEntry[] = [];
  const seen = new Set<string>();
  let top: { name: string; influence: number } | null = null;
  for (const s of recruit.top_schools ?? []) {
    const name = String(s.name ?? "").trim();
    if (!name) continue;
    const influence = Number(s.influence ?? 0) || 0;
    if (!top || influence > top.influence) top = { name, influence };
    const key = schoolKey(name);
    const member = bySchool.get(key);
    if (!member || seen.has(key)) continue;
    seen.add(key);
    entries.push({
      member,
      influence,
      influenceThisWeek: Number(s.influence_this_week ?? 0) || 0,
    });
  }
  entries.sort((a, b) => b.influence - a.influence || a.member.coachName.localeCompare(b.member.coachName));
  return { entries, top };
}

function leadersOf(entries: readonly MemberEntry[]): MemberEntry[] {
  if (entries.length === 0) return [];
  const best = entries[0].influence;
  return entries.filter((e) => e.influence === best);
}

function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  if (names.length === 2) return names[0] + " and " + names[1];
  return names.slice(0, -1).join(", ") + " and " + names[names.length - 1];
}

function starsText(stars: number): string {
  return stars + " star";
}

export function buildBattleOfTheWeekBlurb(b: RecruitingBattle): string {
  const who = starsText(b.stars) + " " + b.position + " " + b.name;
  const leader = joinNames(b.leaderCoachNames);
  const others = b.schools.filter((s) => !b.leaderCoachNames.includes(s.coachName));
  const chasers = joinNames(others.map((s) => s.coachName));
  const parts: string[] = [];
  if (b.committed && b.committedTo) {
    const winner = b.committedTo.coachName ?? b.committedTo.teamName;
    parts.push("Battle of the Week: " + who + " is off the board. " + winner + " landed him" + (chasers ? ", with " + chasers + " left chasing." : "."));
    return parts.join(" ");
  }
  let lead: string;
  if (b.leaderTied) {
    lead = leader + " are deadlocked at the top";
  } else {
    const runnerUp = others[0];
    lead = leader + " leads" + (runnerUp ? " " + runnerUp.coachName + " by " + b.margin : "");
  }
  let sentence = "Battle of the Week: " + who + " (" + b.stage + "). " + lead;
  if (others.length > 1 && !b.leaderTied) {
    sentence += ", with " + joinNames(others.slice(1).map((s) => s.coachName)) + " still in the race";
  } else if (others.length > 1 && b.leaderTied) {
    sentence += ", with " + joinNames(others.filter((s) => !b.leaderCoachNames.includes(s.coachName)).map((s) => s.coachName)) + " still in the race";
  }
  sentence += ".";
  parts.push(sentence);
  if (b.cpuLeader) {
    parts.push(b.cpuLeader.teamName + " sits ahead of everyone at " + b.cpuLeader.influence + ".");
  }
  if (b.isFlip && b.flipFromCoachName && b.flipToCoachName) {
    parts.push(b.flipToCoachName + " flipped the lead away from " + b.flipFromCoachName + " this week.");
  } else if (b.gainedCoachNames.length > 0 && b.gainedAmount > 0) {
    parts.push(joinNames(b.gainedCoachNames) + " gained the most ground this week, up " + b.gainedAmount + ".");
  }
  return parts.join(" ");
}

export function computeRecruitingBattles(input: {
  members: readonly BattleMemberInput[];
  current: readonly RawRecruitSnapshotItem[];
  previous?: readonly RawRecruitSnapshotItem[] | null;
}): RecruitingBattlesResult {
  const members = filterBattleMembers(input.members);
  const bySchool = new Map<string, BattleMember>();
  for (const m of members) bySchool.set(schoolKey(m.teamName), m);

  const previous = input.previous && input.previous.length > 0 ? input.previous : null;
  const hasPreviousWeek = previous !== null;
  const prevByKey = new Map<number, RawRecruitSnapshotItem>();
  if (previous) {
    for (const p of previous) {
      if (typeof p.prospect_key === "number") prevByKey.set(p.prospect_key, p);
    }
  }

  const battles: RecruitingBattle[] = [];
  for (const recruit of input.current) {
    const recruitKey = Number(recruit.prospect_key ?? 0);
    const { entries, top } = memberEntries(recruit, bySchool);

    const prevRecruit = hasPreviousWeek ? prevByKey.get(recruitKey) : undefined;
    const prevEntries = prevRecruit ? memberEntries(prevRecruit, bySchool).entries : [];

    const committed = Boolean(recruit.committed) || Boolean(recruit.signed);
    const commitSchool = committed ? committedSchoolName(recruit) : null;
    const commitMember = commitSchool ? bySchool.get(schoolKey(commitSchool)) ?? null : null;

    // Contested: two or more member schools in the top schools.
    // A commit to a member also counts when another member was chasing him last week.
    let contested = entries.length >= 2;
    if (!contested && committed && commitMember && hasPreviousWeek) {
      const prevMembers = new Set(prevEntries.map((e) => e.member.coachName));
      prevMembers.add(commitMember.coachName);
      contested = prevMembers.size >= 2;
    }
    if (!contested) continue;

    const leaders = leadersOf(entries);
    const leaderCoachNames = leaders.map((e) => e.member.coachName);
    const maxInfluence = Math.max(1, ...entries.map((e) => e.influence), top?.influence ?? 0);

    const prevInfluenceByCoach = new Map<string, number>();
    for (const e of prevEntries) prevInfluenceByCoach.set(e.member.coachName, e.influence);

    const schools: BattleSchool[] = entries.map((e) => {
      const hadPrev = prevInfluenceByCoach.has(e.member.coachName);
      const delta = hasPreviousWeek ? e.influence - (prevInfluenceByCoach.get(e.member.coachName) ?? 0) : null;
      return {
        coachName: e.member.coachName,
        teamName: e.member.teamName,
        influence: e.influence,
        influenceThisWeek: e.influenceThisWeek,
        delta,
        enteredThisWeek: hasPreviousWeek && !hadPrev,
        isLeader: leaders.includes(e),
        barPct: Math.max(4, Math.round((e.influence / maxInfluence) * 100)),
      };
    });

    // Movement: week over week delta when available, otherwise influence gained this week.
    const moveOf = (s: BattleSchool): number => (hasPreviousWeek ? (s.delta ?? 0) : s.influenceThisWeek);
    const moves = schools.map(moveOf);
    const bestMove = moves.length ? Math.max(...moves) : 0;
    const gainedCoachNames = bestMove > 0 ? schools.filter((s) => moveOf(s) === bestMove).map((s) => s.coachName) : [];
    const lostCoachNames = hasPreviousWeek ? schools.filter((s) => moveOf(s) < 0).map((s) => s.coachName) : [];

    // Flip: the member in front changed since last week, or a commit moved between members.
    let isFlip = false;
    let flipFromCoachName: string | null = null;
    let flipToCoachName: string | null = null;
    if (hasPreviousWeek && prevRecruit) {
      const prevLeaders = leadersOf(prevEntries).map((e) => e.member.coachName);
      const prevCommitSchool = prevRecruit.committed || prevRecruit.signed ? committedSchoolName(prevRecruit) : null;
      const prevCommitMember = prevCommitSchool ? bySchool.get(schoolKey(prevCommitSchool)) ?? null : null;
      if (committed && commitMember && prevCommitMember && prevCommitMember.coachName !== commitMember.coachName) {
        isFlip = true;
        flipFromCoachName = prevCommitMember.coachName;
        flipToCoachName = commitMember.coachName;
      } else if (committed && commitMember && !prevCommitMember && prevLeaders.length > 0 && !prevLeaders.includes(commitMember.coachName)) {
        isFlip = true;
        flipFromCoachName = prevLeaders[0];
        flipToCoachName = commitMember.coachName;
      } else if (!committed && prevLeaders.length > 0 && leaderCoachNames.length > 0) {
        const same = prevLeaders.some((n) => leaderCoachNames.includes(n));
        if (!same) {
          isFlip = true;
          flipFromCoachName = prevLeaders[0];
          flipToCoachName = leaderCoachNames[0];
        }
      }
    }

    const isNewBattle = hasPreviousWeek && prevEntries.length < 2;

    const cpuLeader: CpuLeader | null =
      top && !bySchool.has(schoolKey(top.name)) && entries.length > 0 && top.influence > entries[0].influence
        ? { teamName: top.name, influence: top.influence }
        : null;

    const sortedInfluence = entries.map((e) => e.influence);
    const margin = sortedInfluence.length >= 2 ? sortedInfluence[0] - sortedInfluence[1] : sortedInfluence[0] ?? 0;
    const stars = Number(recruit.stars ?? 0) || 0;
    const heat =
      stars * 100 +
      entries.length * 15 +
      Math.max(0, 60 - margin) +
      (isFlip ? 80 : 0) +
      (committed ? -200 : 0);

    battles.push({
      recruitKey,
      name: recruitDisplayName(recruit),
      position: String(recruit.position ?? "").trim() || "ATH",
      stars,
      nationalRank: typeof recruit.national_rank === "number" ? recruit.national_rank : null,
      stage: String(recruit.stage ?? "Open").trim() || "Open",
      committed,
      committedTo: committed && commitSchool ? { teamName: commitSchool, coachName: commitMember?.coachName ?? null } : null,
      transfer: Boolean(recruit.transfer),
      schools,
      leaderCoachNames,
      leaderTied: leaders.length > 1,
      cpuLeader,
      gainedCoachNames,
      gainedAmount: bestMove > 0 ? bestMove : 0,
      lostCoachNames,
      isFlip,
      flipFromCoachName,
      flipToCoachName,
      isNewBattle,
      margin,
      heat,
    });
  }

  battles.sort(
    (a, b) =>
      Number(b.isFlip) - Number(a.isFlip) ||
      b.heat - a.heat ||
      b.stars - a.stars ||
      (a.nationalRank ?? 99999) - (b.nationalRank ?? 99999) ||
      a.recruitKey - b.recruitKey,
  );

  const featured = battles.find((b) => !b.committed) ?? battles[0] ?? null;

  return {
    battles,
    members,
    hasPreviousWeek,
    battleOfTheWeek: featured ? { recruitKey: featured.recruitKey, blurb: buildBattleOfTheWeekBlurb(featured) } : null,
    counts: {
      total: battles.length,
      flips: battles.filter((b) => b.isFlip).length,
      newBattles: battles.filter((b) => b.isNewBattle).length,
      committed: battles.filter((b) => b.committed).length,
    },
  };
}

/** Head to head: battles where both coaches' schools are in the recruit's top schools. */
export function filterHeadToHead(
  battles: readonly RecruitingBattle[],
  coachA: string,
  coachB: string,
): RecruitingBattle[] {
  if (!coachA || !coachB || coachA === coachB) return [];
  return battles.filter((b) => {
    const names = b.schools.map((s) => s.coachName);
    const commitCoach = b.committedTo?.coachName ?? null;
    const has = (c: string) => names.includes(c) || commitCoach === c;
    return has(coachA) && has(coachB);
  });
}

export function headToHeadTally(
  battles: readonly RecruitingBattle[],
  coachA: string,
  coachB: string,
): { aLeads: number; bLeads: number; tied: number } {
  let aLeads = 0;
  let bLeads = 0;
  let tied = 0;
  for (const b of filterHeadToHead(battles, coachA, coachB)) {
    const a = b.schools.find((s) => s.coachName === coachA)?.influence ?? (b.committedTo?.coachName === coachA ? Infinity : -1);
    const c = b.schools.find((s) => s.coachName === coachB)?.influence ?? (b.committedTo?.coachName === coachB ? Infinity : -1);
    if (a > c) aLeads += 1;
    else if (c > a) bLeads += 1;
    else tied += 1;
  }
  return { aLeads, bLeads, tied };
}
