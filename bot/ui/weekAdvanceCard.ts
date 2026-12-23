import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as fontkit from "fontkit";
import type { Font } from "fontkit";
import sharp from "sharp";
import { getWeekByIndex, getWeekName } from "@/lib/weekSchedule";
import { loadTeamLogo } from "./teamLogos";

export const CARD_WIDTH = 1200;
export const CARD_HEIGHT = 900;
export const HERO_HEIGHT = 300;
export const PULSE_AREA_TOP = 118;
export const PULSE_AREA_BOTTOM = 278;
export const PULSE_TILE_HEIGHT = 48;

const COLORS = {
  bg0: "#10151b",
  bg1: "#1b222b",
  card: "#171e26",
  cardStroke: "#303a46",
  gold: "#f6d37b",
  goldBg: "#392f1c",
  goldStroke: "#ad8c42",
  muted: "#aeb7c2",
  muted2: "#8f99a6",
  white: "#f4f6f8",
  green: "#55c978",
  orange: "#ff9f5a",
  blue: "#60a5fa",
} as const;

export type WeekAdvanceCalloutAccent = "gold" | "orange" | "green" | "blue";

export interface WeekAdvancePulseTile {
  key: string;
  value: string;
  sub?: string;
  teamName?: string;
  /** Slot 1 compact one-line layout (v4 style): no sub column, starts right after key. */
  oneLine?: boolean;
}

export interface WeekAdvanceMatchupRow {
  teamName: string;
  coachName: string;
  site?: "HOME" | "AWAY" | "BYE";
  opponentName?: string;
  opponentRank?: number;
  isUserVsUser?: boolean;
  /** Fallback text when site is unknown (e.g. Member.opponent). */
  fallbackOpponentText?: string;
}

export interface WeekAdvanceProgramRow {
  teamName: string;
  coachName: string;
  recruitingSummary?: string;
}

export interface WeekAdvanceCallout {
  key: string;
  title: string;
  body: string;
  accent: WeekAdvanceCalloutAccent;
  logoTeamName?: string;
  /** "note" renders as a flat, borderless editorial margin note (non-interactive). */
  variant?: "card" | "note";
}

export interface WeekAdvanceCardInput {
  dynastyName?: string;
  previousWeek: number;
  currentWeek: number;
  deadline?: string;
  pulseTiles: WeekAdvancePulseTile[];
  bodyMode: "matchups" | "programs";
  matchups?: WeekAdvanceMatchupRow[];
  programs?: WeekAdvanceProgramRow[];
  callouts: WeekAdvanceCallout[];
}

export interface CardLogoLayer {
  teamName: string;
  x: number;
  y: number;
  size: number;
}

const ROBOTO_FONT_DIRECTORY = join(
  process.cwd(),
  "node_modules",
  "@fontsource",
  "roboto",
  "files",
);

function openCardFont(fileName: string): Font {
  const font = fontkit.create(readFileSync(join(ROBOTO_FONT_DIRECTORY, fileName)));
  if (!("layout" in font)) {
    throw new Error(`Unsupported card font collection: ${fileName}`);
  }
  return font;
}

const FONTS: Record<400 | 500 | 700 | 900, Font> = {
  400: openCardFont("roboto-latin-400-normal.woff"),
  500: openCardFont("roboto-latin-500-normal.woff"),
  700: openCardFont("roboto-latin-700-normal.woff"),
  900: openCardFont("roboto-latin-900-normal.woff"),
};

function pickFont(weight = 400): Font {
  if (weight >= 800) return FONTS[900];
  if (weight >= 600) return FONTS[700];
  if (weight >= 500) return FONTS[500];
  return FONTS[400];
}

export function escapeSvgText(value: string): string {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

interface TextStyle {
  size?: number;
  weight?: number;
  color?: string;
  anchor?: "start" | "middle" | "end";
  spacing?: number;
  opacity?: number;
  maxWidth?: number;
}

export function measureCardText(value: string, options: TextStyle = {}): number {
  const font = pickFont(options.weight);
  const size = options.size ?? 18;
  const scale = size / font.unitsPerEm;
  const text = String(value);
  const run = font.layout(text);
  let width = run.positions.reduce((sum, pos) => sum + pos.xAdvance, 0) * scale;
  if (options.spacing) {
    width += options.spacing * Math.max(0, Array.from(text).length - 1);
  }
  return width;
}

function sanitizeForFont(value: string, font: Font): string {
  const replaced = value
    .replace(/\s*→\s*/g, " to ")
    .replace(/(\d)★/g, "$1-star")
    .replace(/★/g, "*");
  return Array.from(replaced)
    .map((ch) => {
      const cp = ch.codePointAt(0);
      if (cp === undefined || font.hasGlyphForCodePoint(cp)) return ch;
      if (ch === "–" || ch === "—") return "-";
      return "";
    })
    .join("");
}

function fitTextWithEllipsis(value: string, options: TextStyle): string {
  const font = pickFont(options.weight);
  const compact = sanitizeForFont(value, font).replace(/\s+/g, " ").trim();
  if (options.maxWidth === undefined || measureCardText(compact, options) <= options.maxWidth) {
    return compact;
  }
  const chars = Array.from(compact);
  while (chars.length > 0) {
    chars.pop();
    const candidate = `${chars.join("").trimEnd()}…`;
    if (measureCardText(candidate, options) <= options.maxWidth) {
      return candidate;
    }
  }
  return "…";
}

function renderGlyphText(
  value: string,
  x: number,
  y: number,
  options: TextStyle,
  renderedTexts: string[],
): string {
  const text = fitTextWithEllipsis(value, options);
  renderedTexts.push(text);
  const font = pickFont(options.weight);
  const size = options.size ?? 18;
  const scale = size / font.unitsPerEm;
  const spacing = options.spacing ?? 0;
  const total = measureCardText(text, { ...options, maxWidth: undefined });
  let cursorX = x;
  if (options.anchor === "middle") cursorX -= total / 2;
  else if (options.anchor === "end") cursorX -= total;

  const parts: string[] = [];
  for (const ch of Array.from(text)) {
    const run = font.layout(ch);
    let cx = cursorX;
    run.glyphs.forEach((glyph, index) => {
      const pos = run.positions[index];
      const gx = cx + pos.xOffset * scale;
      const gy = y - pos.yOffset * scale;
      cx += pos.xAdvance * scale;
      const d = glyph.path.toSVG();
      if (d) {
        parts.push(`<path d="${d}" transform="translate(${gx} ${gy}) scale(${scale} ${-scale})"/>`);
      }
    });
    cursorX = cx + spacing;
  }
  const opacityAttr = options.opacity !== undefined ? ` fill-opacity="${options.opacity}"` : "";
  return `<g fill="${options.color ?? COLORS.white}"${opacityAttr}>${parts.join("")}</g>`;
}

function renderInitialsBadge(
  teamName: string,
  x: number,
  y: number,
  size: number,
  renderedTexts: string[],
): string {
  const words = teamName.replace(/[^A-Za-z0-9\s]/g, " ").trim().split(/\s+/).filter(Boolean);
  const initials = words.length >= 2
    ? words.slice(0, 2).map((w) => w[0]).join("").toUpperCase()
    : teamName.replace(/[^A-Za-z0-9]/g, "").slice(0, 3).toUpperCase() || "?";
  const rx = Math.round(size * 0.22);
  const fontSize = Math.max(11, Math.round(size * 0.34));
  const baselineY = y + size / 2 + fontSize * 0.35;
  return (
    `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="${rx}" fill="#26313d" stroke="#3c4958" stroke-width="1.2"/>` +
    renderGlyphText(
      initials,
      x + size / 2,
      baselineY,
      { size: fontSize, weight: 700, color: COLORS.white, anchor: "middle", maxWidth: size - 6 },
      renderedTexts,
    )
  );
}

/**
 * Format an ISO deadline as static Eastern time: `Fri, Dec 25  ·  8:00 PM EST`.
 * Never produces countdown or relative strings.
 */
export function formatEasternDeadline(deadline?: string): string | undefined {
  if (!deadline) return undefined;
  const date = new Date(deadline);
  if (!Number.isFinite(date.getTime())) return undefined;
  const parts = new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone: "America/New_York",
    timeZoneName: "short",
  }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  const weekday = get("weekday");
  const month = get("month");
  const day = get("day");
  const hour = get("hour");
  const minute = get("minute");
  const dayPeriod = get("dayPeriod");
  const tz = get("timeZoneName");
  if (!weekday || !month || !day || !hour || !minute || !dayPeriod || !tz) {
    return undefined;
  }
  return `${weekday}, ${month} ${day}  ·  ${hour}:${minute} ${dayPeriod} ${tz}`;
}

export function getDeadlineCaption(currentWeek: number, hasDeadline: boolean): string {
  if (!hasDeadline) return "DEADLINE";
  const def = getWeekByIndex(currentWeek);
  const name = getWeekName(currentWeek);
  if (def?.isGameWeek) return "GAME WEEK ENDS";
  if (name.toLowerCase() === "preseason") return "PRESEASON ENDS";
  const candidate = `${name.toUpperCase()} ENDS`;
  if (measureCardText(candidate, { size: 16, weight: 700, spacing: 2 }) <= 472) {
    return candidate;
  }
  return "WEEK ENDS";
}

export function getHeroSubtitle(previousWeek: number, currentWeek: number): string {
  const def = getWeekByIndex(currentWeek);
  const prevName = getWeekName(previousWeek);
  const currName = getWeekName(currentWeek);
  if (prevName === "Preseason" && currName === "Week 0") {
    return "Week 0 is open. Games are open.";
  }
  if (!def?.isGameWeek) {
    return "No games this week. Recruiting and roster moves continue.";
  }
  if (
    currName === "Conference Championships" ||
    currName.startsWith("Bowl Week") ||
    currName === "National Championship"
  ) {
    return `${currName}: games are open.`;
  }
  return "The regular season continues. Games are open.";
}

export function computePulseTileTops(count: number): number[] {
  if (count <= 0) return [];
  if (count === 3) return [118, 174, 230];
  const areaHeight = PULSE_AREA_BOTTOM - PULSE_AREA_TOP; // 160
  const gap = (areaHeight - PULSE_TILE_HEIGHT * count) / (count + 1);
  return Array.from({ length: count }, (_, i) => PULSE_AREA_TOP + gap + i * (PULSE_TILE_HEIGHT + gap));
}

function accentColor(accent: WeekAdvanceCalloutAccent): string {
  switch (accent) {
    case "gold": return COLORS.gold;
    case "orange": return COLORS.orange;
    case "green": return COLORS.green;
    case "blue": return COLORS.blue;
  }
}

export interface BuiltWeekAdvanceCardSvg {
  svg: string;
  layers: CardLogoLayer[];
  renderedTexts: string[];
  pulseTileTops: number[];
}

export function buildWeekAdvanceCardSvg(
  input: WeekAdvanceCardInput,
  options?: { hasLogo?: (teamName: string) => boolean },
): BuiltWeekAdvanceCardSvg {
  const hasLogo = options?.hasLogo ?? (() => false);
  const layers: CardLogoLayer[] = [];
  const renderedTexts: string[] = [];
  const s: string[] = [];

  const defs =
    "<defs>" +
    `<linearGradient id="bg" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stop-color="${COLORS.bg0}"/><stop offset="1" stop-color="${COLORS.bg1}"/></linearGradient>` +
    '<linearGradient id="hero" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stop-color="#22304a"/><stop offset="0.55" stop-color="#18222f"/><stop offset="1" stop-color="#121820"/></linearGradient>' +
    '<radialGradient id="glow" cx="0.15" cy="0.2" r="0.7"><stop offset="0" stop-color="#f6d37b" stop-opacity="0.16"/><stop offset="1" stop-color="#f6d37b" stop-opacity="0"/></radialGradient>' +
    "</defs>";

  s.push('<rect width="100%" height="100%" fill="url(#bg)"/>');

  // ---------- hero ----------
  s.push(`<rect x="0" y="0" width="${CARD_WIDTH}" height="${HERO_HEIGHT}" fill="url(#hero)"/>`);
  s.push(`<rect x="0" y="0" width="${CARD_WIDTH}" height="${HERO_HEIGHT}" fill="url(#glow)"/>`);
  s.push(`<rect x="0" y="${HERO_HEIGHT - 3}" width="${CARD_WIDTH}" height="3" fill="${COLORS.gold}"/>`);

  // Eyebrow
  const dynastyPart = input.dynastyName?.trim()
    ? `  ·  ${input.dynastyName.trim().toUpperCase()}`
    : "";
  const eyebrow = `CHAOS DYNASTY${dynastyPart}  ·  WEEKLY BRIEFING`;
  s.push(
    renderGlyphText(
      eyebrow,
      44,
      46,
      { size: 18, weight: 700, color: COLORS.gold, spacing: 2.5, maxWidth: CARD_WIDTH - 88 },
      renderedTexts,
    ),
  );

  // Transition line (must stay left of x 590)
  const prevLabel = getWeekName(input.previousWeek).toUpperCase();
  const currLabel = getWeekName(input.currentWeek).toUpperCase();
  let prevSize = 30;
  let currSize = 66;
  const maxTransitionRight = 590;
  const arrowGapBefore = 22;
  const arrowSpan = 50; // 30px arrow + 20px gap after

  const totalTransitionWidth = (pSize: number, cSize: number) =>
    44 +
    measureCardText(prevLabel, { size: pSize, weight: 700, spacing: 2 }) +
    arrowGapBefore +
    arrowSpan +
    measureCardText(currLabel, { size: cSize, weight: 900, spacing: 1 });

  while (currSize > 44 && totalTransitionWidth(prevSize, currSize) > maxTransitionRight) {
    currSize -= 1;
  }
  while (prevSize > 20 && totalTransitionWidth(prevSize, currSize) > maxTransitionRight) {
    prevSize -= 1;
  }

  const prevWidth = measureCardText(prevLabel, { size: prevSize, weight: 700, spacing: 2 });
  s.push(
    renderGlyphText(
      prevLabel,
      44,
      104,
      { size: prevSize, weight: 700, color: "#9aa6b4", spacing: 2 },
      renderedTexts,
    ),
  );
  const arrowX = 44 + prevWidth + arrowGapBefore;
  s.push(
    `<path d="M${arrowX} 94h30m-10 -10 10 10 -10 10" stroke="${COLORS.gold}" stroke-width="4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`,
  );
  const currX = arrowX + arrowSpan;
  const currMaxWidth = Math.max(80, maxTransitionRight - currX);
  s.push(
    renderGlyphText(
      currLabel,
      currX,
      108,
      { size: currSize, weight: 900, color: "#ffffff", spacing: 1, maxWidth: currMaxWidth },
      renderedTexts,
    ),
  );

  // Subtitle
  const subtitle = getHeroSubtitle(input.previousWeek, input.currentWeek);
  s.push(
    renderGlyphText(
      subtitle,
      44,
      150,
      { size: 21, weight: 500, color: "#c3ccd6", maxWidth: 540 },
      renderedTexts,
    ),
  );

  // Static deadline box (no countdown)
  const DX = 44;
  const DY = 172;
  const DW = 520;
  const DH = 100;
  const formattedDeadline = formatEasternDeadline(input.deadline);
  const deadlineCaption = getDeadlineCaption(input.currentWeek, Boolean(formattedDeadline));
  const deadlineValue = formattedDeadline ?? "Not set";
  s.push(
    `<rect x="${DX}" y="${DY}" width="${DW}" height="${DH}" rx="16" fill="${COLORS.goldBg}" stroke="${COLORS.goldStroke}" stroke-width="2"/>`,
  );
  s.push(
    renderGlyphText(
      deadlineCaption,
      DX + 24,
      DY + 36,
      { size: 16, weight: 700, color: "#d9b765", spacing: 2, maxWidth: DW - 48 },
      renderedTexts,
    ),
  );
  let deadlineSize = 40;
  while (
    deadlineSize > 26 &&
    measureCardText(deadlineValue, { size: deadlineSize, weight: 900 }) > DW - 48
  ) {
    deadlineSize -= 1;
  }
  s.push(
    renderGlyphText(
      deadlineValue,
      DX + 24,
      DY + 80,
      {
        size: deadlineSize,
        weight: 900,
        color: formattedDeadline ? COLORS.gold : COLORS.muted,
        maxWidth: DW - 48,
      },
      renderedTexts,
    ),
  );

  // League Pulse (right side of hero)
  const PX = 604;
  const PW = CARD_WIDTH - 44 - PX; // 552
  const visiblePulse = input.pulseTiles.slice(0, 3);
  const pulseTileTops = computePulseTileTops(visiblePulse.length);

  if (visiblePulse.length > 0) {
    s.push(
      renderGlyphText(
        "LEAGUE PULSE",
        PX,
        104,
        { size: 16, weight: 700, color: "#9fb0c4", spacing: 2.5 },
        renderedTexts,
      ),
    );
    visiblePulse.forEach((tile, index) => {
      const y = pulseTileTops[index];
      s.push(
        `<rect x="${PX}" y="${y}" width="${PW}" height="${PULSE_TILE_HEIGHT}" rx="12" fill="#141c27" fill-opacity="0.85" stroke="#2e3b4d" stroke-width="1.5"/>`,
      );
      s.push(
        renderGlyphText(
          tile.key,
          PX + 16,
          y + 30,
          { size: 14, weight: 700, color: COLORS.gold, spacing: 1.5 },
          renderedTexts,
        ),
      );

      if (tile.oneLine) {
        const keyWidth = measureCardText(tile.key, { size: 14, weight: 700, spacing: 1.5 });
        const rx = PX + 16 + keyWidth + 18;
        const availableWidth = PX + PW - 16 - rx;
        let size = 20;
        while (
          size > 14 &&
          measureCardText(tile.value, { size, weight: 700 }) > availableWidth
        ) {
          size -= 0.5;
        }
        s.push(
          renderGlyphText(
            tile.value,
            rx,
            y + 30,
            { size, weight: 700, color: COLORS.white, maxWidth: availableWidth },
            renderedTexts,
          ),
        );
        return;
      }

      const vx = PX + 150;
      let textX = vx;
      if (tile.teamName) {
        if (hasLogo(tile.teamName)) {
          layers.push({ teamName: tile.teamName, x: vx, y: y + 8, size: 32 });
        } else {
          s.push(renderInitialsBadge(tile.teamName, vx, y + 8, 32, renderedTexts));
        }
        textX = vx + 42;
      }

      const subText = tile.sub?.trim() ?? "";
      const subWidth = subText
        ? measureCardText(subText, { size: 15, weight: 400 })
        : 0;
      const valueMaxWidth = Math.max(
        60,
        PX + PW - 16 - textX - (subWidth > 0 ? subWidth + 12 : 0),
      );

      s.push(
        renderGlyphText(
          tile.value,
          textX,
          y + 30,
          { size: 20, weight: 700, color: COLORS.white, maxWidth: valueMaxWidth },
          renderedTexts,
        ),
      );
      if (subText) {
        s.push(
          renderGlyphText(
            subText,
            PX + PW - 16,
            y + 30,
            { size: 15, weight: 400, color: COLORS.muted, anchor: "end", maxWidth: 260 },
            renderedTexts,
          ),
        );
      }
    });
  }

  // ---------- body ----------
  const BY = HERO_HEIGHT + 26; // 326
  const LX = 44;
  const LW = 640;
  const RY = BY + 42; // 368
  const rowH = 76;
  const rowGap = 10;

  if (input.bodyMode === "matchups") {
    s.push(
      renderGlyphText(
        "YOUR MATCHUPS",
        LX,
        BY + 24,
        { size: 22, weight: 900, color: COLORS.white, spacing: 2 },
        renderedTexts,
      ),
    );
    const rows = (input.matchups ?? []).slice(0, 6);
    if (rows.length === 0) {
      s.push(
        `<rect x="${LX}" y="${RY}" width="${LW}" height="${rowH}" rx="14" fill="${COLORS.card}" stroke="${COLORS.cardStroke}" stroke-width="2"/>`,
      );
      s.push(
        renderGlyphText(
          "Coach list unavailable right now.",
          LX + 24,
          RY + 45,
          { size: 18, weight: 500, color: COLORS.muted, maxWidth: LW - 48 },
          renderedTexts,
        ),
      );
    } else {
      rows.forEach((row, index) => {
        const y = RY + index * (rowH + rowGap);
        const isUser = Boolean(row.isUserVsUser);
        s.push(
          `<rect x="${LX}" y="${y}" width="${LW}" height="${rowH}" rx="14" fill="${COLORS.card}" stroke="${isUser ? COLORS.goldStroke : COLORS.cardStroke}" stroke-width="${isUser ? 2.5 : 2}"/>`,
        );
        if (hasLogo(row.teamName)) {
          layers.push({ teamName: row.teamName, x: LX + 16, y: y + 12, size: 52 });
        } else {
          s.push(renderInitialsBadge(row.teamName, LX + 16, y + 12, 52, renderedTexts));
        }

        s.push(
          renderGlyphText(
            row.teamName,
            LX + 84,
            y + 34,
            { size: 24, weight: 700, color: COLORS.white, maxWidth: 210 },
            renderedTexts,
          ),
        );
        s.push(
          renderGlyphText(
            row.coachName,
            LX + 84,
            y + 60,
            { size: 16, weight: 500, color: COLORS.muted, maxWidth: 210 },
            renderedTexts,
          ),
        );

        const rx = LX + LW - 16;
        if (row.site) {
          const bw = 70;
          const isBye = row.site === "BYE";
          const siteBg = isBye ? "#3a424d" : row.site === "HOME" ? "#1f4d33" : "#2a3a55";
          const siteText = isBye ? "#c9d1da" : row.site === "HOME" ? "#7fe0a0" : "#9cc0ff";
          s.push(
            `<rect x="${rx - bw}" y="${y + rowH / 2 - 14}" width="${bw}" height="28" rx="7" fill="${siteBg}"/>`,
          );
          s.push(
            renderGlyphText(
              row.site,
              rx - bw / 2,
              y + rowH / 2 + 6,
              { size: 15, weight: 700, color: siteText, anchor: "middle", spacing: 1 },
              renderedTexts,
            ),
          );

          const oRight = rx - bw - 18;
          if (isBye) {
            s.push(
              renderGlyphText(
                "BYE WEEK",
                oRight,
                y + rowH / 2 + 8,
                { size: 21, weight: 700, color: COLORS.muted2, anchor: "end", spacing: 1 },
                renderedTexts,
              ),
            );
          } else if (row.opponentName) {
            if (hasLogo(row.opponentName)) {
              layers.push({ teamName: row.opponentName, x: oRight - 44, y: y + 16, size: 44 });
            } else {
              s.push(renderInitialsBadge(row.opponentName, oRight - 44, y + 16, 44, renderedTexts));
            }
            const prefix = row.site === "AWAY" ? "@ " : "vs ";
            const rankPrefix = row.opponentRank && row.opponentRank > 0 ? `#${row.opponentRank} ` : "";
            const oppLabel = `${prefix}${rankPrefix}${row.opponentName}`;
            const oy = isUser ? y + rowH / 2 - 2 : y + rowH / 2 + 8;
            s.push(
              renderGlyphText(
                oppLabel,
                oRight - 56,
                oy,
                {
                  size: 21,
                  weight: 700,
                  color: isUser ? "#ffe3a1" : "#dbe1e8",
                  anchor: "end",
                  maxWidth: 230,
                },
                renderedTexts,
              ),
            );
            if (isUser) {
              s.push(
                renderGlyphText(
                  "USER vs USER",
                  oRight - 56,
                  y + rowH / 2 + 22,
                  { size: 13, weight: 700, color: COLORS.gold, anchor: "end", spacing: 1.5 },
                  renderedTexts,
                ),
              );
            }
          }
        } else if (row.fallbackOpponentText) {
          s.push(
            renderGlyphText(
              row.fallbackOpponentText,
              rx,
              y + rowH / 2 + 8,
              { size: 20, weight: 700, color: "#dbe1e8", anchor: "end", maxWidth: 280 },
              renderedTexts,
            ),
          );
        } else {
          s.push(
            renderGlyphText(
              "Opponent TBD",
              rx,
              y + rowH / 2 + 8,
              { size: 18, weight: 500, color: COLORS.muted2, anchor: "end" },
              renderedTexts,
            ),
          );
        }
      });
    }
  } else {
    s.push(
      renderGlyphText(
        "YOUR PROGRAMS",
        LX,
        BY + 24,
        { size: 22, weight: 900, color: COLORS.white, spacing: 2 },
        renderedTexts,
      ),
    );
    const rows = (input.programs ?? []).slice(0, 6);
    if (rows.length === 0) {
      s.push(
        `<rect x="${LX}" y="${RY}" width="${LW}" height="${rowH}" rx="14" fill="${COLORS.card}" stroke="${COLORS.cardStroke}" stroke-width="2"/>`,
      );
      s.push(
        renderGlyphText(
          "Coach list unavailable right now.",
          LX + 24,
          RY + 45,
          { size: 18, weight: 500, color: COLORS.muted, maxWidth: LW - 48 },
          renderedTexts,
        ),
      );
    } else {
      rows.forEach((row, index) => {
        const y = RY + index * (rowH + rowGap);
        s.push(
          `<rect x="${LX}" y="${y}" width="${LW}" height="${rowH}" rx="14" fill="${COLORS.card}" stroke="${COLORS.cardStroke}" stroke-width="2"/>`,
        );
        if (hasLogo(row.teamName)) {
          layers.push({ teamName: row.teamName, x: LX + 16, y: y + 12, size: 52 });
        } else {
          s.push(renderInitialsBadge(row.teamName, LX + 16, y + 12, 52, renderedTexts));
        }
        s.push(
          renderGlyphText(
            row.teamName,
            LX + 84,
            y + 34,
            { size: 24, weight: 700, color: COLORS.white, maxWidth: 280 },
            renderedTexts,
          ),
        );
        s.push(
          renderGlyphText(
            row.coachName,
            LX + 84,
            y + 60,
            { size: 16, weight: 500, color: COLORS.muted, maxWidth: 280 },
            renderedTexts,
          ),
        );
        if (row.recruitingSummary) {
          s.push(
            renderGlyphText(
              row.recruitingSummary,
              LX + LW - 18,
              y + rowH / 2 + 6,
              { size: 16, weight: 500, color: COLORS.muted, anchor: "end", maxWidth: 250 },
              renderedTexts,
            ),
          );
        }
      });
    }
  }

  // Right column: What's New This Week
  const RX = LX + LW + 24; // 708
  const RW = CARD_WIDTH - 44 - RX; // 448
  s.push(
    renderGlyphText(
      "WHAT'S NEW THIS WEEK",
      RX,
      BY + 24,
      { size: 22, weight: 900, color: COLORS.white, spacing: 2 },
      renderedTexts,
    ),
  );

  const callouts = input.callouts.slice(0, 4);
  if (callouts.length > 0) {
    const cTop = RY;
    const cBottom = RY + 6 * rowH + 5 * rowGap; // 874
    const cGap = 12;
    const cH = (cBottom - cTop - (callouts.length - 1) * cGap) / callouts.length;

    callouts.forEach((callout, index) => {
      const y = cTop + index * (cH + cGap);
      const color = accentColor(callout.accent);
      const isEditorialNote =
        callout.variant === "note" || callout.key.trim().toUpperCase() === "DAILY DRIVE";
      const showLogo = !isEditorialNote && Boolean(callout.logoTeamName && hasLogo(callout.logoTeamName));
      const textX = isEditorialNote ? RX + 18 : RX + 26;
      const textMaxWidth = RW - (textX - RX) - (showLogo ? 74 : 16);

      if (isEditorialNote) {
        // Non-interactive editorial margin note: hairline top rule + thin left rule, no button-like pill box.
        s.push(
          `<line x1="${RX}" y1="${y + 4}" x2="${RX + RW}" y2="${y + 4}" stroke="#273244" stroke-width="1.5"/>`,
        );
        s.push(
          `<rect x="${RX}" y="${y + 18}" width="3" height="${Math.max(36, cH - 28)}" fill="${color}" fill-opacity="0.8"/>`,
        );
      } else {
        s.push(
          `<rect x="${RX}" y="${y}" width="${RW}" height="${cH}" rx="14" fill="${COLORS.card}" stroke="${COLORS.cardStroke}" stroke-width="2"/>`,
        );
        s.push(
          `<rect x="${RX}" y="${y + 16}" width="6" height="${cH - 32}" rx="3" fill="${color}"/>`,
        );
      }

      // Center the 3-line text block vertically inside taller cards when < 4 callouts
      const baseOffset = Math.max(0, (cH - 117.5) / 2);
      s.push(
        renderGlyphText(
          callout.key,
          textX,
          y + 32 + baseOffset,
          {
            size: 14,
            weight: 700,
            color: isEditorialNote ? "#8fb5e8" : color,
            spacing: 2,
            maxWidth: textMaxWidth,
          },
          renderedTexts,
        ),
      );
      let titleSize = isEditorialNote ? 20 : 22;
      while (titleSize > 17 && measureCardText(callout.title, { size: titleSize, weight: 700 }) > textMaxWidth) {
        titleSize -= 0.5;
      }
      s.push(
        renderGlyphText(
          callout.title,
          textX,
          y + 62 + baseOffset,
          {
            size: titleSize,
            weight: 700,
            color: isEditorialNote ? "#dce4ee" : COLORS.white,
            maxWidth: textMaxWidth,
          },
          renderedTexts,
        ),
      );
      let bodySize = 16;
      while (bodySize > 13.5 && measureCardText(callout.body, { size: bodySize, weight: 400 }) > textMaxWidth) {
        bodySize -= 0.5;
      }
      s.push(
        renderGlyphText(
          callout.body,
          textX,
          y + 90 + baseOffset,
          { size: bodySize, weight: 400, color: COLORS.muted, maxWidth: textMaxWidth },
          renderedTexts,
        ),
      );
      if (showLogo && callout.logoTeamName) {
        layers.push({
          teamName: callout.logoTeamName,
          x: RX + RW - 16 - 50,
          y: y + cH / 2 - 25,
          size: 50,
        });
      }
    });
  }

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${CARD_WIDTH}" height="${CARD_HEIGHT}" viewBox="0 0 ${CARD_WIDTH} ${CARD_HEIGHT}">` +
    defs +
    s.join("") +
    "</svg>";

  return { svg, layers, renderedTexts, pulseTileTops };
}

export async function renderWeekAdvanceCard(input: WeekAdvanceCardInput): Promise<Buffer> {
  // Collect all candidate team names for logo loading in parallel
  const teamNames = new Set<string>();
  for (const tile of input.pulseTiles) {
    if (tile.teamName) teamNames.add(tile.teamName);
  }
  for (const row of input.matchups ?? []) {
    teamNames.add(row.teamName);
    if (row.opponentName) teamNames.add(row.opponentName);
  }
  for (const row of input.programs ?? []) {
    teamNames.add(row.teamName);
  }
  for (const callout of input.callouts) {
    if (callout.logoTeamName) teamNames.add(callout.logoTeamName);
  }

  const logoMap = new Map<string, Buffer>();
  await Promise.all(
    [...teamNames].map(async (teamName) => {
      const buffer = await loadTeamLogo(teamName);
      if (buffer) logoMap.set(teamName, buffer);
    }),
  );

  const built = buildWeekAdvanceCardSvg(input, {
    hasLogo: (teamName) => logoMap.has(teamName),
  });

  const base = await sharp(Buffer.from(built.svg)).png().toBuffer();
  const overlays = await Promise.all(
    built.layers.map(async (layer) => {
      const logoBuffer = logoMap.get(layer.teamName)!;
      const resized = await sharp(logoBuffer)
        .resize(layer.size, layer.size, {
          fit: "contain",
          background: { r: 0, g: 0, b: 0, alpha: 0 },
        })
        .png()
        .toBuffer();
      return {
        input: resized,
        left: Math.round(layer.x),
        top: Math.round(layer.y),
      };
    }),
  );

  if (overlays.length === 0) {
    return base;
  }

  return sharp(base).composite(overlays).png({ compressionLevel: 9 }).toBuffer();
}
