import sharp from "sharp";
import { generateImage } from "@/lib/grok/client";
import type { RosterTalentReport, TeamTalent } from "@/lib/roster/talent";

/** Create a JPEG illustration of a comparison. The text report remains the source of truth. */
export async function generateRosterTalentImage(
  report: RosterTalentReport,
  teams: readonly TeamTalent[] = report.teams,
  subject = "roster talent",
): Promise<Buffer> {
  const leaders = teams.slice(0, 3);
  if (!leaders.length) throw new Error("No roster data is available to illustrate.");
  const image = await generateImage({ feature: "roster_talent" }, [
    `A dramatic widescreen college football broadcast graphic titled "${report.season} ${subject.toUpperCase()}".`,
    "It shows a podium in a packed stadium at night, with these teams in order and no others:",
    ...leaders.map((team, index) => `${index + 1}. "${team.teamName}"`),
    "Dress a faceless helmeted player in each team's traditional colors.",
    "Use only the title, rank numbers, and team names as text, spelled exactly as given.",
    "No other words, statistics, official logos, or real people.",
  ].join("\n"), "16:9");
  return sharp(image.buffer).jpeg({ quality: 88 }).toBuffer();
}
