import { AI_DISCLOSURE_TEXT, appendDisclosureTurn } from "./disclosure";
import type { BlitzEpisodePacket, BlitzScript, BlitzScriptTurn } from "./types";

/**
 * Deterministic grounded template script used only when XAI_API_KEY is missing.
 * Crafted to honor every host's Character Bible, zero anti-slop phrases, zero
 * disallowed dashes, strict numeric grounding, balanced turns, and mode budgets.
 */

function attachAgendaSegmentIds(script: BlitzScript, packet: BlitzEpisodePacket): BlitzScript {
  if (!packet.agenda || packet.agenda.segments.length === 0) return script;
  const required = packet.agenda.segments.filter((s) => !s.optional);
  if (required.length === 0) return script;

  const nonDisclosureIdx: number[] = [];
  script.turns.forEach((t, i) => {
    if (t.segment !== "disclosure" && t.text.trim() !== AI_DISCLOSURE_TEXT) {
      nonDisclosureIdx.push(i);
    }
  });

  const turns = script.turns.map((t) => ({ ...t }));
  const total = nonDisclosureIdx.length;
  for (let pos = 0; pos < total; pos += 1) {
    const segIdx = Math.min(
      required.length - 1,
      Math.floor((pos * required.length) / Math.max(1, total)),
    );
    turns[nonDisclosureIdx[pos]].agendaSegmentId = required[segIdx].id;
  }
  return { ...script, turns };
}

export function buildFallbackBlitzScript(packet: BlitzEpisodePacket): BlitzScript {
  return attachAgendaSegmentIds(buildFallbackBlitzScriptInner(packet), packet);
}

function buildFallbackBlitzScriptInner(packet: BlitzEpisodePacket): BlitzScript {
  const c0 = packet.coaches[0];
  const c1 = packet.coaches[1] ?? c0;
  const c2 = packet.coaches[2] ?? c0;
  const c3 = packet.coaches[3] ?? c1;

  const teamName = (c: typeof c0) => (c ? c.name + " and " + c.team : "the league");
  const eloLabel = (c: typeof c0) => (c?.elo != null ? String(c.elo) + " Elo" : "an even rating");
  const ovrLabel = (c: typeof c0) => (c?.ovr != null ? String(c.ovr) + " overall" : "a loaded roster");

  const firstPvp = packet.vinny.upcomingPvp[0];
  const spotlight = packet.vinny.cpuSpotlight;
  const firstFuture = packet.vinny.futures?.[0];
  const secondFuture = packet.vinny.futures?.[1];
  const firstGame = packet.lastWeek.results[0];
  const secondGame = packet.lastWeek.results[1] ?? firstGame;
  const firstRecruit = packet.recruiting[0]?.fact ?? null;

  const turns: BlitzScriptTurn[] = [];

  if (packet.mode === "preseason_pilot") {
    turns.push(
      {
        speaker: "moe",
        segment: "intro",
        text: "Listen. I am Marcus Big Moe Tolliver, and this desk is finally open for " + packet.seasonYear + " " + packet.weekLabel + ". Football is won with toughness, scheme, and nerve, and nobody is ducking smoke this year.",
      },
      {
        speaker: "ice",
        segment: "intro",
        text: "Respectfully, Moe, volume does not move the standings. I am Dana Ice Reyes. Let's check the Elo and the roster numbers before we crown anybody.",
      },
      {
        speaker: "vinny",
        segment: "intro",
        text: "Vinny Castellano here, straight from the Vegas desk. The line never lies, and every coach in this dynasty is about to find out what their number looks like on my board.",
      },
      {
        speaker: "dev",
        segment: "intro",
        text: "Devon Dev Brooks in the booth. Pulled it up: zero games played so far, plenty of talk already. I will keep the receipts.",
      },
      {
        speaker: "moe",
        segment: "rounds",
        text: "Here's my problem with your spreadsheets, Ice. Look at " + teamName(c0) + ". That program walks into " + packet.weekLabel + " carrying " + ovrLabel(c0) + " and real physicality. You cannot measure that on a chart.",
      },
      {
        speaker: "ice",
        segment: "rounds",
        text: "Actually, we can. " + teamName(c0) + " sits at " + eloLabel(c0) + " right now, and " + teamName(c1) + " checks in with " + ovrLabel(c1) + ". Early sample size is zero, so roster strength does the heavy lifting.",
      },
      {
        speaker: "dev",
        segment: "rounds",
        text: "Pulled it up: " + teamName(c2) + " opens at " + ovrLabel(c2) + " with " + eloLabel(c2) + ". That puts real pressure on the top of the table.",
      },
      {
        speaker: "moe",
        segment: "rounds",
        text: "I'm telling you, " + teamName(c3) + " is the dark horse everybody is sleeping on. Wait until the fourth quarter hits and see who folds.",
      },
      {
        speaker: "ice",
        segment: "rounds",
        text: "Nope. " + teamName(c3) + " still has to prove it against live human coaches. Efficiency wins this league, not loud locker room speeches.",
      },
      {
        speaker: "dev",
        segment: "rounds",
        text: firstRecruit
          ? "Pulled it up: on the recruiting trail, " + firstRecruit + ". That is live from the board."
          : "Pulled it up: every registered coach is locked in for " + packet.seasonYear + ", and the recruiting board is already active.",
      },
      {
        speaker: "vinny",
        segment: "vinny",
        text: firstPvp
          ? "Time for the board. Our lookahead headline is " + firstPvp.homeTeamName + " against " + firstPvp.awayTeamName + ". I have " + firstPvp.spokenSpread + (firstPvp.overUnder !== null ? " with the total at " + firstPvp.overUnder.toFixed(1) : "") + ". My Lock of the Week is " + firstPvp.vinnyNote + "."
          : firstFuture
            ? "Time for the opening futures board. " + firstFuture.coach + " and " + firstFuture.team + " open at " + firstFuture.titleOddsLabel + " with a season win total of " + firstFuture.seasonWinTotal.toFixed(1) + ". These are opening futures grounded in roster strength."
            : "Time for the opening board. Every coach starts at zero wins, and the price starts moving the moment kickoff hits.",
      },
      {
        speaker: "moe",
        segment: "vinny",
        text: "Vegas nonsense already, odds guy? You really think that number holds once the pads start popping in " + packet.seasonYear + "?",
      },
      {
        speaker: "vinny",
        segment: "vinny",
        text: secondFuture
          ? "Moe, the market respects talent. " + secondFuture.coach + " and " + secondFuture.team + " sit at " + secondFuture.titleOddsLabel + " with a win total of " + secondFuture.seasonWinTotal.toFixed(1) + ". Fade me if you dare."
          : "Moe, the line never lies. Keep your ticket stub because I keep receipts all season.",
      },
      {
        speaker: "ice",
        segment: "vinny",
        text: "Elo and the futures market agree on the top tier right now. The real separation starts when head to head games hit the ledger.",
      },
      {
        speaker: "dev",
        segment: "close",
        text: "Receipts logged for " + packet.seasonYear + " " + packet.weekLabel + ". Nobody can delete their preseason takes now.",
      },
      {
        speaker: "moe",
        segment: "close",
        text: "Give me " + teamName(c0) + " to set the tone early. Play tough, hit somebody, and prove the spreadsheet wrong.",
      },
      {
        speaker: "ice",
        segment: "close",
        text: "I am backing " + teamName(c1) + " to lead the Elo table after the opening stretch. Clean execution wins.",
      },
      {
        speaker: "vinny",
        segment: "close",
        text: "Cash the opening board and protect your bankroll. See you when the real scores hit the ticker.",
      },
    );
  } else if (packet.mode === "preseason") {
    turns.push(
      {
        speaker: "moe",
        segment: "cold_open",
        text: "Listen. " + packet.weekLabel + " for " + packet.seasonYear + " is here, and " + teamName(c0) + " enters with " + ovrLabel(c0) + ". No excuses left once kickoff arrives.",
      },
      {
        speaker: "ice",
        segment: "cold_open",
        text: "Let's check the Elo. " + teamName(c0) + " opens at " + eloLabel(c0) + ", while " + teamName(c1) + " carries " + ovrLabel(c1) + ".",
      },
      {
        speaker: "dev",
        segment: "rounds",
        text: "Pulled it up: zero completed games on the ledger, so every program is still unbeaten on paper.",
      },
      {
        speaker: "moe",
        segment: "rounds",
        text: "Here's my problem. Everybody wants to crown the roster rating, yet " + teamName(c2) + " has the toughness to steal a road game.",
      },
      {
        speaker: "ice",
        segment: "rounds",
        text: "Respectfully, " + teamName(c2) + " sits at " + ovrLabel(c2) + ". Talent edges show up quickly once conference play starts.",
      },
      {
        speaker: "vinny",
        segment: "vinny",
        text: firstPvp
          ? "Opening board is live: " + firstPvp.spokenSpread + (firstPvp.overUnder !== null ? " with a total of " + firstPvp.overUnder.toFixed(1) : "") + ". My Lock of the Week is " + firstPvp.vinnyNote + "."
          : firstFuture
            ? "Opening futures are posted: " + firstFuture.coach + " and " + firstFuture.team + " open at " + firstFuture.titleOddsLabel + " with a win total of " + firstFuture.seasonWinTotal.toFixed(1) + "."
            : "Opening board is posted for " + packet.weekLabel + ". The line never lies.",
      },
      {
        speaker: "moe",
        segment: "vinny",
        text: "I'm telling you, odds guy, somebody is blowing up that opening number right away.",
      },
      {
        speaker: "vinny",
        segment: "vinny",
        text: "Receipts. Bring me a ticket when they actually cover.",
      },
      {
        speaker: "dev",
        segment: "rounds",
        text: firstRecruit
          ? "Pulled it up: " + firstRecruit + "."
          : "Pulled it up: recruiting boards are open across the league for " + packet.seasonYear + ".",
      },
      {
        speaker: "ice",
        segment: "close",
        text: "I am watching " + teamName(c1) + " to post the sharpest opening efficiency.",
      },
      {
        speaker: "moe",
        segment: "close",
        text: "Give me " + teamName(c0) + " to make an immediate statement.",
      },
      {
        speaker: "vinny",
        segment: "close",
        text: "Lock in your tickets and meet me back here after the first final whistle.",
      },
    );
  } else {
    const g1Text = firstGame
      ? firstGame.homeTeam + " " + firstGame.homeScore + " over " + firstGame.awayTeam + " " + firstGame.awayScore
      : packet.weekLabel + " action across the league";
    const g2Text = secondGame
      ? secondGame.homeTeam + " " + secondGame.homeScore + ", " + secondGame.awayTeam + " " + secondGame.awayScore
      : g1Text;

    turns.push(
      {
        speaker: "moe",
        segment: "cold_open",
        text: "Listen. We are into " + packet.weekLabel + " of " + packet.seasonYear + ", and I am still hot about " + g1Text + ". Tell me that finish was not pure robbery.",
      },
      {
        speaker: "ice",
        segment: "cold_open",
        text: "Respectfully, Moe, nobody got robbed. Let's check the Elo: " + teamName(c0) + " sits at " + eloLabel(c0) + " because execution travels every single week.",
      },
      {
        speaker: "dev",
        segment: "cold_open",
        text: "Pulled it up: final score was " + g1Text + ". The scoreboard does not care about your blood pressure, Moe.",
      },
      {
        speaker: "moe",
        segment: "rounds",
        text: "Here's my problem with you, spreadsheet. Watch the film on " + teamName(c1) + ". One late break flips the entire night and you call it math.",
      },
      {
        speaker: "ice",
        segment: "rounds",
        text: "The numbers say " + teamName(c1) + " is at " + eloLabel(c1) + " with " + ovrLabel(c1) + ". Repeatability beats emotion every Saturday.",
      },
      {
        speaker: "dev",
        segment: "rounds",
        text: "Pulled it up: " + g2Text + ". That result moved the standings and tightened the race.",
      },
      {
        speaker: "moe",
        segment: "rounds",
        text: "I'm telling you, " + teamName(c2) + " plays tougher than their ranking. You cannot dismiss grit when the fourth quarter gets ugly.",
      },
      {
        speaker: "ice",
        segment: "rounds",
        text: "Nope. " + teamName(c2) + " sits at " + eloLabel(c2) + ". If the defense holds up, the rating will climb on its own.",
      },
      {
        speaker: "vinny",
        segment: "vinny",
        text: "Receipts. My season record stands at " + packet.vinny.seasonRecord.ats + " against the spread and " + packet.vinny.seasonRecord.ou + " on totals. The line never lies.",
      },
      {
        speaker: "dev",
        segment: "vinny",
        text: packet.vinny.gradedPicks.length > 0
          ? "Pulled it up: last board had " + packet.vinny.gradedPicks[0].matchup + " finish " + packet.vinny.gradedPicks[0].finalScore + ", graded " + packet.vinny.gradedPicks[0].atsResult + " against the spread."
          : "Pulled it up: Vinny's ledger is clean and ready for this slate.",
      },
      {
        speaker: "vinny",
        segment: "vinny",
        text: firstPvp
          ? "Here is the " + packet.weekLabel + " board. " + firstPvp.homeTeamName + " hosts " + firstPvp.awayTeamName + " at " + firstPvp.spokenSpread + (firstPvp.overUnder !== null ? ", total " + firstPvp.overUnder.toFixed(1) : "") + ". My Lock of the Week is " + firstPvp.vinnyNote + "."
          : spotlight
            ? "We have a CPU chalk week on the slate, so my CPU spotlight is " + spotlight.coachName + " and " + spotlight.coachTeamName + " against " + spotlight.cpuTeamName + ". Line is " + spotlight.line.spokenSpread + (spotlight.line.overUnder !== null ? ", total " + spotlight.line.overUnder.toFixed(1) : "") + ", Lock of the Week is " + spotlight.line.vinnyNote + "."
            : "Board is quiet this week with no user versus user matchups on the schedule.",
      },
      {
        speaker: "moe",
        segment: "vinny",
        text: "Odds guy, you are begging to get burned with that price. Somebody is covering by two scores and ruining your afternoon.",
      },
      {
        speaker: "vinny",
        segment: "vinny",
        text: "Moe, nobody got robbed last week, they just failed to cover. Put your pick on the record if you want smoke.",
      },
      {
        speaker: "ice",
        segment: "vinny",
        text: "Elo agrees with the favorite, though the total leaves room for a shootout if turnovers stay low.",
      },
      {
        speaker: "dev",
        segment: "rounds",
        text: firstRecruit
          ? "Pulled it up: recruiting note for " + packet.weekLabel + ", " + firstRecruit + "."
          : "Pulled it up: " + teamName(c3) + " checks in at " + eloLabel(c3) + " heading into " + packet.weekLabel + ".",
      },
      {
        speaker: "moe",
        segment: "close",
        text: "Rapid fire for " + packet.weekLabel + ": I am riding with " + teamName(c0) + " to win ugly and silence the booth.",
      },
      {
        speaker: "ice",
        segment: "close",
        text: "I am taking " + teamName(c1) + " to post the cleanest efficiency line of the week.",
      },
      {
        speaker: "vinny",
        segment: "close",
        text: "Trust the Lock of the Week and cash your tickets. See you next advance.",
      },
      {
        speaker: "dev",
        segment: "close",
        text: "All picks saved to the ledger. Good luck explaining yourselves next week.",
      },
    );
  }

  const showNotes = [
    packet.weekLabel + " desk breakdown with Big Moe, Ice, Vinny Castellano, and Dev.",
    c0 ? "Spotlight on " + teamName(c0) + " (" + eloLabel(c0) + ")." : "Full league Elo and roster check.",
    firstPvp
      ? "Vinny's board: " + firstPvp.spokenSpread + (firstPvp.overUnder !== null ? " (O/U " + firstPvp.overUnder.toFixed(1) + ")" : "") + ", Lock of the Week " + firstPvp.vinnyNote + "."
      : spotlight
        ? "CPU chalk week spotlight: " + spotlight.coachName + " (" + spotlight.coachTeamName + ") vs " + spotlight.cpuTeamName + "."
        : "Vinny's opening board and receipts for " + packet.seasonYear + ".",
  ];

  const built = appendDisclosureTurn({
    title: "The Chaos Blitz Room: " + packet.weekLabel,
    summary:
      "Big Moe, Ice, Vinny Castellano, and Dev break down " +
      packet.weekLabel +
      " in Chaos Dynasty with Elo receipts and Vinny's board.",
    showNotes,
    turns,
  });

  if (packet.mode !== "preseason_pilot" && packet.mode !== "preseason") return built;
  const deElo = (text: string): string =>
    text
      .replace(/(\d[\d,]*) Elo\b/g, "$1 overall rating")
      .replace(/\bElo table\b/g, "ratings table")
      .replace(/\bElo\b/g, "team rating")
      .replace(/\belo\b/g, "team rating");
  return {
    ...built,
    title: deElo(built.title),
    summary: deElo(built.summary),
    showNotes: built.showNotes.map(deElo),
    turns: built.turns.map((t) => ({ ...t, text: deElo(t.text) })),
  };
}
