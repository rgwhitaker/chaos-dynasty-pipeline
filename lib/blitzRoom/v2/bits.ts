import type { BitDefinition, BitId, BitPlan, BlitzV2Mode, FactSheet } from "./types";

function buildStatOrFictionItems(sheet: FactSheet): {
  ok: boolean;
  reason?: string;
  items: Array<{ statement: string; isFake: boolean; realValue?: string; source: string }>;
} {
  const realLines: Array<{ statement: string; source: string; numericValue?: number; template?: (n: number) => string }> = [];

  for (const g of [...sheet.lastPvpWeek.games, ...sheet.pvpHistory]) {
    if (g.topPlayers) {
      for (const side of [g.topPlayers.away, g.topPlayers.home]) {
        for (const p of side.rushing.slice(0, 1)) {
          const rush = p.rushing;
          if (rush && rush.yards > 0) {
            realLines.push({
              statement: p.fullName + " rushed for " + rush.yards + " yards and " + rush.td + " touchdowns on " + rush.att + " carries in " + g.weekLabel + ".",
              source: g.weekLabel + " box score",
              numericValue: rush.yards,
              template: (n) => p.fullName + " rushed for " + n + " yards and " + rush.td + " touchdowns on " + rush.att + " carries in " + g.weekLabel + ".",
            });
          }
        }
        for (const p of side.passing.slice(0, 1)) {
          const pass = p.passing;
          if (pass && pass.yards > 0) {
            realLines.push({
              statement: p.fullName + " threw for " + pass.yards + " yards with " + pass.td + " touchdowns and " + pass.int + " interceptions in " + g.weekLabel + ".",
              source: g.weekLabel + " box score",
              numericValue: pass.yards,
              template: (n) => p.fullName + " threw for " + n + " yards with " + pass.td + " touchdowns and " + pass.int + " interceptions in " + g.weekLabel + ".",
            });
          }
        }
      }
    }
    if (g.teamBox) {
      realLines.push({
        statement: g.homeTeam + " put up " + g.teamBox.home.totalYards + " total yards against " + g.awayTeam + " in " + g.weekLabel + ".",
        source: g.weekLabel + " team box",
        numericValue: g.teamBox.home.totalYards,
        template: (n) => g.homeTeam + " put up " + n + " total yards against " + g.awayTeam + " in " + g.weekLabel + ".",
      });
    }
  }

  for (const preview of sheet.thisWeekPvp.games) {
    for (const side of [preview.away, preview.home]) {
      for (const leader of side.seasonPlayerLeaders.slice(0, 1)) {
        realLines.push({
          statement: leader.name + " (" + side.team + "): " + leader.statLine,
          source: "season player leaders",
        });
      }
    }
  }

  if (realLines.length < 3) {
    return { ok: false, reason: "Need at least 3 grounded stat lines for Stat or Fiction", items: [] };
  }

  const pickReal1 = realLines[0];
  const pickReal2 = realLines[1];
  const fakeCandidate = realLines.find((r, idx) => idx >= 2 && typeof r.numericValue === "number" && r.template) ?? realLines[2];

  let fakeStatement: string;
  let realValue: string;
  if (typeof fakeCandidate.numericValue === "number" && fakeCandidate.template) {
    const delta = fakeCandidate.numericValue >= 100 ? 47 : 11;
    const fakeNum = fakeCandidate.numericValue + delta;
    fakeStatement = fakeCandidate.template(fakeNum);
    realValue = String(fakeCandidate.numericValue);
  } else {
    fakeStatement = fakeCandidate.statement + " (altered by plus 15 yards)";
    realValue = fakeCandidate.statement;
  }

  return {
    ok: true,
    items: [
      { statement: pickReal1.statement, isFake: false, source: pickReal1.source },
      { statement: fakeStatement, isFake: true, realValue, source: fakeCandidate.source },
      { statement: pickReal2.statement, isFake: false, source: pickReal2.source },
    ],
  };
}

export const BIT_REGISTRY: readonly BitDefinition[] = [
  {
    id: "tape_room",
    name: "The Tape Room",
    description:
      "Dev breaks down one key stretch of the top recent PvP game with quarter scores and box score stats, and the hosts argue what decided it.",
    requiredData: ["lastPvpWeek.games[0].teamBox", "lastPvpWeek.games[0].quarters"],
    hasData(sheet) {
      const top = sheet.lastPvpWeek.games[0];
      if (!top || !top.teamBox || !top.quarters) {
        return { ok: false, reason: "No completed PvP game with box score and quarter scores" };
      }
      return { ok: true };
    },
    factsFor(sheet) {
      const top = sheet.lastPvpWeek.games[0];
      if (!top) return {};
      return {
        weekLabel: top.weekLabel,
        matchup: top.awayCoach + " (" + top.awayTeam + ") at " + top.homeCoach + " (" + top.homeTeam + ")",
        finalScore: top.awayTeam + " " + top.awayScore + ", " + top.homeTeam + " " + top.homeScore + (top.overtime ? " (OT)" : ""),
        quarters: top.quarters,
        teamBox: top.teamBox,
        topPlayers: top.topPlayers,
      };
    },
  },
  {
    id: "receipts_desk",
    name: "Receipts Desk",
    description:
      "A bold claim or pick from an earlier episode is checked against what actually happened.",
    requiredData: ["memory.hostTakes", "vinny.gradedPicks"],
    hasData(sheet) {
      const hasTakes = sheet.memory.hostTakes.length > 0 || sheet.memory.recentEpisodes.length > 0;
      const hasPicks = sheet.vinny.gradedPicks.length > 0;
      if (!hasTakes && !hasPicks) {
        return { ok: false, reason: "No earlier episode memory or graded Vinny picks available" };
      }
      return { ok: true };
    },
    factsFor(sheet) {
      return {
        hostTakes: sheet.memory.hostTakes.slice(0, 5),
        gradedPicks: sheet.vinny.gradedPicks.slice(0, 5),
        recentEpisodes: sheet.memory.recentEpisodes.slice(0, 3),
        seasonRecord: sheet.vinny.seasonRecord,
      };
    },
  },
  {
    id: "coach_on_the_clock",
    name: "Coach on the Clock",
    description:
      "A playful performance review for the coach with the worst recent PvP form or biggest Elo drop.",
    requiredData: ["coaches", "lastPvpWeek.games", "pvpHistory"],
    hasData(sheet) {
      if (sheet.coaches.length === 0) {
        return { ok: false, reason: "No coach standings or Elo data available" };
      }
      return { ok: true };
    },
    factsFor(sheet) {
      const sortedByElo = [...sheet.coaches]
        .filter((c) => typeof c.elo === "number")
        .sort((a, b) => (a.elo ?? 9999) - (b.elo ?? 9999));
      const pvpLosers = [...sheet.lastPvpWeek.games, ...sheet.pvpHistory].map((g) => ({
        weekLabel: g.weekLabel,
        loserCoach: g.homeScore < g.awayScore ? g.homeCoach : g.awayCoach,
        loserTeam: g.homeScore < g.awayScore ? g.homeTeam : g.awayTeam,
        winnerCoach: g.homeScore < g.awayScore ? g.awayCoach : g.homeCoach,
        score: g.awayTeam + " " + g.awayScore + ", " + g.homeTeam + " " + g.homeScore,
        elo: g.elo,
      }));
      return {
        lowestEloCoaches: sortedByElo.slice(0, 3),
        recentPvpLosses: pvpLosers,
      };
    },
  },
  {
    id: "stat_or_fiction",
    name: "Stat or Fiction",
    description:
      "Dev reads three stat lines, one fake, and the hosts guess. The fake one is revealed before the segment ends.",
    requiredData: ["lastPvpWeek.games", "thisWeekPvp.games"],
    hasData(sheet) {
      const built = buildStatOrFictionItems(sheet);
      return built.ok ? { ok: true } : { ok: false, reason: built.reason };
    },
    factsFor(sheet) {
      const built = buildStatOrFictionItems(sheet);
      return {
        rule: "Read all three lines, let the hosts guess, and explicitly reveal which line is fake along with the real number before moving on.",
        lines: built.items,
      };
    },
  },
  {
    id: "mount_dynasty",
    name: "Mount Dynasty",
    description:
      "The hosts rank three coaches, players or moments from the season so far, with loud disagreement.",
    requiredData: ["coaches", "lastPvpWeek.games"],
    hasData(sheet) {
      if (sheet.coaches.length < 3) {
        return { ok: false, reason: "Need at least 3 coaches for Mount Dynasty" };
      }
      return { ok: true };
    },
    factsFor(sheet) {
      const topCoaches = [...sheet.coaches]
        .sort((a, b) => (b.elo ?? 0) - (a.elo ?? 0))
        .slice(0, 5);
      const topGames = [...sheet.lastPvpWeek.games, ...sheet.pvpHistory].map((g) => ({
        weekLabel: g.weekLabel,
        summary: g.awayCoach + " (" + g.awayTeam + ") " + g.awayScore + " at " + g.homeCoach + " (" + g.homeTeam + ") " + g.homeScore + (g.overtime ? " OT" : ""),
      }));
      return {
        candidates: topCoaches,
        signatureGames: topGames,
      };
    },
  },
  {
    id: "revenge_meter",
    name: "The Revenge Meter",
    description:
      "For this week's PvP game, how much the last meeting stings, rated 1 to 10.",
    requiredData: ["thisWeekPvp.games"],
    hasData(sheet) {
      if (sheet.thisWeekPvp.games.length === 0) {
        return { ok: false, reason: "No upcoming PvP game to rate" };
      }
      return { ok: true };
    },
    factsFor(sheet) {
      const game = sheet.thisWeekPvp.games[0];
      if (!game) return {};
      const hasMet = game.h2hThisSeason.length > 0;
      return {
        weekLabel: game.weekLabel,
        matchup: game.away.coach + " (" + game.away.team + ") at " + game.home.coach + " (" + game.home.team + ")",
        haveMetThisSeason: hasMet,
        h2hThisSeason: game.h2hThisSeason,
        adaptation: hasMet
          ? null
          : game.away.team + " and " + game.home.team + " have not met this season. Say plainly that they have not met yet this season, then rate the stakes and tension of their first meeting from 1 to 10.",
        awayRecord: game.away.record,
        homeRecord: game.home.record,
        awayRank: game.away.apRank,
        homeRank: game.home.apRank,
      };
    },
  },
  {
    id: "overrated_underrated",
    name: "Overrated, Underrated, Properly Rated",
    description:
      "Each host rates one coach or player from this week's PvP games.",
    requiredData: ["thisWeekPvp.games"],
    hasData(sheet) {
      if (sheet.thisWeekPvp.games.length === 0) {
        return { ok: false, reason: "No upcoming PvP game available" };
      }
      return { ok: true };
    },
    factsFor(sheet) {
      const game = sheet.thisWeekPvp.games[0];
      if (!game) return {};
      return {
        weekLabel: game.weekLabel,
        away: {
          coach: game.away.coach,
          team: game.away.team,
          record: game.away.record,
          apRank: game.away.apRank,
          elo: game.away.elo,
          leaders: game.away.seasonPlayerLeaders.slice(0, 3),
        },
        home: {
          coach: game.home.coach,
          team: game.home.team,
          record: game.home.record,
          apRank: game.home.apRank,
          elo: game.home.elo,
          leaders: game.home.seasonPlayerLeaders.slice(0, 3),
        },
      };
    },
  },
  {
    id: "record_watch",
    name: "Record Watch",
    description:
      "A league record broken or threatened, or a milestone within reach.",
    requiredData: ["records"],
    hasData(sheet) {
      if (!sheet.records.available || sheet.records.items.length === 0) {
        return { ok: false, reason: "No league records or record events available" };
      }
      return { ok: true };
    },
    factsFor(sheet) {
      return {
        records: sheet.records.items.slice(0, 6),
      };
    },
  },
];

// Only these bits are approved for the weekly live show.
const LIVE_BIT_IDS: readonly BitId[] = ["tape_room"];

export function requestedBitCount(sheet: FactSheet): number {
  const lastHuman = (sheet.lastPvpWeek?.games.length ?? 0) > 0;
  const thisHuman = (sheet.thisWeekPvp?.games.length ?? 0) > 0;
  if (lastHuman && thisHuman) return 1;
  if (lastHuman || thisHuman) return 2;
  return 3;
}

export function selectBitsForSheet(sheet: FactSheet, mode: BlitzV2Mode, previousBits: readonly string[] = []): BitPlan {
  if (mode === "showcase") {
    const selected: BitPlan["selected"] = [];
    const skipped: BitPlan["skipped"] = [];
    for (const def of BIT_REGISTRY) {
      const check = def.hasData(sheet);
      if (check.ok) {
        selected.push({
          id: def.id,
          name: def.name,
          description: def.description,
          facts: def.factsFor(sheet),
        });
      } else {
        skipped.push({ id: def.id, reason: check.reason ?? "Missing required data" });
      }
    }
    return { mode: "all", selected, skipped };
  }

  const pool = LIVE_BIT_IDS.map((id) => BIT_REGISTRY.find((b) => b.id === id)).filter(
    (b): b is BitDefinition => Boolean(b),
  );
  const offset = pool.length > 0 ? ((sheet.episodeWeekIndex % pool.length) + pool.length) % pool.length : 0;
  const rotated = [...pool.slice(offset), ...pool.slice(0, offset)];
  const count = requestedBitCount(sheet);
  const selected: BitPlan["selected"] = [];
  const skipped: BitPlan["skipped"] = [];
  for (const def of rotated) {
    const check = def.hasData(sheet);
    if (previousBits.includes(def.id)) {
      skipped.push({ id: def.id, reason: "Used in the previous delivered episode" });
    } else if (!check.ok) {
      skipped.push({ id: def.id, reason: check.reason ?? "Missing required data" });
    } else if (selected.length < count) {
      selected.push({ id: def.id, name: def.name, description: def.description, facts: def.factsFor(sheet) });
    }
  }
  return { mode: "single", selected, skipped };
}
