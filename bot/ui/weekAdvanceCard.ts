import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as fontkit from "fontkit";
import type { Font } from "fontkit";
import sharp from "sharp";
import { getWeekByIndex, getWeekName } from "@/lib/weekSchedule";
import { loadTeamLogo } from "./teamLogos";

/* Display only: schedule index 0 shows the granular label "Preseason Setup". */
function displayWeekName(index: number): string {
  return index === 0 ? "Preseason Setup" : getWeekName(index);
}

export const CARD_WIDTH = 1200;
/** Standard Option C height for 5-7 coaches (1 featured + 3x2 grid + strip + Daily Drive note). */
export const CARD_HEIGHT = 960;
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
  /** Slot 1 compact one-line layout: no sub column, starts right after key. */
  oneLine?: boolean;
}

export interface WeekAdvanceMatchupRow {
  teamName: string;
  coachName: string;
  elo?: number;
  apRank?: number;
  overall?: number;
  eloPosition?: number;
  site?: "HOME" | "AWAY" | "BYE";
  opponentName?: string;
  opponentRank?: number;
  opponentCoachName?: string;
  isUserVsUser?: boolean;
  /** Fallback text when site is unknown (e.g. Member.opponent). */
  fallbackOpponentText?: string;
}

export interface WeekAdvanceProgramRow {
  teamName: string;
  coachName: string;
  elo?: number;
  apRank?: number;
  overall?: number;
  eloPosition?: number;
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
  /** True when the commissioner has paused the advance clock. */
  deadlinePaused?: boolean;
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
      if (ch === "\u2013" || ch === "\u2014") return "-";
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

function renderCrownGlyph(x: number, y: number, width: number, color: string): string {
  const height = width * 0.78;
  const pts: ReadonlyArray<[number, number]> = [
    [0, 0.30],
    [0.25, 0.56],
    [0.5, 0.08],
    [0.75, 0.56],
    [1, 0.30],
    [0.90, 0.80],
    [0.10, 0.80],
  ];
  const d =
    "M" +
    pts.map(([px, py]) => `${(px * width).toFixed(2)} ${(py * height).toFixed(2)}`).join(" L") +
    " Z";
  let out = `<path d="${d}" transform="translate(${x} ${y})" fill="${color}" stroke="${color}" stroke-width="1.2" stroke-linejoin="round"/>`;
  out += `<rect x="${x}" y="${y + height * 0.86}" width="${width}" height="${height * 0.14}" rx="1.5" fill="${color}"/>`;
  for (const [px, py] of [
    [0, 0.30],
    [0.5, 0.08],
    [1, 0.30],
  ] as const) {
    out += `<circle cx="${x + px * width}" cy="${y + py * height}" r="${width * 0.075}" fill="${color}"/>`;
  }
  return out;
}

function formatEloPillText(elo: number): string {
  return `${Math.round(elo).toLocaleString("en-US")} ELO`;
}

function formatApRankLabel(rank?: number): string {
  return rank !== undefined && rank > 0 && rank <= 25 ? `#${rank}` : "NR";
}

interface PillOptions {
  size?: number;
  h?: number;
  pad?: number;
  w?: number;
  rx?: number;
  fill?: string;
  stroke?: string;
  color?: string;
  spacing?: number;
}

function buildPill(
  x: number,
  cy: number,
  text: string,
  renderedTexts: string[],
  options: PillOptions = {},
): { w: number; svg: string } {
  const size = options.size ?? 16;
  const h = options.h ?? 30;
  const pad = options.pad ?? 12;
  const w =
    options.w ??
    measureCardText(text, { size, weight: 700, spacing: options.spacing }) + pad * 2;
  const svg =
    `<rect x="${x}" y="${cy - h / 2}" width="${w}" height="${h}" rx="${options.rx ?? 8}" fill="${options.fill ?? "#1f2833"}" stroke="${options.stroke ?? "#3a4656"}" stroke-width="1.4"/>` +
    renderGlyphText(
      text,
      x + w / 2,
      cy + size * 0.36,
      {
        size,
        weight: 700,
        color: options.color ?? COLORS.white,
        anchor: "middle",
        spacing: options.spacing,
        maxWidth: Math.max(20, w - 8),
      },
      renderedTexts,
    );
  return { w, svg };
}

function measurePillWidth(text: string, options: PillOptions = {}): number {
  const size = options.size ?? 16;
  const pad = options.pad ?? 12;
  return (
    options.w ??
    measureCardText(text, { size, weight: 700, spacing: options.spacing }) + pad * 2
  );
}

function buildRankPill(
  x: number,
  cy: number,
  rank: number | undefined,
  renderedTexts: string[],
  options: PillOptions = {},
): { w: number; svg: string } {
  const ranked = rank !== undefined && rank > 0 && rank <= 25;
  return buildPill(x, cy, formatApRankLabel(rank), renderedTexts, {
    fill: ranked ? COLORS.goldBg : "#1d242d",
    stroke: ranked ? COLORS.goldStroke : "#3a4656",
    color: ranked ? COLORS.gold : COLORS.muted,
    ...options,
  });
}

function buildOvrPill(
  x: number,
  cy: number,
  overall: number,
  renderedTexts: string[],
  options: PillOptions = {},
): { w: number; svg: string } {
  return buildPill(x, cy, `${Math.round(overall)} OVR`, renderedTexts, {
    fill: "#1a2330",
    stroke: "#34425a",
    color: "#dbe6f5",
    ...options,
  });
}

function buildEloPill(
  x: number,
  cy: number,
  elo: number,
  renderedTexts: string[],
  options: PillOptions = {},
): { w: number; svg: string } {
  return buildPill(x, cy, formatEloPillText(elo), renderedTexts, {
    fill: "#16263d",
    stroke: "#3b6498",
    color: "#9cc6ff",
    spacing: 0.4,
    ...options,
  });
}

function buildSiteBadge(
  rightX: number,
  cy: number,
  site: "HOME" | "AWAY" | "BYE",
  renderedTexts: string[],
  options: { w?: number; h?: number; size?: number } = {},
): string {
  const bw = options.w ?? 70;
  const bh = options.h ?? 28;
  const fontSize = options.size ?? 15;
  const bg = site === "BYE" ? "#3a424d" : site === "HOME" ? "#1f4d33" : "#2a3a55";
  const fg = site === "BYE" ? "#c9d1da" : site === "HOME" ? "#7fe0a0" : "#9cc0ff";
  return (
    `<rect x="${rightX - bw}" y="${cy - bh / 2}" width="${bw}" height="${bh}" rx="7" fill="${bg}"/>` +
    renderGlyphText(
      site,
      rightX - bw / 2,
      cy + fontSize * 0.36,
      { size: fontSize, weight: 700, color: fg, anchor: "middle", spacing: 1 },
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
  const name = displayWeekName(currentWeek);
  if (def?.isGameWeek) return "GAME WEEK ENDS";
  if (name.toLowerCase() === "preseason setup") return "PRESEASON SETUP ENDS";
  const candidate = `${name.toUpperCase()} ENDS`;
  if (measureCardText(candidate, { size: 16, weight: 700, spacing: 2 }) <= 490) {
    return candidate;
  }
  return "WEEK ENDS";
}

export function getHeroSubtitle(previousWeek: number, currentWeek: number): string {
  const def = getWeekByIndex(currentWeek);
  const prevName = displayWeekName(previousWeek);
  const currName = displayWeekName(currentWeek);
  if (prevName === "Preseason Setup" && currName === "Week 0") {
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
  return "Regular-season games are open.";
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

function isEditorialNoteCallout(callout: WeekAdvanceCallout): boolean {
  return callout.variant === "note" || callout.key.trim().toUpperCase() === "DAILY DRIVE";
}

export interface BuiltWeekAdvanceCardSvg {
  svg: string;
  width: number;
  height: number;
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

  const LX = 44;
  const FW = CARD_WIDTH - LX * 2; // 1112
  const BY = HERO_HEIGHT + 26; // 326
  const GY = BY + 42; // 368
  const FH = 104;
  const G2Y = GY + FH + 14; // 486
  const gridGapX = 16;
  const gridGapY = 12;
  const gridCardH = 118;
  const gridCardW = (FW - 2 * gridGapX) / 3; // 360

  const activeRowsCount =
    input.bodyMode === "matchups"
      ? (input.matchups?.length ?? 0)
      : (input.programs?.length ?? 0);
  const remainingCount = Math.max(0, activeRowsCount - 1);
  const gridRows = remainingCount > 0 ? Math.ceil(remainingCount / 3) : 0;

  const gBottom =
    activeRowsCount === 0
      ? GY + 76
      : gridRows === 0
        ? GY + FH
        : G2Y + gridRows * gridCardH + (gridRows - 1) * gridGapY;

  const stripCallouts = input.callouts.filter((c) => !isEditorialNoteCallout(c)).slice(0, 3);
  const dailyDriveNote = input.callouts.find((c) => isEditorialNoteCallout(c));

  const SY = gBottom + 20;
  const sTop = SY + 36;
  const sH = 104;
  const sBottom = stripCallouts.length > 0 ? sTop + sH : gBottom;
  const ny = sBottom + 14;
  const cardHeight = dailyDriveNote ? ny + 52 : sBottom + 24;

  const defs =
    "<defs>" +
    `<linearGradient id="bg" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stop-color="${COLORS.bg0}"/><stop offset="1" stop-color="${COLORS.bg1}"/></linearGradient>` +
    '<linearGradient id="hero" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stop-color="#22304a"/><stop offset="0.55" stop-color="#18222f"/><stop offset="1" stop-color="#121820"/></linearGradient>' +
    '<radialGradient id="glow" cx="0.15" cy="0.2" r="0.7"><stop offset="0" stop-color="#f6d37b" stop-opacity="0.16"/><stop offset="1" stop-color="#f6d37b" stop-opacity="0"/></radialGradient>' +
    '<linearGradient id="feat" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stop-color="#3a3019"/><stop offset="0.45" stop-color="#221f1a"/><stop offset="1" stop-color="#171e26"/></linearGradient>' +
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

  // Transition line (kept >= 30px clear of League Pulse at x=604)
  const PX = 604;
  const PW = CARD_WIDTH - 44 - PX; // 552
  const prevLabel = displayWeekName(input.previousWeek).toUpperCase();
  const currLabel = displayWeekName(input.currentWeek).toUpperCase();
  let prevSize = 30;
  let currSize = 66;
  const maxTransitionRight = PX - 30; // 574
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
  while (currSize > 32 && totalTransitionWidth(prevSize, currSize) > maxTransitionRight) {
    currSize -= 1;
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

  // Full non-truncated subtitle (auto-fit font size within 546px, left of League Pulse)
  const subtitle = getHeroSubtitle(input.previousWeek, input.currentWeek);
  const subtitleMaxW = 546;
  let subtitleSize = 21;
  while (
    subtitleSize > 15 &&
    measureCardText(subtitle, { size: subtitleSize, weight: 500 }) > subtitleMaxW
  ) {
    subtitleSize -= 0.5;
  }
  s.push(
    renderGlyphText(
      subtitle,
      44,
      150,
      { size: subtitleSize, weight: 500, color: "#c3ccd6", maxWidth: subtitleMaxW },
      renderedTexts,
    ),
  );

  // Static deadline box (widened to 546px for generous right padding after EST/EDT; no countdown)
  const DX = 44;
  const DY = 172;
  const DW = 546; // right edge 590 (14px clear of League Pulse at x=604)
  const DH = 100;
  const isPaused = Boolean(input.deadlinePaused);
  const formattedDeadline = isPaused ? undefined : formatEasternDeadline(input.deadline);
  const deadlineCaption = isPaused
    ? "DEADLINE PAUSED"
    : getDeadlineCaption(input.currentWeek, Boolean(formattedDeadline));
  const deadlineValue = isPaused
    ? "Clock held by commissioner"
    : (formattedDeadline ?? "Not set");
  s.push(
    `<rect x="${DX}" y="${DY}" width="${DW}" height="${DH}" rx="16" fill="${COLORS.goldBg}" stroke="${COLORS.goldStroke}" stroke-width="2"/>`,
  );
  s.push(
    renderGlyphText(
      deadlineCaption,
      DX + 24,
      DY + 36,
      { size: 16, weight: 700, color: "#d9b765", spacing: 2, maxWidth: DW - 56 },
      renderedTexts,
    ),
  );
  let deadlineSize = 40;
  const deadlineMaxTextW = DW - 24 - 36; // >= 36px right padding
  while (
    deadlineSize > 24 &&
    measureCardText(deadlineValue, { size: deadlineSize, weight: 900 }) > deadlineMaxTextW
  ) {
    deadlineSize -= 0.5;
  }
  s.push(
    renderGlyphText(
      deadlineValue,
      DX + 24,
      DY + 80,
      {
        size: deadlineSize,
        weight: 900,
        color: isPaused || formattedDeadline ? COLORS.gold : COLORS.muted,
        maxWidth: deadlineMaxTextW,
      },
      renderedTexts,
    ),
  );

  // League Pulse (right side of hero)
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

  // ---------- body (Option C: Featured ELO #1 top slot + 3-col grid) ----------
  const sectionHeading = input.bodyMode === "matchups" ? "YOUR MATCHUPS" : "YOUR PROGRAMS";
  const sectionCaption =
    input.bodyMode === "matchups"
      ? "SORTED BY ELO  ·  WEEKLY SLATE"
      : "SORTED BY ELO  ·  AP RANK · TEAM OVR · ELO RATING";

  s.push(
    renderGlyphText(
      sectionHeading,
      LX,
      BY + 24,
      { size: 22, weight: 900, color: COLORS.white, spacing: 2 },
      renderedTexts,
    ),
  );
  s.push(
    renderGlyphText(
      sectionCaption,
      LX + FW,
      BY + 23,
      { size: 12, weight: 700, color: "#7f8b99", anchor: "end", spacing: 1.2 },
      renderedTexts,
    ),
  );

  if (input.bodyMode === "matchups") {
    const rows = input.matchups ?? [];
    if (rows.length === 0) {
      s.push(
        `<rect x="${LX}" y="${GY}" width="${FW}" height="76" rx="14" fill="${COLORS.card}" stroke="${COLORS.cardStroke}" stroke-width="2"/>`,
      );
      s.push(
        renderGlyphText(
          "Coach list unavailable right now.",
          LX + 24,
          GY + 45,
          { size: 18, weight: 500, color: COLORS.muted, maxWidth: FW - 48 },
          renderedTexts,
        ),
      );
    } else {
      // Featured ELO #1 slot
      const lead = rows[0];
      const fcy = GY + FH / 2;
      s.push(
        `<rect x="${LX}" y="${GY}" width="${FW}" height="${FH}" rx="16" fill="url(#feat)" stroke="${COLORS.gold}" stroke-width="2.5"/>`,
      );
      s.push(
        `<rect x="${LX}" y="${GY + 18}" width="6" height="${FH - 36}" rx="3" fill="${COLORS.gold}"/>`,
      );

      const bx = LX + 26;
      const bw = 118;
      const bh = 64;
      s.push(
        `<rect x="${bx}" y="${fcy - bh / 2}" width="${bw}" height="${bh}" rx="12" fill="${COLORS.gold}"/>`,
      );
      s.push(renderCrownGlyph(bx + bw / 2 - 14, fcy - bh / 2 + 8, 28, "#2a2008"));
      s.push(
        renderGlyphText(
          "ELO #1",
          bx + bw / 2,
          fcy + bh / 2 - 11,
          { size: 17, weight: 900, color: "#2a2008", anchor: "middle", spacing: 1.5 },
          renderedTexts,
        ),
      );

      const flx = bx + bw + 22;
      if (hasLogo(lead.teamName)) {
        layers.push({ teamName: lead.teamName, x: flx, y: fcy - 34, size: 68 });
      } else {
        s.push(renderInitialsBadge(lead.teamName, flx, fcy - 34, 68, renderedTexts));
      }

      const ftx = flx + 68 + 20;
      s.push(
        renderGlyphText(
          lead.teamName,
          ftx,
          fcy - 4,
          { size: 32, weight: 900, color: COLORS.white, maxWidth: 320 },
          renderedTexts,
        ),
      );
      const leadSub =
        lead.elo !== undefined
          ? `${lead.coachName}  ·  ${formatEloPillText(lead.elo)}`
          : lead.coachName;
      s.push(
        renderGlyphText(
          leadSub,
          ftx,
          fcy + 26,
          { size: 19, weight: 500, color: "#d9c48a", maxWidth: 340 },
          renderedTexts,
        ),
      );

      // Right side of featured matchup
      const fright = LX + FW - 24;
      if (lead.site) {
        s.push(buildSiteBadge(fright, fcy, lead.site, renderedTexts, { w: 84, h: 34, size: 17 }));
        const oppLogoR = fright - 84 - 22;
        if (lead.site === "BYE") {
          s.push(
            renderGlyphText(
              "BYE WEEK",
              oppLogoR,
              fcy + 9,
              { size: 24, weight: 700, color: COLORS.muted2, anchor: "end", spacing: 1 },
              renderedTexts,
            ),
          );
        } else if (lead.opponentName) {
          if (hasLogo(lead.opponentName)) {
            layers.push({ teamName: lead.opponentName, x: oppLogoR - 56, y: fcy - 28, size: 56 });
          } else {
            s.push(renderInitialsBadge(lead.opponentName, oppLogoR - 56, fcy - 28, 56, renderedTexts));
          }
          const prefix = lead.site === "AWAY" ? "@ " : "vs ";
          const rankPrefix =
            lead.opponentRank && lead.opponentRank > 0 && lead.opponentRank <= 25
              ? `#${lead.opponentRank} `
              : "";
          const oppLabel = `${prefix}${rankPrefix}${lead.opponentName}`;
          const oppTextX = oppLogoR - 56 - 18;
          const oppMaxW = Math.max(140, oppTextX - (ftx + 310));
          let oppSize = 28;
          while (oppSize > 20 && measureCardText(oppLabel, { size: oppSize, weight: 700 }) > oppMaxW) {
            oppSize -= 0.5;
          }
          const isPvp = Boolean(lead.isUserVsUser);
          s.push(
            renderGlyphText(
              oppLabel,
              oppTextX,
              isPvp ? fcy - 2 : fcy + 10,
              {
                size: oppSize,
                weight: 700,
                color: isPvp ? "#ffe3a1" : "#dbe1e8",
                anchor: "end",
                maxWidth: oppMaxW,
              },
              renderedTexts,
            ),
          );
          if (isPvp) {
            const pvpTag = lead.opponentCoachName
              ? `USER vs USER · ${lead.opponentCoachName.toUpperCase()}`
              : "USER vs USER";
            s.push(
              renderGlyphText(
                pvpTag,
                oppTextX,
                fcy + 22,
                { size: 13, weight: 700, color: COLORS.gold, anchor: "end", spacing: 1.2, maxWidth: oppMaxW },
                renderedTexts,
              ),
            );
          }
        }
      } else if (lead.fallbackOpponentText) {
        s.push(
          renderGlyphText(
            lead.fallbackOpponentText,
            fright,
            fcy + 9,
            { size: 24, weight: 700, color: "#dbe1e8", anchor: "end", maxWidth: 360 },
            renderedTexts,
          ),
        );
      } else {
        s.push(
          renderGlyphText(
            "Opponent TBD",
            fright,
            fcy + 9,
            { size: 20, weight: 500, color: COLORS.muted2, anchor: "end" },
            renderedTexts,
          ),
        );
      }

      // Remaining coaches in 3-column grid (no .slice truncation)
      rows.slice(1).forEach((row, index) => {
        const x = LX + (index % 3) * (gridCardW + gridGapX);
        const y = G2Y + Math.floor(index / 3) * (gridCardH + gridGapY);
        const isPvp = Boolean(row.isUserVsUser);
        s.push(
          `<rect x="${x}" y="${y}" width="${gridCardW}" height="${gridCardH}" rx="14" fill="${isPvp ? "#1d1c19" : COLORS.card}" stroke="${isPvp ? COLORS.goldStroke : COLORS.cardStroke}" stroke-width="${isPvp ? 2.5 : 2}"/>`,
        );
        const eloPos = row.eloPosition ?? index + 2;
        s.push(
          renderGlyphText(
            `ELO #${eloPos}`,
            x + gridCardW - 16,
            y + 24,
            { size: 12, weight: 700, color: "#7f8b99", anchor: "end", spacing: 1.2 },
            renderedTexts,
          ),
        );

        if (hasLogo(row.teamName)) {
          layers.push({ teamName: row.teamName, x: x + 16, y: y + 12, size: 46 });
        } else {
          s.push(renderInitialsBadge(row.teamName, x + 16, y + 12, 46, renderedTexts));
        }

        const teamMaxW = gridCardW - 74 - 64;
        let teamSize = 23;
        while (teamSize > 17 && measureCardText(row.teamName, { size: teamSize, weight: 700 }) > teamMaxW) {
          teamSize -= 0.5;
        }
        s.push(
          renderGlyphText(
            row.teamName,
            x + 74,
            y + 34,
            { size: teamSize, weight: 700, color: COLORS.white, maxWidth: teamMaxW },
            renderedTexts,
          ),
        );
        s.push(
          renderGlyphText(
            row.coachName,
            x + 74,
            y + 56,
            { size: 15, weight: 500, color: COLORS.muted, maxWidth: gridCardW - 74 - 16 },
            renderedTexts,
          ),
        );

        // Divider
        s.push(
          `<line x1="${x + 16}" y1="${y + 70}" x2="${x + gridCardW - 16}" y2="${y + 70}" stroke="#2a3442" stroke-width="1.2"/>`,
        );

        const mcy = y + 94;
        if (row.site) {
          s.push(buildSiteBadge(x + gridCardW - 16, mcy, row.site, renderedTexts, { w: 62, h: 26, size: 13 }));
          const oRight = x + gridCardW - 16 - 62 - 10;
          if (row.site === "BYE") {
            s.push(
              renderGlyphText(
                "BYE WEEK",
                x + 16,
                mcy + 6,
                { size: 18, weight: 700, color: COLORS.muted2, spacing: 1 },
                renderedTexts,
              ),
            );
          } else if (row.opponentName) {
            if (hasLogo(row.opponentName)) {
              layers.push({ teamName: row.opponentName, x: x + 16, y: mcy - 17, size: 34 });
            } else {
              s.push(renderInitialsBadge(row.opponentName, x + 16, mcy - 17, 34, renderedTexts));
            }
            const loc = row.site === "AWAY" ? "@ " : "vs ";
            const rankPrefix =
              row.opponentRank && row.opponentRank > 0 && row.opponentRank <= 25
                ? `#${row.opponentRank} `
                : "";
            const oppLabel = `${loc}${rankPrefix}${row.opponentName}`;
            const oppMaxW = Math.max(80, oRight - (x + 62));
            let oppSize = 19;
            while (oppSize > 14 && measureCardText(oppLabel, { size: oppSize, weight: 700 }) > oppMaxW) {
              oppSize -= 0.5;
            }
            s.push(
              renderGlyphText(
                oppLabel,
                x + 62,
                isPvp ? mcy - 1 : mcy + 7,
                {
                  size: oppSize,
                  weight: 700,
                  color: isPvp ? "#ffe3a1" : "#dbe1e8",
                  maxWidth: oppMaxW,
                },
                renderedTexts,
              ),
            );
            if (isPvp) {
              const pvpTag = row.opponentCoachName
                ? `USER vs USER · ${row.opponentCoachName.toUpperCase()}`
                : "USER vs USER";
              s.push(
                renderGlyphText(
                  pvpTag,
                  x + 62,
                  mcy + 16,
                  { size: 11, weight: 700, color: COLORS.gold, spacing: 1, maxWidth: oppMaxW },
                  renderedTexts,
                ),
              );
            }
          }
        } else if (row.fallbackOpponentText) {
          s.push(
            renderGlyphText(
              row.fallbackOpponentText,
              x + 16,
              mcy + 6,
              { size: 17, weight: 700, color: "#dbe1e8", maxWidth: gridCardW - 32 },
              renderedTexts,
            ),
          );
        } else {
          s.push(
            renderGlyphText(
              "Opponent TBD",
              x + 16,
              mcy + 6,
              { size: 16, weight: 500, color: COLORS.muted2, maxWidth: gridCardW - 32 },
              renderedTexts,
            ),
          );
        }
      });
    }
  } else {
    // Preseason / offseason: YOUR PROGRAMS
    const rows = input.programs ?? [];
    if (rows.length === 0) {
      s.push(
        `<rect x="${LX}" y="${GY}" width="${FW}" height="76" rx="14" fill="${COLORS.card}" stroke="${COLORS.cardStroke}" stroke-width="2"/>`,
      );
      s.push(
        renderGlyphText(
          "Coach list unavailable right now.",
          LX + 24,
          GY + 45,
          { size: 18, weight: 500, color: COLORS.muted, maxWidth: FW - 48 },
          renderedTexts,
        ),
      );
    } else {
      // Featured ELO #1 program card
      const leader = rows[0];
      const fcy = GY + FH / 2;
      s.push(
        `<rect x="${LX}" y="${GY}" width="${FW}" height="${FH}" rx="16" fill="url(#feat)" stroke="${COLORS.gold}" stroke-width="2.5"/>`,
      );
      s.push(
        `<rect x="${LX}" y="${GY + 18}" width="6" height="${FH - 36}" rx="3" fill="${COLORS.gold}"/>`,
      );

      const bx = LX + 26;
      const bw = 118;
      const bh = 64;
      s.push(
        `<rect x="${bx}" y="${fcy - bh / 2}" width="${bw}" height="${bh}" rx="12" fill="${COLORS.gold}"/>`,
      );
      s.push(renderCrownGlyph(bx + bw / 2 - 14, fcy - bh / 2 + 8, 28, "#2a2008"));
      s.push(
        renderGlyphText(
          "ELO #1",
          bx + bw / 2,
          fcy + bh / 2 - 11,
          { size: 17, weight: 900, color: "#2a2008", anchor: "middle", spacing: 1.5 },
          renderedTexts,
        ),
      );

      const flx = bx + bw + 22;
      if (hasLogo(leader.teamName)) {
        layers.push({ teamName: leader.teamName, x: flx, y: fcy - 34, size: 68 });
      } else {
        s.push(renderInitialsBadge(leader.teamName, flx, fcy - 34, 68, renderedTexts));
      }

      const ftx = flx + 68 + 20;
      s.push(
        renderGlyphText(
          leader.teamName,
          ftx,
          fcy - 4,
          { size: 32, weight: 900, color: COLORS.white, maxWidth: 360 },
          renderedTexts,
        ),
      );
      s.push(
        renderGlyphText(
          leader.coachName,
          ftx,
          fcy + 26,
          { size: 19, weight: 500, color: "#d9c48a", maxWidth: 360 },
          renderedTexts,
        ),
      );

      // Right pills: AP + rank pill, OVR pill, ELO pill
      let px = LX + FW - 24;
      const leaderElo = leader.elo ?? 1500;
      const eloW = measurePillWidth(formatEloPillText(leaderElo), { h: 40, size: 20, pad: 16, spacing: 0.4 });
      px -= eloW;
      s.push(buildEloPill(px, fcy, leaderElo, renderedTexts, { h: 40, size: 20, pad: 16 }).svg);
      px -= 12;

      if (leader.overall !== undefined && leader.overall > 0) {
        const ovrW = measurePillWidth(`${Math.round(leader.overall)} OVR`, { h: 40, size: 20, pad: 16 });
        px -= ovrW;
        s.push(buildOvrPill(px, fcy, leader.overall, renderedTexts, { h: 40, size: 20, pad: 16 }).svg);
        px -= 12;
      }

      const rankW = 70;
      px -= rankW;
      s.push(buildRankPill(px, fcy, leader.apRank, renderedTexts, { h: 40, size: 20, w: rankW }).svg);
      s.push(
        renderGlyphText(
          "AP",
          px - 12,
          fcy + 6,
          { size: 13, weight: 700, color: "#b9a36a", anchor: "end", spacing: 1.2 },
          renderedTexts,
        ),
      );

      // Remaining coaches in 3-column grid (no .slice truncation)
      rows.slice(1).forEach((row, index) => {
        const x = LX + (index % 3) * (gridCardW + gridGapX);
        const y = G2Y + Math.floor(index / 3) * (gridCardH + gridGapY);
        s.push(
          `<rect x="${x}" y="${y}" width="${gridCardW}" height="${gridCardH}" rx="14" fill="${COLORS.card}" stroke="${COLORS.cardStroke}" stroke-width="2"/>`,
        );
        const eloPos = row.eloPosition ?? index + 2;
        s.push(
          renderGlyphText(
            `ELO #${eloPos}`,
            x + gridCardW - 16,
            y + 24,
            { size: 12, weight: 700, color: "#7f8b99", anchor: "end", spacing: 1.2 },
            renderedTexts,
          ),
        );

        if (hasLogo(row.teamName)) {
          layers.push({ teamName: row.teamName, x: x + 18, y: y + 16, size: 52 });
        } else {
          s.push(renderInitialsBadge(row.teamName, x + 18, y + 16, 52, renderedTexts));
        }

        const teamMaxW = gridCardW - 84 - 64;
        let teamSize = 24;
        while (teamSize > 17 && measureCardText(row.teamName, { size: teamSize, weight: 700 }) > teamMaxW) {
          teamSize -= 0.5;
        }
        s.push(
          renderGlyphText(
            row.teamName,
            x + 84,
            y + 40,
            { size: teamSize, weight: 700, color: COLORS.white, maxWidth: teamMaxW },
            renderedTexts,
          ),
        );
        s.push(
          renderGlyphText(
            row.coachName,
            x + 84,
            y + 64,
            { size: 16, weight: 500, color: COLORS.muted, maxWidth: gridCardW - 84 - 16 },
            renderedTexts,
          ),
        );

        // Bottom pill row: AP Rank + OVR (if available) + ELO
        const pcy = y + gridCardH - 26;
        const inner = gridCardW - 32;
        const pg = 8;
        const wr = 56;
        let qx = x + 16;
        s.push(buildRankPill(qx, pcy, row.apRank, renderedTexts, { h: 30, size: 15, w: wr }).svg);
        qx += wr + pg;

        const hasOvr = row.overall !== undefined && row.overall > 0;
        let wo = 0;
        if (hasOvr) {
          wo = measureCardText("99 OVR", { size: 15, weight: 700 }) + 22;
          s.push(buildOvrPill(qx, pcy, row.overall!, renderedTexts, { h: 30, size: 15, w: wo }).svg);
          qx += wo + pg;
        }

        const we = inner - wr - (hasOvr ? wo + 2 * pg : pg);
        const rowElo = row.elo ?? 1500;
        s.push(buildEloPill(qx, pcy, rowElo, renderedTexts, { h: 30, size: 15, w: we }).svg);
      });
    }
  }

  // ---------- What's New 3-across strip ----------
  if (stripCallouts.length > 0) {
    s.push(
      renderGlyphText(
        "WHAT'S NEW THIS WEEK",
        LX,
        SY + 22,
        { size: 22, weight: 900, color: COLORS.white, spacing: 2 },
        renderedTexts,
      ),
    );

    const sg = 16;
    const sw = (FW - (stripCallouts.length - 1) * sg) / stripCallouts.length;
    stripCallouts.forEach((callout, index) => {
      const x = LX + index * (sw + sg);
      const color = accentColor(callout.accent);
      const showLogo = Boolean(callout.logoTeamName && hasLogo(callout.logoTeamName));
      const textX = x + 26;
      const logoSize = 44;
      const headerMaxW = sw - 26 - (showLogo ? logoSize + 24 : 18);
      const bodyMaxW = sw - 26 - 18;

      s.push(
        `<rect x="${x}" y="${sTop}" width="${sw}" height="${sH}" rx="14" fill="${COLORS.card}" stroke="${COLORS.cardStroke}" stroke-width="2"/>`,
      );
      s.push(
        `<rect x="${x}" y="${sTop + 16}" width="6" height="${sH - 32}" rx="3" fill="${color}"/>`,
      );
      s.push(
        renderGlyphText(
          callout.key,
          textX,
          sTop + 32,
          { size: 14, weight: 700, color, spacing: 1.8, maxWidth: headerMaxW },
          renderedTexts,
        ),
      );

      let titleSize = 22;
      while (titleSize > 16 && measureCardText(callout.title, { size: titleSize, weight: 700 }) > headerMaxW) {
        titleSize -= 0.5;
      }
      s.push(
        renderGlyphText(
          callout.title,
          textX,
          sTop + 62,
          { size: titleSize, weight: 700, color: COLORS.white, maxWidth: headerMaxW },
          renderedTexts,
        ),
      );

      let bodySize = 16;
      while (bodySize > 13 && measureCardText(callout.body, { size: bodySize, weight: 400 }) > bodyMaxW) {
        bodySize -= 0.5;
      }
      s.push(
        renderGlyphText(
          callout.body,
          textX,
          sTop + 90,
          { size: bodySize, weight: 400, color: COLORS.muted, maxWidth: bodyMaxW },
          renderedTexts,
        ),
      );

      if (showLogo && callout.logoTeamName) {
        layers.push({
          teamName: callout.logoTeamName,
          x: x + sw - 16 - logoSize,
          y: sTop + 14,
          size: logoSize,
        });
      }
    });
  }

  // ---------- Flat non-button Daily Drive editorial preview note ----------
  if (dailyDriveNote) {
    s.push(
      `<line x1="${LX}" y1="${ny}" x2="${LX + FW}" y2="${ny}" stroke="#273244" stroke-width="1.5"/>`,
    );
    s.push(
      `<rect x="${LX}" y="${ny + 12}" width="3" height="22" fill="${COLORS.blue}" fill-opacity="0.8"/>`,
    );
    const noteKey = dailyDriveNote.key.trim().toUpperCase() || "DAILY DRIVE";
    s.push(
      renderGlyphText(
        noteKey,
        LX + 14,
        ny + 29,
        { size: 14, weight: 700, color: "#8fb5e8", spacing: 2 },
        renderedTexts,
      ),
    );
    const kx = LX + 14 + measureCardText(noteKey, { size: 14, weight: 700, spacing: 2 }) + 16;
    const noteMaxW = Math.max(120, LX + FW - kx);
    let noteSize = 16;
    while (noteSize > 13 && measureCardText(dailyDriveNote.body, { size: noteSize, weight: 500 }) > noteMaxW) {
      noteSize -= 0.5;
    }
    s.push(
      renderGlyphText(
        dailyDriveNote.body,
        kx,
        ny + 29,
        { size: noteSize, weight: 500, color: COLORS.muted, maxWidth: noteMaxW },
        renderedTexts,
      ),
    );
  }

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${CARD_WIDTH}" height="${cardHeight}" viewBox="0 0 ${CARD_WIDTH} ${cardHeight}">` +
    defs +
    s.join("") +
    "</svg>";

  return { svg, width: CARD_WIDTH, height: cardHeight, layers, renderedTexts, pulseTileTops };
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
