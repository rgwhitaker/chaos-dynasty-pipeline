import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as fontkit from "fontkit";
import type { Font } from "fontkit";
import sharp from "sharp";
import type { NewsletterPacket } from "@/lib/newsletter/packet";
import type { NewsletterEditorial } from "@/lib/newsletter/render";
import { loadTeamLogo } from "./teamLogos";

const POSTER_WIDTH = 1200;
const POSTER_HEIGHT = 675;
const LOGO_SIZE = 72;
const SMALL_LOGO_SIZE = 56;

export interface NewsletterPosterInput {
  editionBadge: string;
  editionKind: "weekly" | "season_preview";
  headline: string;
  subhead: string;
  leaderCard?: {
    label: string;
    teamName?: string;
    coachName: string;
    metric: string;
  };
  moverCard?: {
    teamName?: string;
    coachName: string;
    ratingChange: number;
    rankChange: number;
  };
  marqueeCard?: {
    awayTeamName: string;
    homeTeamName: string;
    awayProbPct?: number;
    homeProbPct?: number;
  };
}

const ROBOTO_FONT_DIRECTORY = join(
  process.cwd(),
  "node_modules",
  "@fontsource",
  "roboto",
  "files",
);

function openPosterFont(fileName: string): Font {
  const font = fontkit.create(readFileSync(join(ROBOTO_FONT_DIRECTORY, fileName)));
  if (!("layout" in font)) {
    throw new Error(`Unsupported poster font collection: ${fileName}`);
  }
  return font;
}

const REGULAR_FONT = openPosterFont("roboto-latin-400-normal.woff");
const BOLD_FONT = openPosterFont("roboto-latin-700-normal.woff");

function cleanText(value: string, limit = 120): string {
  const compact = value.replace(/\s+/g, " ").trim();
  return compact.length > limit ? `${compact.slice(0, limit - 1)}…` : compact || "n/a";
}

function measureText(text: string, font: Font, size: number): number {
  const scale = size / font.unitsPerEm;
  const run = font.layout(text);
  return run.positions.reduce((sum, p) => sum + p.xAdvance, 0) * scale;
}

function wrapLines(text: string, font: Font, size: number, maxWidth: number, maxLines: number): string[] {
  const words = text.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  if (words.length === 0) return ["n/a"];

  const lines: string[] = [];
  let current = "";

  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    const candidate = current ? `${current} ${word}` : word;
    if (measureText(candidate, font, size) <= maxWidth || !current) {
      current = candidate;
    } else {
      lines.push(current);
      if (lines.length === maxLines - 1) {
        current = words.slice(i).join(" ");
        break;
      }
      current = word;
    }
  }
  if (current) lines.push(current);

  return lines.slice(0, maxLines).map((line) => {
    if (measureText(line, font, size) <= maxWidth) return line;
    const chars = Array.from(line);
    let trimmed = line;
    while (chars.length > 1 && measureText(`${trimmed}…`, font, size) > maxWidth) {
      chars.pop();
      trimmed = chars.join("").trimEnd();
    }
    return `${trimmed}…`;
  });
}

function svgText(
  value: string,
  x: number,
  y: number,
  options: {
    size?: number;
    color?: string;
    weight?: number;
    limit?: number;
    maxWidth?: number;
    anchor?: "start" | "middle" | "end";
  } = {},
): string {
  const size = options.size ?? 18;
  const font = (options.weight ?? 400) >= 600 ? BOLD_FONT : REGULAR_FONT;
  const scale = size / font.unitsPerEm;
  let text = cleanText(value, options.limit ?? 90);
  let run = font.layout(text);
  const width = () => run.positions.reduce((sum, p) => sum + p.xAdvance, 0) * scale;
  if (options.maxWidth !== undefined && width() > options.maxWidth) {
    const chars = Array.from(text);
    while (chars.length > 1 && width() > options.maxWidth) {
      chars.pop();
      text = `${chars.join("").trimEnd()}…`;
      run = font.layout(text);
    }
  }

  let cursorX = x;
  const advance = width();
  if (options.anchor === "middle") cursorX -= advance / 2;
  else if (options.anchor === "end") cursorX -= advance;

  const paths = run.glyphs.map((glyph, index) => {
    const pos = run.positions[index];
    const gx = cursorX + pos.xOffset * scale;
    const gy = y - pos.yOffset * scale;
    cursorX += pos.xAdvance * scale;
    const path = glyph.path.toSVG();
    return path
      ? `<path d="${path}" transform="translate(${gx} ${gy}) scale(${scale} ${-scale})"/>`
      : "";
  });
  return `<g fill="${options.color ?? "#f4f6f8"}">${paths.join("")}</g>`;
}

function initialsBadgeSvg(teamName: string, x: number, y: number, size: number): string {
  const words = teamName.trim().split(/\s+/).filter(Boolean);
  const initials =
    words.length >= 2
      ? `${words[0][0] ?? ""}${words[1][0] ?? ""}`.toUpperCase()
      : teamName.slice(0, 3).toUpperCase();
  return [
    `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="14" fill="#253140" stroke="#3c4c60" stroke-width="1.5"/>`,
    svgText(initials || "n/a", x + size / 2, y + size * 0.62, {
      size: Math.round(size * 0.34),
      weight: 700,
      color: "#d8e2ec",
      anchor: "middle",
    }),
  ].join("");
}

async function prepareLogoOverlay(
  teamName: string | undefined,
  left: number,
  top: number,
  size: number,
): Promise<sharp.OverlayOptions | undefined> {
  if (!teamName) return undefined;
  const raw = await loadTeamLogo(teamName);
  if (!raw) return undefined;
  const resized = await sharp(raw)
    .resize(size, size, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();
  return { input: resized, left, top };
}

export function buildPosterInputFromPacket(
  packet: NewsletterPacket,
  editorial: NewsletterEditorial,
  options?: {
    periodDisplayName?: string;
    topTalentTeam?: { teamName: string; ownerName?: string; lineupAverage: number };
  },
): NewsletterPosterInput {
  const editionBadge =
    packet.editionKind === "season_preview"
      ? `${packet.season} · SEASON PREVIEW`
      : `${packet.season} · ${(options?.periodDisplayName ?? packet.periodText).toUpperCase()}`;

  let leaderCard: NewsletterPosterInput["leaderCard"];
  if (packet.elo?.leader) {
    leaderCard = {
      label: "ELO #1",
      teamName: packet.elo.leader.teamName,
      coachName: packet.elo.leader.coachName,
      metric: `${Math.round(packet.elo.leader.rating)} ELO`,
    };
  } else if (packet.editionKind === "season_preview" && options?.topTalentTeam) {
    leaderCard = {
      label: "TALENT #1",
      teamName: options.topTalentTeam.teamName,
      coachName: options.topTalentTeam.ownerName ?? options.topTalentTeam.teamName,
      metric: `${options.topTalentTeam.lineupAverage.toFixed(1)} LINEUP OVR`,
    };
  }

  let moverCard: NewsletterPosterInput["moverCard"];
  if (packet.elo?.topRiser) {
    const teamMatch = packet.elo.rankings.find(
      (r) => r.coachName === packet.elo!.topRiser!.coachName,
    );
    moverCard = {
      teamName: teamMatch?.teamName,
      coachName: packet.elo.topRiser.coachName,
      ratingChange: packet.elo.topRiser.ratingChange,
      rankChange: packet.elo.topRiser.rankChange,
    };
  }

  let marqueeCard: NewsletterPosterInput["marqueeCard"];
  if (packet.slate?.marquee) {
    const m = packet.slate.marquee;
    marqueeCard = {
      awayTeamName: m.away.teamName,
      homeTeamName: m.home.teamName,
      ...(m.awayWinProbability !== undefined
        ? { awayProbPct: Math.round(m.awayWinProbability * 100) }
        : {}),
      ...(m.homeWinProbability !== undefined
        ? { homeProbPct: Math.round(m.homeWinProbability * 100) }
        : {}),
    };
  }

  return {
    editionBadge,
    editionKind: packet.editionKind,
    headline: editorial.headline,
    subhead: editorial.subhead,
    ...(leaderCard ? { leaderCard } : {}),
    ...(moverCard ? { moverCard } : {}),
    ...(marqueeCard ? { marqueeCard } : {}),
  };
}

export async function renderNewsletterPoster(
  input: NewsletterPosterInput,
): Promise<Buffer> {
  const cardTop = 415;
  const cardHeight = 220;
  const cardWidth = 360;
  const cardGap = 24;
  const leftMargin = 36;

  const card1X = leftMargin;
  const card2X = leftMargin + cardWidth + cardGap;
  const card3X = leftMargin + (cardWidth + cardGap) * 2;

  const [leaderLogo, moverLogo, awayLogo, homeLogo] = await Promise.all([
    prepareLogoOverlay(input.leaderCard?.teamName, card1X + 24, cardTop + 68, LOGO_SIZE),
    prepareLogoOverlay(input.moverCard?.teamName, card2X + 24, cardTop + 68, LOGO_SIZE),
    prepareLogoOverlay(input.marqueeCard?.awayTeamName, card3X + 48, cardTop + 56, SMALL_LOGO_SIZE),
    prepareLogoOverlay(input.marqueeCard?.homeTeamName, card3X + cardWidth - 48 - SMALL_LOGO_SIZE, cardTop + 56, SMALL_LOGO_SIZE),
  ]);

  const headlineLines = wrapLines(input.headline, BOLD_FONT, 44, POSTER_WIDTH - 80, 2);
  const subheadLines = wrapLines(input.subhead, REGULAR_FONT, 22, POSTER_WIDTH - 80, 2);

  const badgeBg = input.editionKind === "season_preview" ? "#6b4f1d" : "#8b2635";
  const badgeText = cleanText(input.editionBadge, 36);
  const badgeWidth = Math.min(440, Math.max(200, Math.ceil(measureText(badgeText, BOLD_FONT, 17)) + 36));

  const card1Svg = (() => {
    const label = input.leaderCard?.label ?? "ELO #1";
    const base = [
      `<rect x="${card1X}" y="${cardTop}" width="${cardWidth}" height="${cardHeight}" rx="18" fill="#151d27" stroke="#2c3a4b" stroke-width="2"/>`,
      svgText(label, card1X + 24, cardTop + 36, { size: 15, weight: 700, color: "#e5b84b" }),
    ];
    if (!input.leaderCard) {
      base.push(svgText("n/a", card1X + cardWidth / 2, cardTop + 135, { size: 36, weight: 700, color: "#5e6d7e", anchor: "middle" }));
      return base.join("");
    }
    if (!leaderLogo && input.leaderCard.teamName) {
      base.push(initialsBadgeSvg(input.leaderCard.teamName, card1X + 24, cardTop + 68, LOGO_SIZE));
    }
    const textX = input.leaderCard.teamName ? card1X + 114 : card1X + 24;
    const textMax = input.leaderCard.teamName ? cardWidth - 134 : cardWidth - 48;
    base.push(
      svgText(input.leaderCard.coachName, textX, cardTop + 98, {
        size: 26,
        weight: 700,
        color: "#f4f6f8",
        maxWidth: textMax,
      }),
      svgText(input.leaderCard.teamName ?? "League Leader", textX, cardTop + 130, {
        size: 18,
        color: "#a7b5c6",
        maxWidth: textMax,
      }),
      svgText(input.leaderCard.metric, card1X + 24, cardTop + 188, {
        size: 24,
        weight: 700,
        color: "#55c978",
        maxWidth: cardWidth - 48,
      }),
    );
    return base.join("");
  })();

  const card2Svg = (() => {
    const base = [
      `<rect x="${card2X}" y="${cardTop}" width="${cardWidth}" height="${cardHeight}" rx="18" fill="#151d27" stroke="#2c3a4b" stroke-width="2"/>`,
      svgText("BIGGEST MOVER", card2X + 24, cardTop + 36, { size: 15, weight: 700, color: "#55c978" }),
    ];
    if (!input.moverCard) {
      base.push(svgText("n/a", card2X + cardWidth / 2, cardTop + 135, { size: 36, weight: 700, color: "#5e6d7e", anchor: "middle" }));
      return base.join("");
    }
    if (!moverLogo && input.moverCard.teamName) {
      base.push(initialsBadgeSvg(input.moverCard.teamName, card2X + 24, cardTop + 68, LOGO_SIZE));
    }
    const textX = input.moverCard.teamName ? card2X + 114 : card2X + 24;
    const textMax = input.moverCard.teamName ? cardWidth - 134 : cardWidth - 48;
    const delta = Math.round(input.moverCard.ratingChange);
    const deltaLabel = delta >= 0 ? `+${delta} ELO` : `${delta} ELO`;
    const rankStr =
      input.moverCard.rankChange > 0
        ? `▲ ${input.moverCard.rankChange} spot${input.moverCard.rankChange === 1 ? "" : "s"}`
        : input.moverCard.rankChange < 0
          ? `▼ ${Math.abs(input.moverCard.rankChange)} spot${Math.abs(input.moverCard.rankChange) === 1 ? "" : "s"}`
          : "Holding rank";
    base.push(
      svgText(input.moverCard.coachName, textX, cardTop + 98, {
        size: 26,
        weight: 700,
        color: "#f4f6f8",
        maxWidth: textMax,
      }),
      svgText(input.moverCard.teamName ?? "Chaos Dynasty", textX, cardTop + 130, {
        size: 18,
        color: "#a7b5c6",
        maxWidth: textMax,
      }),
      svgText(`${deltaLabel} · ${rankStr}`, card2X + 24, cardTop + 188, {
        size: 22,
        weight: 700,
        color: delta >= 0 ? "#55c978" : "#f05252",
        maxWidth: cardWidth - 48,
      }),
    );
    return base.join("");
  })();

  const card3Svg = (() => {
    const base = [
      `<rect x="${card3X}" y="${cardTop}" width="${cardWidth}" height="${cardHeight}" rx="18" fill="#151d27" stroke="#2c3a4b" stroke-width="2"/>`,
      svgText("GAME OF THE WEEK", card3X + 24, cardTop + 36, { size: 15, weight: 700, color: "#69b3ff" }),
    ];
    if (!input.marqueeCard) {
      base.push(svgText("n/a", card3X + cardWidth / 2, cardTop + 135, { size: 36, weight: 700, color: "#5e6d7e", anchor: "middle" }));
      return base.join("");
    }
    if (!awayLogo) {
      base.push(initialsBadgeSvg(input.marqueeCard.awayTeamName, card3X + 48, cardTop + 56, SMALL_LOGO_SIZE));
    }
    if (!homeLogo) {
      base.push(
        initialsBadgeSvg(
          input.marqueeCard.homeTeamName,
          card3X + cardWidth - 48 - SMALL_LOGO_SIZE,
          cardTop + 56,
          SMALL_LOGO_SIZE,
        ),
      );
    }
    base.push(
      svgText("@", card3X + cardWidth / 2, cardTop + 94, {
        size: 26,
        weight: 700,
        color: "#8fa0b5",
        anchor: "middle",
      }),
      svgText(
        `${input.marqueeCard.awayTeamName} @ ${input.marqueeCard.homeTeamName}`,
        card3X + cardWidth / 2,
        cardTop + 150,
        {
          size: 19,
          weight: 700,
          color: "#f4f6f8",
          anchor: "middle",
          maxWidth: cardWidth - 36,
        },
      ),
    );
    const probText =
      input.marqueeCard.awayProbPct !== undefined && input.marqueeCard.homeProbPct !== undefined
        ? `${input.marqueeCard.awayProbPct}% vs ${input.marqueeCard.homeProbPct}%`
        : "Projected matchup";
    base.push(
      svgText(probText, card3X + cardWidth / 2, cardTop + 188, {
        size: 20,
        weight: 700,
        color: "#69b3ff",
        anchor: "middle",
        maxWidth: cardWidth - 36,
      }),
    );
    return base.join("");
  })();

  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${POSTER_WIDTH}" height="${POSTER_HEIGHT}" viewBox="0 0 ${POSTER_WIDTH} ${POSTER_HEIGHT}">`,
    "<defs>",
    '<linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#0b1017"/><stop offset="100%" stop-color="#141e2b"/></linearGradient>',
    '<linearGradient id="accent" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#b8293d"/><stop offset="50%" stop-color="#e5b84b"/><stop offset="100%" stop-color="#3b82f6"/></linearGradient>',
    "</defs>",
    `<rect width="${POSTER_WIDTH}" height="${POSTER_HEIGHT}" fill="url(#bg)"/>`,
    `<rect x="0" y="0" width="${POSTER_WIDTH}" height="8" fill="url(#accent)"/>`,
    // Masthead
    svgText("THE DAILY DRIVE", 36, 68, { size: 42, weight: 700, color: "#ffffff" }),
    svgText("CHAOS DYNASTY WEEKLY", 38, 96, { size: 16, weight: 700, color: "#e5b84b" }),
    // Edition badge
    `<rect x="${POSTER_WIDTH - 36 - badgeWidth}" y="34" width="${badgeWidth}" height="42" rx="10" fill="${badgeBg}"/>`,
    svgText(badgeText, POSTER_WIDTH - 36 - badgeWidth / 2, 61, {
      size: 17,
      weight: 700,
      color: "#ffffff",
      anchor: "middle",
      maxWidth: badgeWidth - 20,
    }),
    `<line x1="36" y1="118" x2="${POSTER_WIDTH - 36}" y2="118" stroke="#263344" stroke-width="2"/>`,
    // Lead headline (up to 2 lines)
    ...headlineLines.map((line, idx) =>
      svgText(line, 36, 186 + idx * 54, {
        size: 44,
        weight: 700,
        color: "#f8fafc",
        maxWidth: POSTER_WIDTH - 72,
      }),
    ),
    // Subhead (up to 2 lines)
    ...subheadLines.map((line, idx) =>
      svgText(line, 36, 314 + idx * 32, {
        size: 22,
        color: "#b4c1d0",
        maxWidth: POSTER_WIDTH - 72,
      }),
    ),
    card1Svg,
    card2Svg,
    card3Svg,
    "</svg>",
  ].join("");

  const composites = [leaderLogo, moverLogo, awayLogo, homeLogo].filter(
    (entry): entry is sharp.OverlayOptions => entry !== undefined,
  );

  let pipeline = sharp(Buffer.from(svg));
  if (composites.length > 0) {
    pipeline = pipeline.composite(composites);
  }
  return pipeline.png().toBuffer();
}
