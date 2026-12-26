import type {
  NewsletterPacket,
  NewsletterResultGame,
  NewsletterSectionId,
  NewsletterSlateGame,
} from "@/lib/newsletter/packet";

export interface NewsletterEditorial {
  headline: string;
  subhead: string;
  sections: Partial<Record<NewsletterSectionId, string>>;
  storylineCallouts: string[];
}

const MAX_SECTION_CHARS = 1900;
const MAX_FRONT_PAGE_CHARS = 4000;

function trimTo(value: string, max: number): string {
  const clean = value.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

function fitSectionLines(headerLines: string[], itemLines: string[], maxChars = MAX_SECTION_CHARS): string {
  const header = headerLines.filter(Boolean).join("\n");
  if (itemLines.length === 0) return header.slice(0, maxChars);

  const kept: string[] = [];
  let length = header.length;

  for (let i = 0; i < itemLines.length; i += 1) {
    const line = itemLines[i];
    const remainingAfter = itemLines.length - (i + 1);
    const suffix = remainingAfter > 0 ? `\n…and ${remainingAfter} more` : "";
    const candidateLen = length + (length > 0 ? 1 : 0) + line.length + suffix.length;
    if (candidateLen > maxChars) {
      const remaining = itemLines.length - i;
      const moreLine = `…and ${remaining} more`;
      if (length + (length > 0 ? 1 : 0) + moreLine.length <= maxChars) {
        kept.push(moreLine);
      } else if (kept.length > 0) {
        kept.pop();
        kept.push(`…and ${remaining + 1} more`);
      }
      break;
    }
    kept.push(line);
    length += (length > 0 ? 1 : 0) + line.length;
  }

  return [header, ...kept].filter(Boolean).join("\n").slice(0, maxChars);
}

function rankPrefix(rank?: number): string {
  return rank ? `#${rank} ` : "";
}

function teamLabel(team: { teamName: string; ownerName?: string }): string {
  return team.ownerName ? `${team.teamName} (${team.ownerName})` : team.teamName;
}

function formatResultLine(game: NewsletterResultGame): string {
  const awayStr = `${rankPrefix(game.away.rankAtGame)}${teamLabel(game.away.team)} ${game.away.score}`;
  const homeStr = `${rankPrefix(game.home.rankAtGame)}${teamLabel(game.home.team)} ${game.home.score}`;
  let upsetTag = "";
  if (game.upset) {
    if (game.upset.basis === "elo" && game.upset.underdogWinProbability !== undefined) {
      upsetTag = `: UPSET (${Math.round(game.upset.underdogWinProbability * 100)}% pregame)`;
    } else {
      upsetTag = ": UPSET";
    }
  }
  return `- ${awayStr} @ ${homeStr}${upsetTag}`;
}

function formatSlateLine(game: NewsletterSlateGame, isMarquee: boolean): string {
  const prefix = game.gameOfTheWeek ? "- Game of the Week: " : isMarquee ? "⭐ " : "- ";
  const matchup = `**${teamLabel(game.away)} @ ${teamLabel(game.home)}**`;
  if (game.finalScore) {
    return `${prefix}${matchup}: Final ${game.finalScore.away} to ${game.finalScore.home}`;
  }
  const parts: string[] = [];
  if (game.awayWinProbability !== undefined && game.homeWinProbability !== undefined) {
    const awayPct = Math.round(game.awayWinProbability * 100);
    const homePct = Math.round(game.homeWinProbability * 100);
    parts.push(`Win prob: ${game.away.teamName} ${awayPct}% / ${game.home.teamName} ${homePct}%`);
  }
  if (game.talent && game.talent.awayLineupAverage !== null && game.talent.homeLineupAverage !== null) {
    parts.push(
      `Lineup OVR: ${game.talent.awayLineupAverage.toFixed(1)} vs ${game.talent.homeLineupAverage.toFixed(1)}`,
    );
  }
  if (game.headToHead) {
    const { awayWins, homeWins, ties } = game.headToHead;
    const tiePart = ties > 0 ? `-${ties}` : "";
    parts.push(`H2H: ${awayWins}-${homeWins}${tiePart}${game.rivalry ? " (Rivalry)" : ""}`);
  }
  return parts.length > 0 ? `${prefix}${matchup}: ${parts.join(" · ")}` : `${prefix}${matchup}`;
}

export function buildFallbackEditorial(packet: NewsletterPacket): NewsletterEditorial {
  const topUpset = packet.results?.upsets[0];
  const topRiser = packet.elo?.topRiser;
  const marquee = packet.slate?.marquee;

  let headline: string;
  if (packet.editionKind === "season_preview") {
    headline = trimTo(`The Daily Drive: ${packet.season} Season Preview`, 90);
  } else if (topUpset) {
    const winner =
      topUpset.winnerTeamKey === topUpset.home.team.teamKey
        ? topUpset.home.team.teamName
        : topUpset.away.team.teamName;
    const loser =
      topUpset.winnerTeamKey === topUpset.home.team.teamKey
        ? topUpset.away.team.teamName
        : topUpset.home.team.teamName;
    headline = trimTo(`${winner} Stuns ${loser} in ${packet.recap?.weekLabel ?? packet.editionLabel ?? packet.periodText}`, 90);
  } else if (topRiser) {
    const delta = Math.round(topRiser.ratingChange);
    headline = trimTo(`${topRiser.coachName} Surges +${delta} in Chaos Elo`, 90);
  } else if (marquee) {
    headline = trimTo(`${marquee.away.teamName} at ${marquee.home.teamName} Headlines ${packet.editionLabel ?? packet.periodText}`, 90);
  } else {
    headline = trimTo(`The Daily Drive: ${packet.editionLabel ?? packet.periodText}`, 90);
  }

  const subheadParts: string[] = [];
  if (packet.recap) {
    subheadParts.push(`${packet.recap.weekLabel} recap`);
  } else if (packet.editionKind === "season_preview") {
    subheadParts.push(`${packet.season} kickoff outlook`);
  }
  if (packet.elo?.leader) {
    subheadParts.push(`${packet.elo.leader.coachName} leads Elo at ${Math.round(packet.elo.leader.rating)}`);
  }
  if (marquee) {
    subheadParts.push(`Game of the Week: ${marquee.away.teamName} @ ${marquee.home.teamName}`);
  }
  const subhead = trimTo(
    subheadParts.length > 0 ? subheadParts.join(" · ") : `Chaos Dynasty coverage for ${packet.editionLabel ?? packet.periodText}.`,
    160,
  );

  const sections: Partial<Record<NewsletterSectionId, string>> = {};
  if (packet.results) {
    const totalGames = packet.results.games.length + packet.results.userVsCpu.length;
    const upsetNote =
      packet.results.upsets.length > 0
        ? ` including ${packet.results.upsets.length} upset${packet.results.upsets.length === 1 ? "" : "s"}`
        : "";
    sections.results = trimTo(
      `${totalGames} league game${totalGames === 1 ? "" : "s"} in the books for ${packet.recap?.weekLabel ?? packet.editionLabel ?? packet.periodText}${upsetNote}.`,
      240,
    );
  }
  if (packet.standouts && packet.standouts.length > 0) {
    const first = packet.standouts[0];
    sections.standouts = trimTo(
      `${first.playerName} (${first.teamName}) headlines this edition's standout performances.`,
      240,
    );
  }
  if (packet.elo?.leader) {
    const riserNote = packet.elo.topRiser
      ? ` ${packet.elo.topRiser.coachName} posted the biggest jump (+${Math.round(packet.elo.topRiser.ratingChange)}).`
      : "";
    sections.elo = trimTo(
      `${packet.elo.leader.coachName} holds the #1 spot at ${Math.round(packet.elo.leader.rating)}.${riserNote}`,
      240,
    );
  }
  if (packet.recruiting) {
    sections.recruiting = trimTo("The latest commits, class rankings, and recruiting battles across the dynasty.", 240);
  }
  if (packet.rumors && packet.rumors.length > 0) {
    const top = packet.rumors[0];
    sections.rumors = trimTo(
      `${top.recruitName} and ${top.subjectTeamName} lead this week's Rumor Mill chatter.`,
      240,
    );
  }
  if (packet.slate) {
    sections.slate = trimTo(
      marquee
        ? `${marquee.away.teamName} @ ${marquee.home.teamName} leads a ${packet.slate.games.length}-game user slate.`
        : `${packet.slate.games.length} user matchup${packet.slate.games.length === 1 ? "" : "s"} on deck.`,
      240,
    );
  }
  if (packet.storylines && packet.storylines.length > 0) {
    sections.storylines = trimTo(packet.storylines[0].text, 240);
  }

  const storylineCallouts = (packet.storylines ?? [])
    .slice(0, 3)
    .map((s) => trimTo(s.text, 160));

  return {
    headline,
    subhead,
    sections,
    storylineCallouts,
  };
}

export function renderNewsletterSections(
  packet: NewsletterPacket,
  editorial: NewsletterEditorial,
): Partial<Record<NewsletterSectionId, string>> {
  const rendered: Partial<Record<NewsletterSectionId, string>> = {};

  if (packet.results) {
    const headerLines = [
      `**🏈 ${packet.recap?.weekLabel ?? packet.editionLabel ?? packet.periodText} Results**`,
      editorial.sections.results ? `*${editorial.sections.results}*` : "",
    ];
    const items: string[] = [];
    for (const g of packet.results.games) {
      items.push(formatResultLine(g));
    }
    if (packet.results.userVsCpu.length > 0) {
      if (items.length > 0) items.push("**vs. CPU**");
      for (const g of packet.results.userVsCpu) {
        items.push(formatResultLine(g));
      }
    }
    if (packet.results.unplayedCount && packet.results.unplayedCount > 0) {
      items.push(`_${packet.results.unplayedCount} game${packet.results.unplayedCount === 1 ? "" : "s"} not yet played._`);
    }
    rendered.results = fitSectionLines(headerLines, items);
  }

  if (packet.standouts && packet.standouts.length > 0) {
    const headerLines = [
      "**🌟 Standout Performances**",
      editorial.sections.standouts ? `*${editorial.sections.standouts}*` : "",
    ];
    const items = packet.standouts.map((s) => {
      if (s.source === "heisman") {
        const moveStr =
          s.movement && s.movement !== 0
            ? ` (${s.movement > 0 ? `+${s.movement}` : s.movement})`
            : "";
      const stat = s.statLine?.trim() ? `: ${s.statLine.trim()}` : "";
      return `- **Heisman Watch #${s.heismanRank ?? "?"}${moveStr}:** ${s.playerName} (${s.position}, ${s.teamName})${stat}`;
      }
      const stat = s.statLine?.trim() ? `: ${s.statLine.trim()}` : "";
      return `- **${s.award ?? "Player of the Week"}:** ${s.playerName} (${s.position}, ${s.teamName})${stat}`;
    });
    rendered.standouts = fitSectionLines(headerLines, items);
  }

  if (packet.elo) {
    const headerLines = [
      `**📈 Chaos Elo Power Rankings${packet.elo.weekLabel ? ` (${packet.elo.weekLabel})` : ""}**`,
      editorial.sections.elo ? `*${editorial.sections.elo}*` : "",
    ];
    const items: string[] = [];
    if (packet.elo.topRiser) {
      const d = Math.round(packet.elo.topRiser.ratingChange);
      items.push(`🔥 **Top Riser:** ${packet.elo.topRiser.coachName} (+${d})`);
    }
    if (packet.elo.topFaller) {
      const d = Math.round(packet.elo.topFaller.ratingChange);
      items.push(`📉 **Biggest Drop:** ${packet.elo.topFaller.coachName} (${d})`);
    }
    for (const r of packet.elo.rankings) {
      const delta = Math.round(r.ratingChange);
      const deltaStr = delta > 0 ? ` (+${delta})` : delta < 0 ? ` (${delta})` : "";
      const teamSuffix = r.teamName ? ` · ${r.teamName}` : "";
      items.push(`${r.rank}. **${r.coachName}**${teamSuffix}: **${Math.round(r.rating)}**${deltaStr} (${r.record})`);
    }
    rendered.elo = fitSectionLines(headerLines, items);
  }

  if (packet.recruiting) {
    const headerLines = [
      "**🎯 Recruiting Trail**",
      editorial.sections.recruiting ? `*${editorial.sections.recruiting}*` : "",
    ];
    const recLines = packet.recruiting.markdown.split("\n").filter((l) => l.trim().length > 0);
    rendered.recruiting = fitSectionLines(headerLines, recLines);
  }

  if (packet.records) {
    const headerLines = [
      "**🏆 Record Book Watch**",
      editorial.sections.records ? `*${editorial.sections.records}*` : "",
    ];
    const recordLines = packet.records.markdown.split("\n").filter((l) => l.trim().length > 0);
    rendered.records = fitSectionLines(headerLines, recordLines);
  }

  if (packet.rumors && packet.rumors.length > 0) {
    const headerLines = [
      "**🗣️ Rumor Mill**",
      editorial.sections.rumors ? `*${editorial.sections.rumors}*` : "",
    ];
    const items = packet.rumors.map((r) => `- **${r.headline}:** ${r.text}`);
    rendered.rumors = fitSectionLines(headerLines, items);
  }

  if (packet.slate) {
    const headerLines = [
      `**🗓️ Upcoming Slate (${packet.editionLabel ?? packet.periodText})**`,
      editorial.sections.slate ? `*${editorial.sections.slate}*` : "",
    ];
    const marqueeKey = packet.slate.marquee?.gameKey;
    const items = packet.slate.games.map((g) => formatSlateLine(g, g.gameKey === marqueeKey));
    rendered.slate = fitSectionLines(headerLines, items);
  }

  if (packet.storylines && packet.storylines.length > 0) {
    const headerLines = [
      "**📰 Dynasty Storylines**",
      editorial.sections.storylines ? `*${editorial.sections.storylines}*` : "",
    ];
    const items = packet.storylines.map((s) => `- ${s.text}`);
    rendered.storylines = fitSectionLines(headerLines, items);
  }

  return rendered;
}

export function formatFrontPageText(
  packet: NewsletterPacket,
  editorial: NewsletterEditorial,
): string {
  const blocks: string[] = [];

  if (editorial.subhead) {
    blocks.push(`*${editorial.subhead}*`);
  }

  const leadBlurbs: string[] = [];
  if (packet.results && editorial.sections.results) {
    leadBlurbs.push(`**Recap:** ${editorial.sections.results}`);
  }
  if (packet.elo && editorial.sections.elo) {
    leadBlurbs.push(`**Elo Watch:** ${editorial.sections.elo}`);
  }
  if (packet.slate && editorial.sections.slate) {
    leadBlurbs.push(`**On Deck:** ${editorial.sections.slate}`);
  }
  if (packet.recruiting && editorial.sections.recruiting && leadBlurbs.length < 3) {
    leadBlurbs.push(`**Recruiting:** ${editorial.sections.recruiting}`);
  }
  if (leadBlurbs.length > 0) {
    blocks.push(leadBlurbs.join("\n"));
  }

  const callouts =
    editorial.storylineCallouts.length > 0
      ? editorial.storylineCallouts
      : (packet.storylines ?? []).slice(0, 3).map((s) => s.text);

  if (callouts.length > 0) {
    blocks.push(
      "**Storylines to Watch**\n" + callouts.slice(0, 3).map((c) => `• ${c}`).join("\n"),
    );
  }

  blocks.push("_Use the buttons below to read individual sections or browse previous editions._");

  const combined = blocks.join("\n\n");
  if (combined.length <= MAX_FRONT_PAGE_CHARS) return combined;
  return `${combined.slice(0, MAX_FRONT_PAGE_CHARS - 1).trimEnd()}…`;
}
