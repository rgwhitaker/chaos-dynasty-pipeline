import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as fontkit from "fontkit";
import type { Font } from "fontkit";
import sharp from "sharp";
import type {
  RecruitingEventItem,
  WeeklyRecruitingHighlights,
} from "@/lib/recruiting/news";
import { loadTeamLogo } from "./teamLogos";

const POSTER_WIDTH = 1000;
const PAGE_PADDING = 24;
const HEADER_HEIGHT = 128;
const LOGO_SIZE = 44;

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

function cleanText(value: string, limit: number): string {
  const compact = value.replace(/\s+/g, " ").trim();
  return compact.length > limit ? `${compact.slice(0, limit - 1)}...` : compact || "-";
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
  let text = cleanText(value, options.limit ?? 56);
  const font = (options.weight ?? 400) >= 600 ? BOLD_FONT : REGULAR_FONT;
  const scale = (options.size ?? 18) / font.unitsPerEm;
  let run = font.layout(text);
  const width = () => run.positions.reduce((sum, pos) => sum + pos.xAdvance, 0) * scale;
  if (options.maxWidth !== undefined && width() > options.maxWidth) {
    const chars = Array.from(text);
    do {
      chars.pop();
      text = `${chars.join("")}...`;
      run = font.layout(text);
    } while (chars.length > 0 && width() > options.maxWidth);
  }
  const advance = width();
  let cursorX = x;
  if (options.anchor === "middle") cursorX -= advance / 2;
  else if (options.anchor === "end") cursorX -= advance;

  const paths = run.glyphs.map((glyph, index) => {
    const position = run.positions[index];
    const glyphX = cursorX + position.xOffset * scale;
    const glyphY = y - position.yOffset * scale;
    cursorX += position.xAdvance * scale;
    const path = glyph.path.toSVG();
    return path
      ? `<path d="${path}" transform="translate(${glyphX} ${glyphY}) scale(${scale} ${-scale})"/>`
      : "";
  });
  return `<g fill="${options.color ?? "#f4f6f8"}">${paths.join("")}</g>`;
}

function teamInitials(teamName: string): string {
  const words = teamName
    .replace(/[^a-zA-Z0-9\s]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return "?";
  if (words.length === 1) return words[0].slice(0, 3).toUpperCase();
  return words
    .slice(0, 3)
    .map((w) => w[0])
    .join("")
    .toUpperCase();
}

function initialsBadgeSvg(teamName: string, x: number, y: number, size: number): string {
  const cx = x + size / 2;
  const cy = y + size / 2;
  return [
    `<circle cx="${cx}" cy="${cy}" r="${size / 2}" fill="#1f2c3f" stroke="#3c506d" stroke-width="1.5"/>`,
    svgText(teamInitials(teamName), cx, cy + 5, {
      size: Math.round(size * 0.34),
      weight: 700,
      color: "#d8e3f0",
      anchor: "middle",
      limit: 4,
    }),
  ].join("");
}

function starPolygon(cx: number, cy: number, outerR: number, color: string): string {
  const innerR = outerR * 0.45;
  const pts: string[] = [];
  for (let i = 0; i < 10; i += 1) {
    const r = i % 2 === 0 ? outerR : innerR;
    const angle = (Math.PI / 5) * i - Math.PI / 2;
    pts.push(`${(cx + r * Math.cos(angle)).toFixed(1)},${(cy + r * Math.sin(angle)).toFixed(1)}`);
  }
  return `<polygon points="${pts.join(" ")}" fill="${color}"/>`;
}

function starsRowSvg(stars: number, x: number, cy: number): string {
  const clamped = Math.max(1, Math.min(5, Math.round(stars)));
  const color = clamped >= 5 ? "#fbbf24" : clamped === 4 ? "#60a5fa" : "#94a3b8";
  const parts: string[] = [];
  for (let i = 0; i < clamped; i += 1) {
    parts.push(starPolygon(x + i * 15, cy, 6.2, color));
  }
  return parts.join("");
}

function deltaSvg(delta: number | undefined, x: number, cy: number): string {
  if (delta === undefined || delta === 0) return "";
  const up = delta > 0;
  const color = up ? "#34d399" : "#f87171";
  const tri = up
    ? `<polygon points="${x},${cy - 5} ${x - 5},${cy + 4} ${x + 5},${cy + 4}" fill="${color}"/>`
    : `<polygon points="${x},${cy + 5} ${x - 5},${cy - 4} ${x + 5},${cy - 4}" fill="${color}"/>`;
  return (
    tri +
    svgText(String(Math.abs(delta)), x + 9, cy + 5, {
      size: 14,
      weight: 700,
      color,
    })
  );
}

async function prepareLogoComposite(
  teamName: string,
  left: number,
  top: number,
  size: number,
): Promise<{ overlay?: sharp.OverlayOptions; fallbackSvg?: string }> {
  const logo = await loadTeamLogo(teamName);
  if (!logo) {
    return { fallbackSvg: initialsBadgeSvg(teamName, left, top, size) };
  }
  const resized = await sharp(logo)
    .resize(size, size, {
      fit: "contain",
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .png()
    .toBuffer();
  return { overlay: { input: resized, left: Math.round(left), top: Math.round(top) } };
}

function posterShell(width: number, height: number, title: string, subtitle: string, bodySvg: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#0b1220"/>
      <stop offset="100%" stop-color="#111b2e"/>
    </linearGradient>
    <linearGradient id="hdr" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#16243d"/>
      <stop offset="100%" stop-color="#1f3559"/>
    </linearGradient>
  </defs>
  <rect width="${width}" height="${height}" fill="url(#bg)"/>
  <rect x="0" y="0" width="${width}" height="${HEADER_HEIGHT}" fill="url(#hdr)"/>
  <rect x="0" y="${HEADER_HEIGHT - 3}" width="${width}" height="3" fill="#3b82f6"/>
  ${svgText(title, PAGE_PADDING, 56, { size: 30, weight: 700, color: "#f8fafc", maxWidth: width - PAGE_PADDING * 2 })}
  ${svgText(subtitle, PAGE_PADDING, 92, { size: 17, weight: 400, color: "#93c5fd", maxWidth: width - PAGE_PADDING * 2 })}
  ${bodySvg}
</svg>`;
}

export interface RenderedPoster {
  attachment: Buffer;
  name: string;
}

export async function renderRecruitingClassPoster(
  h: WeeklyRecruitingHighlights,
): Promise<RenderedPoster> {
  const rows = h.leagueStandings;
  const rowHeight = 68;
  const rowGap = 10;
  const footerHeight = 56;
  const contentHeight = Math.max(1, rows.length) * (rowHeight + rowGap) + 20;
  const height = HEADER_HEIGHT + contentHeight + footerHeight + PAGE_PADDING;

  const classPart = h.classYear ? `CLASS OF ${h.classYear}` : `SEASON ${h.season}`;
  const title = `RECRUITING · ${classPart} · ${h.periodText.toUpperCase()}`;
  const subtitle = `Chaos Dynasty League Class Standings · ${rows.length} League Team${rows.length === 1 ? "" : "s"}`;

  const overlays: sharp.OverlayOptions[] = [];
  const rowSvgs: string[] = [];

  for (let i = 0; i < rows.length; i += 1) {
    const team = rows[i];
    const y = HEADER_HEIGHT + 16 + i * (rowHeight + rowGap);
    const logoX = PAGE_PADDING + 84;
    const logoY = y + Math.round((rowHeight - LOGO_SIZE) / 2);
    const logoResult = await prepareLogoComposite(team.teamName, logoX, logoY, LOGO_SIZE);
    if (logoResult.overlay) overlays.push(logoResult.overlay);

    const rankText = team.rank > 0 ? `#${team.rank}` : "NR";
    const ownerLabel = team.ownerName ? ` · ${team.ownerName}` : "";
    const starsBreakdown = `${team.commits.five_star}x 5*   ${team.commits.four_star}x 4*   ${team.commits.three_star}x 3*   (${team.commits.total} total)`;

    rowSvgs.push(
      [
        `<rect x="${PAGE_PADDING}" y="${y}" width="${POSTER_WIDTH - PAGE_PADDING * 2}" height="${rowHeight}" rx="10" fill="#162236" stroke="#253652" stroke-width="1"/>`,
        svgText(rankText, PAGE_PADDING + 22, y + 41, {
          size: 24,
          weight: 700,
          color: team.rank > 0 && team.rank <= 10 ? "#fbbf24" : "#e2e8f0",
        }),
        deltaSvg(team.rankDelta, PAGE_PADDING + 64, y + 34),
        logoResult.fallbackSvg ?? "",
        svgText(`${team.teamName}${ownerLabel}`, logoX + LOGO_SIZE + 16, y + 30, {
          size: 20,
          weight: 700,
          color: "#f8fafc",
          maxWidth: 420,
        }),
        svgText(starsBreakdown, logoX + LOGO_SIZE + 16, y + 53, {
          size: 14,
          weight: 400,
          color: "#94a3b8",
          maxWidth: 460,
        }),
        svgText(`${team.points.toFixed(1)} pts`, POSTER_WIDTH - PAGE_PADDING - 18, y + 41, {
          size: 21,
          weight: 700,
          color: "#60a5fa",
          anchor: "end",
        }),
      ].join(""),
    );
  }

  if (rows.length === 0) {
    rowSvgs.push(
      svgText("No league recruiting class data yet.", PAGE_PADDING + 12, HEADER_HEIGHT + 52, {
        size: 18,
        color: "#94a3b8",
      }),
    );
  }

  const nationalSummary =
    h.nationalTop.length > 0
      ? `National Top 5: ${h.nationalTop.map((t) => `#${t.rank} ${t.teamName} (${t.points.toFixed(1)})`).join("  ·  ")}`
      : "National standings will appear after sync.";

  const footerY = height - footerHeight + 10;
  rowSvgs.push(
    `<line x1="${PAGE_PADDING}" y1="${footerY - 14}" x2="${POSTER_WIDTH - PAGE_PADDING}" y2="${footerY - 14}" stroke="#253652" stroke-width="1"/>`,
    svgText(nationalSummary, PAGE_PADDING, footerY + 14, {
      size: 13,
      color: "#94a3b8",
      maxWidth: POSTER_WIDTH - PAGE_PADDING * 2,
      limit: 140,
    }),
  );

  const svg = posterShell(POSTER_WIDTH, height, title, subtitle, rowSvgs.join(""));
  let image = sharp(Buffer.from(svg)).png();
  if (overlays.length > 0) {
    image = image.composite(overlays);
  }
  const attachment = await image.toBuffer();
  return {
    attachment,
    name: `recruiting-classes-s${h.season}.png`,
  };
}

export async function renderRecruitingCommitPoster(
  h: WeeklyRecruitingHighlights,
  events: readonly RecruitingEventItem[],
): Promise<RenderedPoster> {
  const maxRows = 8;
  const visible = events.slice(0, maxRows);
  const overflow = Math.max(0, events.length - visible.length);
  const rowHeight = 66;
  const rowGap = 10;
  const footerHeight = overflow > 0 ? 44 : 20;
  const contentHeight = Math.max(1, visible.length) * (rowHeight + rowGap) + 20;
  const height = HEADER_HEIGHT + contentHeight + footerHeight + PAGE_PADDING;

  const classPart = h.classYear ? `CLASS OF ${h.classYear}` : `SEASON ${h.season}`;
  const title = `RECRUITING WIRE · ${classPart}`;
  const subtitle = `${h.periodText} · ${events.length} League Commitment Event${events.length === 1 ? "" : "s"}`;

  const overlays: sharp.OverlayOptions[] = [];
  const rowSvgs: string[] = [];

  for (let i = 0; i < visible.length; i += 1) {
    const ev = visible[i];
    const y = HEADER_HEIGHT + 16 + i * (rowHeight + rowGap);
    const schoolForLogo = ev.teamName ?? ev.previousTeamName ?? "Unknown";
    const logoX = POSTER_WIDTH - PAGE_PADDING - LOGO_SIZE - 16;
    const logoY = y + Math.round((rowHeight - LOGO_SIZE) / 2);
    const logoResult = await prepareLogoComposite(schoolForLogo, logoX, logoY, LOGO_SIZE);
    if (logoResult.overlay) overlays.push(logoResult.overlay);

    const rankStr = ev.nationalRank > 0 ? `#${ev.nationalRank} Nat` : "";
    let tagText = "COMMIT";
    let tagBg = "#1d4ed8";
    if (ev.kind === "flip") {
      tagText = ev.previousTeamName ? `FLIP FROM ${ev.previousTeamName.toUpperCase()}` : "FLIP";
      tagBg = "#b45309";
    } else if (ev.kind === "decommit") {
      tagText = ev.previousTeamName
        ? `DECOMMIT FROM ${ev.previousTeamName.toUpperCase()}`
        : "DECOMMIT";
      tagBg = "#b91c1c";
    } else if (ev.kind === "sign") {
      tagText = "SIGNED";
      tagBg = "#047857";
    } else if (ev.transfer) {
      tagText = ev.transferFrom ? `TRANSFER FROM ${ev.transferFrom.toUpperCase()}` : "TRANSFER";
      tagBg = "#6d28d9";
    }

    const destLabel = ev.teamName ?? ev.previousTeamName ?? "Open";

    rowSvgs.push(
      [
        `<rect x="${PAGE_PADDING}" y="${y}" width="${POSTER_WIDTH - PAGE_PADDING * 2}" height="${rowHeight}" rx="10" fill="#162236" stroke="#253652" stroke-width="1"/>`,
        starsRowSvg(ev.stars, PAGE_PADDING + 22, y + 24),
        svgText(`${ev.position} ${ev.name}`, PAGE_PADDING + 104, y + 29, {
          size: 19,
          weight: 700,
          color: "#f8fafc",
          maxWidth: 370,
        }),
        svgText(rankStr, PAGE_PADDING + 104, y + 51, {
          size: 13,
          color: "#94a3b8",
        }),
        `<rect x="${PAGE_PADDING + 220}" y="${y + 36}" width="260" height="22" rx="6" fill="${tagBg}"/>`,
        svgText(tagText, PAGE_PADDING + 230, y + 51, {
          size: 11,
          weight: 700,
          color: "#f8fafc",
          maxWidth: 240,
          limit: 34,
        }),
        // Arrow pointing to destination school
        `<path d="M 520 ${y + 33} L 548 ${y + 33} M 541 ${y + 27} L 549 ${y + 33} L 541 ${y + 39}" stroke="#60a5fa" stroke-width="2.5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`,
        svgText(destLabel, logoX - 16, y + 39, {
          size: 19,
          weight: 700,
          color: "#e2e8f0",
          anchor: "end",
          maxWidth: 320,
        }),
        logoResult.fallbackSvg ?? "",
      ].join(""),
    );
  }

  if (visible.length === 0) {
    rowSvgs.push(
      svgText("No league recruiting events to display.", PAGE_PADDING + 12, HEADER_HEIGHT + 52, {
        size: 18,
        color: "#94a3b8",
      }),
    );
  }

  if (overflow > 0) {
    rowSvgs.push(
      svgText(`+${overflow} more event${overflow === 1 ? "" : "s"}`, PAGE_PADDING + 12, height - 24, {
        size: 15,
        weight: 700,
        color: "#93c5fd",
      }),
    );
  }

  const svg = posterShell(POSTER_WIDTH, height, title, subtitle, rowSvgs.join(""));
  let image = sharp(Buffer.from(svg)).png();
  if (overlays.length > 0) {
    image = image.composite(overlays);
  }
  const attachment = await image.toBuffer();
  return {
    attachment,
    name: `recruiting-commits-s${h.season}.png`,
  };
}

export async function renderTeamRecruitingBoardPoster(
  h: WeeklyRecruitingHighlights,
  teamKey: number,
): Promise<RenderedPoster> {
  const standing = h.leagueStandings.find((s) => s.teamKey === teamKey);
  const board = h.teamBoards[teamKey];
  const teamName = standing?.teamName ?? `Team ${teamKey}`;
  const owner = standing?.ownerName ? ` (${standing.ownerName})` : "";
  const rankStr = standing && standing.rank > 0 ? `#${standing.rank} Nat` : "Unranked";
  const ptsStr = standing ? `${standing.points.toFixed(1)} pts` : "0.0 pts";

  const commits = (board?.commits ?? []).slice(0, 10);
  const targets = (board?.targets ?? []).slice(0, 10);
  const rowsCount = Math.max(commits.length, targets.length, 1);
  const lineHeight = 36;
  const height = HEADER_HEIGHT + 72 + rowsCount * lineHeight + 36;

  const title = `${teamName.toUpperCase()}${owner.toUpperCase()}`;
  const subtitle = `${rankStr} · ${ptsStr} · ${h.periodText} · ${board?.commits.length ?? 0} Commits / ${board?.targets.length ?? 0} Top Targets`;

  const overlays: sharp.OverlayOptions[] = [];
  const logoResult = await prepareLogoComposite(
    teamName,
    POSTER_WIDTH - PAGE_PADDING - 72,
    28,
    72,
  );
  if (logoResult.overlay) overlays.push(logoResult.overlay);

  const colWidth = (POSTER_WIDTH - PAGE_PADDING * 3) / 2;
  const leftX = PAGE_PADDING;
  const rightX = PAGE_PADDING * 2 + colWidth;
  const listTop = HEADER_HEIGHT + 58;

  const parts: string[] = [
    logoResult.fallbackSvg ?? "",
    `<rect x="${leftX}" y="${HEADER_HEIGHT + 16}" width="${colWidth}" height="${height - HEADER_HEIGHT - 36}" rx="10" fill="#162236" stroke="#253652" stroke-width="1"/>`,
    `<rect x="${rightX}" y="${HEADER_HEIGHT + 16}" width="${colWidth}" height="${height - HEADER_HEIGHT - 36}" rx="10" fill="#162236" stroke="#253652" stroke-width="1"/>`,
    svgText(`COMMITS (${board?.commits.length ?? 0})`, leftX + 16, HEADER_HEIGHT + 44, {
      size: 16,
      weight: 700,
      color: "#60a5fa",
    }),
    svgText(`TOP TARGETS (${board?.targets.length ?? 0})`, rightX + 16, HEADER_HEIGHT + 44, {
      size: 16,
      weight: 700,
      color: "#34d399",
    }),
  ];

  if (commits.length === 0) {
    parts.push(
      svgText("No commits yet.", leftX + 16, listTop + 20, { size: 15, color: "#94a3b8" }),
    );
  } else {
    commits.forEach((r, idx) => {
      const y = listTop + idx * lineHeight + 20;
      const rank = r.national_rank > 0 ? `#${r.national_rank}` : "";
      const tag = r.transfer ? " [TR]" : r.signed ? " [S]" : "";
      parts.push(
        svgText(`${r.stars}* ${r.position} ${r.name}${tag}`, leftX + 16, y, {
          size: 15,
          weight: 700,
          color: "#f8fafc",
          maxWidth: colWidth - 95,
        }),
        svgText(rank, leftX + colWidth - 16, y, {
          size: 14,
          color: "#94a3b8",
          anchor: "end",
        }),
      );
    });
  }

  if (targets.length === 0) {
    parts.push(
      svgText("No leading targets.", rightX + 16, listTop + 20, { size: 15, color: "#94a3b8" }),
    );
  } else {
    targets.forEach((r, idx) => {
      const y = listTop + idx * lineHeight + 20;
      const stage = r.stage || "Open";
      parts.push(
        svgText(`${r.stars}* ${r.position} ${r.name}`, rightX + 16, y, {
          size: 15,
          weight: 700,
          color: "#f8fafc",
          maxWidth: colWidth - 115,
        }),
        svgText(stage, rightX + colWidth - 16, y, {
          size: 13,
          color: "#94a3b8",
          anchor: "end",
        }),
      );
    });
  }

  const svg = posterShell(POSTER_WIDTH, height, title, subtitle, parts.join(""));
  let image = sharp(Buffer.from(svg)).png();
  if (overlays.length > 0) {
    image = image.composite(overlays);
  }
  const attachment = await image.toBuffer();
  return {
    attachment,
    name: `recruiting-board-${teamKey}.png`,
  };
}
