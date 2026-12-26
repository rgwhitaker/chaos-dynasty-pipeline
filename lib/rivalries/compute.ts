/**
 * Rivalry system: every pair of member coaches is a rivalry, keyed by the two
 * coaches' Discord ids so it survives school changes and new game versions.
 * Pure functions only, no AI.
 */

export interface RivalryCoachInput {
  discordUserId: string;
  slug: string;
  displayName: string;
  teamName: string;
  memberUserId: number | null;
}

export interface RivalryMeetingInput {
  gameKey: string;
  season: number;
  stage: number;
  week: number;
  weekLabel: string;
  /** Discord ids when known, otherwise resolved through member ids. */
  discordA?: string;
  discordB?: string;
  memberA?: number;
  memberB?: number;
  teamA: string;
  teamB: string;
  scoreA?: number;
  scoreB?: number;
  /** 0 tie, 1 side A won, 2 side B won. */
  winnerIndex: 0 | 1 | 2;
}

export interface RivalryUpcomingInput {
  season: number;
  week: number;
  weekLabel: string;
  memberA: number;
  memberB: number;
  teamA: string;
  teamB: string;
}

export interface RivalryRename {
  rivalryKey: string;
  rivalryName: string | null;
  trophyName: string | null;
}

export interface RivalryCoachView {
  discordUserId: string;
  slug: string;
  displayName: string;
  teamName: string;
}

export interface RivalryMeetingView {
  gameKey: string;
  season: number;
  weekLabel: string;
  winnerDiscordId: string | null;
  winnerName: string;
  scoreLine: string;
  margin: number | null;
}

export interface RivalryView {
  key: string;
  coaches: [RivalryCoachView, RivalryCoachView];
  rivalryName: string;
  trophyName: string;
  defaultRivalryName: string;
  defaultTrophyName: string;
  renamed: boolean;
  meetings: number;
  /** Series record in coaches order, for example "2-1". */
  seriesRecord: string;
  wins: [number, number, number];
  seriesLeaderDiscordId: string | null;
  streakText: string;
  lastMeeting: RivalryMeetingView | null;
  biggestWin: (RivalryMeetingView & { winnerName: string }) | null;
  trophyHolderDiscordId: string | null;
  trophyHolderName: string | null;
  trophyNote: string;
  nextMeeting: { weekLabel: string; season: number; week: number; matchup: string } | null;
  log: RivalryMeetingView[];
}

export function rivalryKey(a: string, b: string): string {
  return [a, b].sort().join(":");
}

function hashString(value: string): number {
  let h = 2166136261;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

const RIVALRY_TEMPLATES: readonly ((a: string, b: string) => string)[] = [
  (a, b) => "The " + a + " " + b + " Grudge Match",
  (a, b) => "The Battle of " + a + " and " + b,
  (a, b) => "The " + a + " vs " + b + " Blood Feud",
  (a, b) => "The " + a + " " + b + " Border War",
  (a, b) => "The " + a + " " + b + " Showdown",
  (a, b) => "The " + a + " " + b + " Grudge Bowl",
];

const TROPHY_TEMPLATES: readonly ((a: string, b: string) => string)[] = [
  (a, b) => "The " + a + " " + b + " Cup",
  (a, b) => "The " + a + " " + b + " Trophy",
  (a, b) => "The " + a + " " + b + " Golden Helmet",
  (a, b) => "The " + a + " " + b + " Victory Bell",
  (a, b) => "The " + a + " " + b + " Old Leather Ball",
  (a, b) => "The " + a + " " + b + " Brass Cannon",
];

/** Deterministic names from the pair key and the two current schools. */
export function defaultRivalryNames(key: string, schoolA: string, schoolB: string): { rivalryName: string; trophyName: string } {
  const [a, b] = [schoolA || "Coach", schoolB || "Coach"].sort((x, y) => x.localeCompare(y));
  const h = hashString(key);
  return {
    rivalryName: RIVALRY_TEMPLATES[h % RIVALRY_TEMPLATES.length](a, b),
    trophyName: TROPHY_TEMPLATES[Math.floor(h / 7) % TROPHY_TEMPLATES.length](a, b),
  };
}

function compareMeetings(x: RivalryMeetingInput, y: RivalryMeetingInput): number {
  return x.season - y.season || x.stage - y.stage || x.week - y.week || x.gameKey.localeCompare(y.gameKey);
}

export function buildRivalries(input: {
  coaches: readonly RivalryCoachInput[];
  meetings: readonly RivalryMeetingInput[];
  upcoming: readonly RivalryUpcomingInput[];
  renames?: readonly RivalryRename[];
}): RivalryView[] {
  const coaches = input.coaches.filter(
    (c) => c.discordUserId && !/pc-sync/i.test(c.displayName) && !/pc-sync/i.test(c.slug),
  );
  const byDiscord = new Map(coaches.map((c) => [c.discordUserId, c]));
  const byMember = new Map<number, RivalryCoachInput>();
  for (const c of coaches) if (c.memberUserId !== null) byMember.set(c.memberUserId, c);

  const resolve = (discord: string | undefined, member: number | undefined): RivalryCoachInput | undefined => {
    if (discord && byDiscord.has(discord)) return byDiscord.get(discord);
    if (member !== undefined) return byMember.get(member);
    return undefined;
  };

  const grouped = new Map<string, { a: RivalryCoachInput; b: RivalryCoachInput; games: RivalryMeetingInput[] }>();
  const seenGames = new Set<string>();
  for (const m of input.meetings) {
    const a = resolve(m.discordA, m.memberA);
    const b = resolve(m.discordB, m.memberB);
    if (!a || !b || a.discordUserId === b.discordUserId) continue;
    if (seenGames.has(m.gameKey)) continue;
    seenGames.add(m.gameKey);
    const key = rivalryKey(a.discordUserId, b.discordUserId);
    const g = grouped.get(key) ?? { a, b, games: [] };
    g.games.push(m);
    grouped.set(key, g);
  }

  const nextByKey = new Map<string, RivalryUpcomingInput & { a: RivalryCoachInput; b: RivalryCoachInput }>();
  for (const u of [...input.upcoming].sort((x, y) => x.season - y.season || x.week - y.week)) {
    const a = byMember.get(u.memberA);
    const b = byMember.get(u.memberB);
    if (!a || !b || a.discordUserId === b.discordUserId) continue;
    const key = rivalryKey(a.discordUserId, b.discordUserId);
    if (!nextByKey.has(key)) nextByKey.set(key, { ...u, a, b });
  }

  const renameByKey = new Map((input.renames ?? []).map((r) => [r.rivalryKey, r]));
  const sorted = [...coaches].sort((x, y) => x.displayName.localeCompare(y.displayName));
  const out: RivalryView[] = [];

  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length; j++) {
      const first = sorted[i];
      const second = sorted[j];
      const key = rivalryKey(first.discordUserId, second.discordUserId);
      const games = [...(grouped.get(key)?.games ?? [])].sort(compareMeetings);
      const nameOf = (id: string | null) =>
        id === first.discordUserId ? first.displayName : id === second.discordUserId ? second.displayName : "Tie";

      const view = (m: RivalryMeetingInput): RivalryMeetingView & { winnerId: string | null } => {
        const sideA = resolve(m.discordA, m.memberA);
        const aIsFirst = sideA?.discordUserId === first.discordUserId;
        const sFirst = aIsFirst ? m.scoreA : m.scoreB;
        const sSecond = aIsFirst ? m.scoreB : m.scoreA;
        const tFirst = aIsFirst ? m.teamA : m.teamB;
        const tSecond = aIsFirst ? m.teamB : m.teamA;
        let winnerId: string | null = null;
        if (m.winnerIndex !== 0) {
          const winnerSideA = m.winnerIndex === 1;
          winnerId = winnerSideA === aIsFirst ? first.discordUserId : second.discordUserId;
        }
        const hasScores = sFirst !== undefined && sSecond !== undefined;
        return {
          gameKey: m.gameKey,
          season: m.season,
          weekLabel: m.weekLabel,
          winnerDiscordId: winnerId,
          winnerName: winnerId ? nameOf(winnerId) : "Tie",
          scoreLine: hasScores
            ? tFirst + " " + sFirst + ", " + tSecond + " " + sSecond
            : tFirst + " vs " + tSecond,
          margin: hasScores ? Math.abs((sFirst as number) - (sSecond as number)) : null,
          winnerId,
        };
      };

      const log = games.map(view);
      let wFirst = 0;
      let wSecond = 0;
      let ties = 0;
      for (const g of log) {
        if (g.winnerId === first.discordUserId) wFirst++;
        else if (g.winnerId === second.discordUserId) wSecond++;
        else ties++;
      }

      // Current streak: consecutive wins by the same coach counting back from the latest meeting.
      let streakText = "No meetings yet";
      if (log.length > 0) {
        const last = log[log.length - 1];
        if (!last.winnerId) {
          streakText = "Last meeting ended in a tie";
        } else {
          let n = 0;
          for (let k = log.length - 1; k >= 0 && log[k].winnerId === last.winnerId; k--) n++;
          streakText = nameOf(last.winnerId) + " has won " + n + " straight";
        }
      }

      let biggest: (typeof log)[number] | null = null;
      for (const g of log) {
        if (!g.winnerId || g.margin === null) continue;
        if (!biggest || g.margin > (biggest.margin ?? -1)) biggest = g;
      }

      // Trophy holder: winner of the most recent meeting. A tie leaves the trophy with its previous holder.
      let holder: string | null = null;
      let holderFromTie = false;
      for (let k = log.length - 1; k >= 0; k--) {
        if (log[k].winnerId) {
          holder = log[k].winnerId;
          holderFromTie = k !== log.length - 1;
          break;
        }
      }
      const trophyNote =
        log.length === 0
          ? "Up for grabs at the first meeting"
          : !holder
            ? "Still up for grabs after a tie"
            : holderFromTie
              ? "Kept after a tie"
              : "Won at the last meeting";

      const next = nextByKey.get(key);
      const defaults = defaultRivalryNames(key, first.teamName, second.teamName);
      const rename = renameByKey.get(key);
      const rivalryName = rename?.rivalryName?.trim() || defaults.rivalryName;
      const trophyName = rename?.trophyName?.trim() || defaults.trophyName;
      const strip = (g: (typeof log)[number]): RivalryMeetingView => ({
        gameKey: g.gameKey,
        season: g.season,
        weekLabel: g.weekLabel,
        winnerDiscordId: g.winnerDiscordId,
        winnerName: g.winnerName,
        scoreLine: g.scoreLine,
        margin: g.margin,
      });

      out.push({
        key,
        coaches: [
          { discordUserId: first.discordUserId, slug: first.slug, displayName: first.displayName, teamName: first.teamName },
          { discordUserId: second.discordUserId, slug: second.slug, displayName: second.displayName, teamName: second.teamName },
        ],
        rivalryName,
        trophyName,
        defaultRivalryName: defaults.rivalryName,
        defaultTrophyName: defaults.trophyName,
        renamed: rivalryName !== defaults.rivalryName || trophyName !== defaults.trophyName,
        meetings: log.length,
        seriesRecord: wFirst + "-" + wSecond + (ties > 0 ? "-" + ties : ""),
        wins: [wFirst, wSecond, ties],
        seriesLeaderDiscordId: wFirst > wSecond ? first.discordUserId : wSecond > wFirst ? second.discordUserId : null,
        streakText,
        lastMeeting: log.length > 0 ? strip(log[log.length - 1]) : null,
        biggestWin: biggest ? { ...strip(biggest), winnerName: biggest.winnerName } : null,
        trophyHolderDiscordId: holder,
        trophyHolderName: holder ? nameOf(holder) : null,
        trophyNote,
        nextMeeting: next
          ? { weekLabel: next.weekLabel, season: next.season, week: next.week, matchup: next.teamA + " vs " + next.teamB }
          : null,
        log: [...log].reverse().map(strip),
      });
    }
  }

  // Scheduled rivalries first (soonest week), then most meetings, then name.
  return out.sort((x, y) => {
    const xn = x.nextMeeting ? 0 : 1;
    const yn = y.nextMeeting ? 0 : 1;
    if (xn !== yn) return xn - yn;
    if (x.nextMeeting && y.nextMeeting) {
      const d = x.nextMeeting.season - y.nextMeeting.season || x.nextMeeting.week - y.nextMeeting.week;
      if (d !== 0) return d;
    }
    return y.meetings - x.meetings || x.rivalryName.localeCompare(y.rivalryName);
  });
}
