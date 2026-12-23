import { normalizeDisallowedDashes } from "@/lib/commentary/validateCopy";
import { AI_DISCLOSURE_TEXT } from "./disclosure";
import { stripAllSpeechTags } from "./speechTags";
import type { BlitzEpisodePacket, BlitzScript, BlitzSpeaker } from "./types";

const SPEAKER_DISPLAY: Record<BlitzSpeaker, string> = {
  moe: "Big Moe",
  ice: "Ice",
  vinny: "Vinny Castellano",
  dev: "Dev",
};

export function formatRuntimeLabel(durationSec: number | null | undefined): string {
  if (!durationSec || !Number.isFinite(durationSec) || durationSec <= 0) return "0:00";
  const mins = Math.floor(durationSec / 60);
  const secs = Math.round(durationSec % 60);
  return mins + ":" + String(secs).padStart(2, "0");
}

export function formatTranscriptText(script: BlitzScript): string {
  return script.turns
    .map((turn) => "**" + SPEAKER_DISPLAY[turn.speaker] + ":** " + normalizeDisallowedDashes(stripAllSpeechTags(turn.text)))
    .join("\n\n");
}

export function paginateTranscript(transcriptText: string, maxCharsPerPage = 1900): string[] {
  const clean = normalizeDisallowedDashes(transcriptText);
  if (clean.length <= maxCharsPerPage) return [clean];

  const paragraphs = clean.split(/\n\n+/);
  const pages: string[] = [];
  let current = "";

  for (const para of paragraphs) {
    const candidate = current ? current + "\n\n" + para : para;
    if (candidate.length <= maxCharsPerPage) {
      current = candidate;
    } else {
      if (current) pages.push(current);
      if (para.length <= maxCharsPerPage) {
        current = para;
      } else {
        for (let i = 0; i < para.length; i += maxCharsPerPage) {
          pages.push(para.slice(i, i + maxCharsPerPage));
        }
        current = "";
      }
    }
  }
  if (current) pages.push(current);
  return pages;
}

export function buildEpisodeEmbedDescription(
  script: BlitzScript,
  packet: BlitzEpisodePacket,
  options?: { isTextFallback?: boolean },
): string {
  const lines: string[] = [];
  if (options?.isTextFallback) {
    lines.push("*Audio synthesis was temporarily unavailable, so here are the full Show Notes and transcript.*");
    lines.push("");
  }

  lines.push("**On This Episode**");
  for (const bullet of script.showNotes.slice(0, 5)) {
    lines.push("• " + normalizeDisallowedDashes(bullet));
  }

  if (packet.vinny.upcomingPvp.length > 0) {
    lines.push("");
    lines.push("**Vinny's PvP Lines**");
    for (const line of packet.vinny.upcomingPvp) {
      const home = line.homeCoachName ? line.homeCoachName + " (" + line.homeTeamName + ")" : line.homeTeamName;
      const away = line.awayCoachName ? line.awayCoachName + " (" + line.awayTeamName + ")" : line.awayTeamName;
      const best = line.isBestBet ? "  ·  Lock of the Week: " + line.vinnyNote : "";
      lines.push("• " + home + " vs " + away + "  ·  " + line.spokenSpread + "  ·  O/U " + line.overUnder.toFixed(1) + best);
    }
  } else if (packet.vinny.cpuSpotlight) {
    const s = packet.vinny.cpuSpotlight;
    lines.push("");
    lines.push("**Vinny's CPU Spotlight**");
    lines.push(
      "• " +
        s.coachName +
        " (" +
        s.coachTeamName +
        ") vs " +
        s.cpuTeamName +
        "  ·  " +
        s.line.spokenSpread +
        "  ·  O/U " +
        s.line.overUnder.toFixed(1),
    );
  } else if (packet.vinny.futures && packet.vinny.futures.length > 0) {
    lines.push("");
    lines.push("**Vinny's Opening Futures**");
    for (const f of packet.vinny.futures.slice(0, 4)) {
      lines.push("• " + f.coach + " (" + f.team + "): " + f.titleOddsLabel + "  ·  Win Total " + f.seasonWinTotal.toFixed(1));
    }
  }

  lines.push("");
  lines.push("_" + AI_DISCLOSURE_TEXT + "_");

  const joined = normalizeDisallowedDashes(lines.join("\n"));
  return joined.length <= 3900 ? joined : joined.slice(0, 3897) + "...";
}
