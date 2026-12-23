import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as fontkit from "fontkit";
import type { Font } from "fontkit";
import sharp from "sharp";
import { loadTeamLogo } from "./teamLogos";

/**
 * Persistent #week-advances advance status card.
 *
 * Visual parity with the #lobby Option C Elo-sorted week-advance card:
 * 1200px dark broadcast canvas, hero with gold deadline box (including the
 * commissioner DEADLINE PAUSED state), a featured ELO #1 slot, and a 3-column
 * grid of the remaining coaches with no truncation. On top of that it keeps
 * everything a live status card needs: a per-coach Ready / Discord ready /
 * Not ready badge and an "X / Y READY" summary.
 */

export const STATUS_CARD_WIDTH = 1200;
const HERO_HEIGHT = 300;
const LX = 44;
const FW = STATUS_CARD_WIDTH - LX * 2; // 1112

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
  amber: "#e5b34b",
  red: "#f05252",
} as const;

export type StatusReadyState = "ready" | "discord" | "not";

export interface DynastyStatusPosterMember {
  teamName: string;
  userName: string;
  role: string;
  ready: boolean;
  declaredReady: boolean;
  gameResult: string;
  opponent: string;
  recruitingHours: number;
  autoPilot: string;
  /** Elo rating (defaults to 1,500 when the Elo table has no entry yet). */
  elo?: number;
  /** 1-based Elo position across the whole league (not just the page). */
  eloPosition?: number;
  apRank?: number;
  overall?: number;
  /** Season record, only supplied once at least one game has been played. */
  record?: string;
}

export interface DynastyStatusPosterInput {
  leagueId: number;
  periodDisplayName: string;
  season: number;
  dataVersion: number;
  pulledAt: string;
  firstSeenAt: string;
  lastSeenAt: string;
  deadline?: string;
  deadlinePaused?: boolean;
  deadlineByCommissioner?: boolean;
  /** In-game week index, used for the deadline caption (e.g. PRESEASON ENDS). */
  weekIndex?: number;
  /** League display name for the eyebrow line. */
  dynastyName?: string;
  /** Ready coaches across the whole league (in-game ready or Discord declared). */
  readyCount?: number;
  /** Active human coaches across the whole league. */
  coachCount?: number;
  members: DynastyStatusPosterMember[];
}

interface LogoLayer {
  teamName: string;
  x: number;
  y: number;
  size: number;
}

const ROBOTO_FONT_DIRECTORY = join(process.cwd(), "node_modules", "@fontsource", "roboto", "files");

function openFont(fileName: string): Font {
  const font = fontkit.create(readFileSync(join(ROBOTO_FONT_DIRECTORY, fileName)));
  if (!("layout" in font)) {
    throw new Error(`Unsupported status card font collection: ${fileName}`);
  }
  return font;
}

const FONTS: Record<400 | 500 | 700 | 900, Font> = {
  400: openFont("roboto-latin-400-normal.woff"),
  500: openFont("roboto-latin-500-normal.woff"),
  700: openFont("roboto-latin-700-normal.woff"),
  900: openFont("roboto-latin-900-normal.woff"),
};

function pickFont(weight = 400): Font {
  if (weight >= 800) return FONTS[900];
  if (weight >= 600) return FONTS[700];
  if (weight >= 500) return FONTS[500];
  return FONTS[400];
}

interface TextStyle {
  size?: number;
  weight?: number;
  color?: string;
  anchor?: "start" | "middle" | "end";
  spacing?: number;
  maxWidth?: number;
}

function measure(value: string, options: TextStyle = {}): number {
  const font = pickFont(options.weight);
  const scale = (options.size ?? 18) / font.unitsPerEm;
  const text = String(value);
  const run = font.layout(text);
  let width = run.positions.reduce((sum, pos) => sum + pos.xAdvance, 0) * scale;
  if (options.spacing) {
    width += options.spacing * Math.max(0, Array.from(text).length - 1);
  }
  return width;
}

function sanitize(value: string, font: Font): string {
  return Array.from(String(value).replace(/\s*\u2192\s*/g, " to "))
    .map((ch) => {
      const cp = ch.codePointAt(0);
      if (cp === undefined || font.hasGlyphForCodePoint(cp)) return ch;
      if (ch === "\u2013" || ch === "\u2014") return "-";
      return "";
    })
    .join("");
}

function fit(value: string, options: TextStyle): string {
  const font = pickFont(options.weight);
  const compact = sanitize(value, font).replace(/\s+/g, " ").trim();
  if (options.maxWidth === undefined || measure(compact, options) <= options.maxWidth) {
    return compact;
  }
  const chars = Array.from(compact);
  while (chars.length > 0) {
    chars.pop();
    const candidate = `${chars.join("").trimEnd()}\u2026`;
    if (measure(candidate, options) <= options.maxWidth) {
      return candidate;
    }
  }
  return "\u2026";
}

function text(
  value: string,
  x: number,
  y: number,
  options: TextStyle,
  rendered: string[],
): string {
  const shown = fit(value, options);
  rendered.push(shown);
  const font = pickFont(options.weight);
  const size = options.size ?? 18;
  const scale = size / font.unitsPerEm;
  const spacing = options.spacing ?? 0;
  const total = measure(shown, { ...options, maxWidth: undefined });
  let cursorX = x;
  if (options.anchor === "middle") cursorX -= total / 2;
  else if (options.anchor === "end") cursorX -= total;

  const parts: string[] = [];
  for (const ch of Array.from(shown)) {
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
  return `<g fill="${options.color ?? COLORS.white}">${parts.join("")}</g>`;
}

function initialsBadge(teamName: string, x: number, y: number, size: number, rendered: string[]): string {
  const words = teamName.replace(/[^A-Za-z0-9\s]/g, " ").trim().split(/\s+/).filter(Boolean);
  const initials = words.length >= 2
    ? words.slice(0, 2).map((w) => w[0]).join("").toUpperCase()
    : teamName.replace(/[^A-Za-z0-9]/g, "").slice(0, 3).toUpperCase() || "?";
  const fontSize = Math.max(11, Math.round(size * 0.34));
  return (
    `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="${Math.round(size * 0.22)}" fill="#26313d" stroke="#3c4958" stroke-width="1.2"/>` +
    text(initials, x + size / 2, y + size / 2 + fontSize * 0.35, {
      size: fontSize, weight: 700, anchor: "middle", maxWidth: size - 6,
    }, rendered)
  );
}

function crown(x: number, y: number, width: number, color: string): string {
  const height = width * 0.78;
  const pts: ReadonlyArray<[number, number]> = [
    [0, 0.30], [0.25, 0.56], [0.5, 0.08], [0.75, 0.56], [1, 0.30], [0.90, 0.80], [0.10, 0.80],
  ];
  const d = "M" + pts.map(([px, py]) => `${(px * width).toFixed(2)} ${(py * height).toFixed(2)}`).join(" L") + " Z";
  let out = `<path d="${d}" transform="translate(${x} ${y})" fill="${color}" stroke="${color}" stroke-width="1.2" stroke-linejoin="round"/>`;
  out += `<rect x="${x}" y="${y + height * 0.86}" width="${width}" height="${height * 0.14}" rx="1.5" fill="${color}"/>`;
  for (const [px, py] of [[0, 0.30], [0.5, 0.08], [1, 0.30]] as const) {
    out += `<circle cx="${x + px * width}" cy="${y + py * height}" r="${width * 0.075}" fill="${color}"/>`;
  }
  return out;
}

interface PillOptions {
  size?: number;
  h?: number;
  pad?: number;
  w?: number;
  fill?: string;
  stroke?: string;
  color?: string;
  spacing?: number;
}

function pillWidth(label: string, options: PillOptions = {}): number {
  return options.w ?? measure(label, { size: options.size ?? 16, weight: 700, spacing: options.spacing }) + (options.pad ?? 12) * 2;
}

function pill(x: number, cy: number, label: string, rendered: string[], options: PillOptions = {}): { w: number; svg: string } {
  const size = options.size ?? 16;
  const h = options.h ?? 30;
  const w = pillWidth(label, options);
  const svg =
    `<rect x="${x}" y="${cy - h / 2}" width="${w}" height="${h}" rx="8" fill="${options.fill ?? "#1f2833"}" stroke="${options.stroke ?? "#3a4656"}" stroke-width="1.4"/>` +
    text(label, x + w / 2, cy + size * 0.36, {
      size, weight: 700, color: options.color ?? COLORS.white, anchor: "middle", spacing: options.spacing, maxWidth: Math.max(20, w - 8),
    }, rendered);
  return { w, svg };
}

function rankPill(x: number, cy: number, rank: number | undefined, rendered: string[], options: PillOptions = {}) {
  const ranked = rank !== undefined && rank > 0 && rank <= 25;
  return pill(x, cy, ranked ? `#${rank}` : "NR", rendered, {
    fill: ranked ? COLORS.goldBg : "#1d242d",
    stroke: ranked ? COLORS.goldStroke : "#3a4656",
    color: ranked ? COLORS.gold : COLORS.muted,
    ...options,
  });
}

function ovrPill(x: number, cy: number, overall: number, rendered: string[], options: PillOptions = {}) {
  return pill(x, cy, `${Math.round(overall)} OVR`, rendered, {
    fill: "#1a2330", stroke: "#34425a", color: "#dbe6f5", ...options,
  });
}

function eloText(elo: number): string {
  return `${Math.round(elo).toLocaleString("en-US")} ELO`;
}

function eloPill(x: number, cy: number, elo: number, rendered: string[], options: PillOptions = {}) {
  return pill(x, cy, eloText(elo), rendered, {
    fill: "#16263d", stroke: "#3b6498", color: "#9cc6ff", spacing: 0.4, ...options,
  });
}

/**
 * Format an ISO deadline as static Eastern time: `Fri, Dec 25  ·  8:00 PM EST`,
 * matching the #lobby Option C card. Never produces relative strings.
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
  return `${weekday}, ${month} ${day}  \u00b7  ${hour}:${minute} ${dayPeriod} ${tz}`;
}

/** Game week indices: Week 0 (1) through National Championship (18). */
function isGameWeekIndex(index: number): boolean {
  return index >= 1 && index <= 18;
}

export function getReadyState(member: Pick<DynastyStatusPosterMember, "ready" | "declaredReady">): StatusReadyState {
  if (member.ready) return "ready";
  if (member.declaredReady) return "discord";
  return "not";
}

const READY_STYLE: Record<StatusReadyState, { label: string; bg: string; stroke: string; fg: string }> = {
  ready: { label: "READY", bg: "#173a26", stroke: "#3f9a5f", fg: "#7fe0a0" },
  discord: { label: "DISCORD READY", bg: "#3a3019", stroke: "#ad8c42", fg: "#f6d37b" },
  not: { label: "NOT READY", bg: "#3a1d20", stroke: "#9a3f45", fg: "#ff8a8f" },
};

/** Ready badge with a status dot, right-aligned to `rightX`. */
function readyBadge(
  rightX: number,
  cy: number,
  state: StatusReadyState,
  rendered: string[],
  options: { h?: number; size?: number } = {},
): { w: number; svg: string } {
  const style = READY_STYLE[state];
  const size = options.size ?? 15;
  const h = options.h ?? 32;
  const dot = 5;
  const pad = 12;
  const labelW = measure(style.label, { size, weight: 700, spacing: 1 });
  const w = pad + dot * 2 + 8 + labelW + pad;
  const x = rightX - w;
  const svg =
    `<rect x="${x}" y="${cy - h / 2}" width="${w}" height="${h}" rx="${h / 2}" fill="${style.bg}" stroke="${style.stroke}" stroke-width="1.6"/>` +
    `<circle cx="${x + pad + dot}" cy="${cy}" r="${dot}" fill="${style.fg}"/>` +
    text(style.label, x + pad + dot * 2 + 8, cy + size * 0.36, {
      size, weight: 700, color: style.fg, spacing: 1,
    }, rendered);
  return { w, svg };
}

function formatEasternTime(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) {
    return "time unavailable";
  }
  return new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "America/New_York",
    timeZoneName: "short",
  }).format(date);
}

/** Strict in-game label: raw API period text such as "2026 PRE Wk 1" becomes "Preseason". */
export function toInGameWeekLabel(label: string): string {
  const trimmed = label.trim().replace(/\s+/g, " ");
  const stripped = trimmed.replace(/^\d{4}\s*[-:]?\s*/, "").trim();
  if (/^pre(?:season|[\s-]?season)?(?:\s*(?:wk\.?|week)\s*\d+)?$/i.test(stripped)) {
    return "Preseason";
  }
  return trimmed || "Current week";
}

function contextLine(member: DynastyStatusPosterMember): string {
  const parts: string[] = [];
  if (member.record) parts.push(member.record);
  const opponent = member.opponent?.trim() ?? "";
  const result = member.gameResult?.trim() ?? "";
  if (opponent.toLowerCase() === "bye") {
    parts.push("Bye");
  } else if (result) {
    parts.push(opponent ? `${result} vs ${opponent}` : result);
  } else if (opponent && member.record) {
    parts.push(`vs ${opponent}`);
  }
  if (member.autoPilot && /^(on|yes|true)$/i.test(member.autoPilot.trim())) {
    parts.push("Autopilot on");
  }
  return parts.join("  \u00b7  ");
}

export interface BuiltStatusCardSvg {
  svg: string;
  width: number;
  height: number;
  layers: LogoLayer[];
  renderedTexts: string[];
}

export function buildDynastyStatusPosterSvg(
  input: DynastyStatusPosterInput,
  options?: { hasLogo?: (teamName: string) => boolean },
): BuiltStatusCardSvg {
  const hasLogo = options?.hasLogo ?? (() => false);
  const layers: LogoLayer[] = [];
  const rendered: string[] = [];
  const s: string[] = [];

  const BY = HERO_HEIGHT + 26; // 326
  const GY = BY + 42; // 368
  const FH = 104;
  const G2Y = GY + FH + 14;
  const gridGapX = 16;
  const gridGapY = 12;
  const gridCardH = 132;
  const gridCardW = (FW - 2 * gridGapX) / 3; // 360

  const members = input.members;
  const count = members.length;
  const remaining = Math.max(0, count - 1);
  const gridRows = remaining > 0 ? Math.ceil(remaining / 3) : 0;
  const bodyBottom = count === 0 ? GY + 76 : gridRows === 0 ? GY + FH : G2Y + gridRows * gridCardH + (gridRows - 1) * gridGapY;
  const footerY = bodyBottom + 34;
  const height = footerY + 22;

  const defs =
    "<defs>" +
    `<linearGradient id="bg" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stop-color="${COLORS.bg0}"/><stop offset="1" stop-color="${COLORS.bg1}"/></linearGradient>` +
    '<linearGradient id="hero" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stop-color="#22304a"/><stop offset="0.55" stop-color="#18222f"/><stop offset="1" stop-color="#121820"/></linearGradient>' +
    '<radialGradient id="glow" cx="0.15" cy="0.2" r="0.7"><stop offset="0" stop-color="#f6d37b" stop-opacity="0.16"/><stop offset="1" stop-color="#f6d37b" stop-opacity="0"/></radialGradient>' +
    '<linearGradient id="feat" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stop-color="#3a3019"/><stop offset="0.45" stop-color="#221f1a"/><stop offset="1" stop-color="#171e26"/></linearGradient>' +
    "</defs>";
  s.push('<rect width="100%" height="100%" fill="url(#bg)"/>');

  // hero
  s.push(`<rect x="0" y="0" width="${STATUS_CARD_WIDTH}" height="${HERO_HEIGHT}" fill="url(#hero)"/>`);
  s.push(`<rect x="0" y="0" width="${STATUS_CARD_WIDTH}" height="${HERO_HEIGHT}" fill="url(#glow)"/>`);
  s.push(`<rect x="0" y="${HERO_HEIGHT - 3}" width="${STATUS_CARD_WIDTH}" height="3" fill="${COLORS.gold}"/>`);

  const dynastyPart = input.dynastyName?.trim() ? `  \u00b7  ${input.dynastyName.trim().toUpperCase()}` : "";
  s.push(text(`CHAOS DYNASTY${dynastyPart}  \u00b7  ADVANCE STATUS`, 44, 46, {
    size: 18, weight: 700, color: COLORS.gold, spacing: 2.5, maxWidth: STATUS_CARD_WIDTH - 88,
  }, rendered));

  const weekLabel = toInGameWeekLabel(input.periodDisplayName).toUpperCase();
  const PX = 604;
  const PW = STATUS_CARD_WIDTH - 44 - PX; // 552
  const maxLabelRight = PX - 30;
  let labelSize = 66;
  while (labelSize > 34 && measure(weekLabel, { size: labelSize, weight: 900, spacing: 1 }) > maxLabelRight - 44) {
    labelSize -= 1;
  }
  s.push(text(weekLabel, 44, 112, {
    size: labelSize, weight: 900, color: "#ffffff", spacing: 1, maxWidth: maxLabelRight - 44,
  }, rendered));

  const coachTotal = input.coachCount ?? count;
  const readyTotal = input.readyCount ?? members.filter((m) => getReadyState(m) !== "not").length;
  const waiting = Math.max(0, coachTotal - readyTotal);
  const allReady = coachTotal > 0 && waiting === 0;
  const subtitle = coachTotal === 0
    ? "No coaches were returned for this period."
    : allReady
      ? "Every coach is ready to advance."
      : `${waiting} ${waiting === 1 ? "coach" : "coaches"} still waiting to ready up.`;
  s.push(text(subtitle, 44, 152, { size: 21, weight: 500, color: "#c3ccd6", maxWidth: 546 }, rendered));

  // Deadline box (Option C static Eastern time, with the commissioner paused state)
  const DX = 44;
  const DY = 172;
  const DW = 546;
  const DH = 100;
  const isPaused = Boolean(input.deadlinePaused);
  const formattedDeadline = isPaused ? undefined : formatEasternDeadline(input.deadline);
  let caption: string;
  if (isPaused) {
    caption = "DEADLINE PAUSED";
  } else if (input.weekIndex !== undefined && input.weekIndex >= 0) {
    caption = !formattedDeadline
      ? "DEADLINE"
      : isGameWeekIndex(input.weekIndex)
        ? "GAME WEEK ENDS"
        : `${toInGameWeekLabel(input.periodDisplayName).toUpperCase()} ENDS`;
  } else {
    caption = formattedDeadline
      ? `${toInGameWeekLabel(input.periodDisplayName).toUpperCase()} ENDS`
      : "DEADLINE";
  }
  if (!isPaused && input.deadlineByCommissioner && formattedDeadline) {
    caption = `${caption}  \u00b7  SET BY COMMISSIONER`;
  }
  const deadlineValue = isPaused ? "Clock held by commissioner" : (formattedDeadline ?? "Not set");
  s.push(`<rect x="${DX}" y="${DY}" width="${DW}" height="${DH}" rx="16" fill="${COLORS.goldBg}" stroke="${COLORS.goldStroke}" stroke-width="2"/>`);
  s.push(text(caption, DX + 24, DY + 36, {
    size: 16, weight: 700, color: "#d9b765", spacing: 2, maxWidth: DW - 56,
  }, rendered));
  let deadlineSize = 40;
  const deadlineMaxTextW = DW - 24 - 36;
  while (deadlineSize > 24 && measure(deadlineValue, { size: deadlineSize, weight: 900 }) > deadlineMaxTextW) {
    deadlineSize -= 0.5;
  }
  s.push(text(deadlineValue, DX + 24, DY + 80, {
    size: deadlineSize,
    weight: 900,
    color: isPaused || formattedDeadline ? COLORS.gold : COLORS.muted,
    maxWidth: deadlineMaxTextW,
  }, rendered));

  // Ready summary panel (right side of hero)
  s.push(text("READY CHECK", PX, 104, { size: 16, weight: 700, color: "#9fb0c4", spacing: 2.5 }, rendered));
  const panelTop = 118;
  const panelH = 154;
  s.push(`<rect x="${PX}" y="${panelTop}" width="${PW}" height="${panelH}" rx="16" fill="#141c27" fill-opacity="0.9" stroke="#2e3b4d" stroke-width="1.5"/>`);
  const summary = `${readyTotal} / ${coachTotal} READY`;
  s.push(text(summary, PX + 24, panelTop + 62, {
    size: 44, weight: 900, color: allReady ? COLORS.green : COLORS.white, spacing: 1,
  }, rendered));
  const discordCount = members.filter((m) => getReadyState(m) === "discord").length;
  const breakdown = [
    `${waiting} waiting`,
    discordCount > 0 ? `${discordCount} Discord ready` : "",
  ].filter(Boolean).join("  \u00b7  ");
  s.push(text(coachTotal === 0 ? "No coaches" : breakdown, PX + 24, panelTop + 94, {
    size: 17, weight: 500, color: COLORS.muted,
  }, rendered));
  // Progress bar
  const barX = PX + 24;
  const barW = PW - 48;
  const barY = panelTop + 114;
  s.push(`<rect x="${barX}" y="${barY}" width="${barW}" height="14" rx="7" fill="#26313d"/>`);
  if (coachTotal > 0 && readyTotal > 0) {
    const fillW = Math.max(14, Math.round(barW * Math.min(1, readyTotal / coachTotal)));
    s.push(`<rect x="${barX}" y="${barY}" width="${fillW}" height="14" rx="7" fill="${allReady ? COLORS.green : "#3f9a5f"}"/>`);
  }

  // body
  s.push(text("COACH READINESS", LX, BY + 24, { size: 22, weight: 900, color: COLORS.white, spacing: 2 }, rendered));
  s.push(text("SORTED BY ELO  \u00b7  AP RANK \u00b7 TEAM OVR \u00b7 ELO RATING", LX + FW, BY + 23, {
    size: 12, weight: 700, color: "#7f8b99", anchor: "end", spacing: 1.2,
  }, rendered));

  const logo = (teamName: string, x: number, y: number, size: number) => {
    if (hasLogo(teamName)) {
      layers.push({ teamName, x, y, size });
      return "";
    }
    return initialsBadge(teamName, x, y, size, rendered);
  };

  if (count === 0) {
    s.push(`<rect x="${LX}" y="${GY}" width="${FW}" height="76" rx="14" fill="${COLORS.card}" stroke="${COLORS.cardStroke}" stroke-width="2"/>`);
    s.push(text("Coach list unavailable right now.", LX + 24, GY + 45, {
      size: 18, weight: 500, color: COLORS.muted, maxWidth: FW - 48,
    }, rendered));
  } else {
    // Featured first slot (ELO #1 when it is the top ranked coach)
    const lead = members[0];
    const leadPos = lead.eloPosition ?? 1;
    const featured = leadPos === 1;
    const fcy = GY + FH / 2;
    s.push(`<rect x="${LX}" y="${GY}" width="${FW}" height="${FH}" rx="16" fill="${featured ? "url(#feat)" : COLORS.card}" stroke="${featured ? COLORS.gold : COLORS.cardStroke}" stroke-width="${featured ? 2.5 : 2}"/>`);
    if (featured) {
      s.push(`<rect x="${LX}" y="${GY + 18}" width="6" height="${FH - 36}" rx="3" fill="${COLORS.gold}"/>`);
    }
    const bx = LX + 26;
    const bw = 118;
    const bh = 64;
    s.push(`<rect x="${bx}" y="${fcy - bh / 2}" width="${bw}" height="${bh}" rx="12" fill="${featured ? COLORS.gold : "#26313d"}"/>`);
    if (featured) {
      s.push(crown(bx + bw / 2 - 14, fcy - bh / 2 + 8, 28, "#2a2008"));
    }
    s.push(text(`ELO #${leadPos}`, bx + bw / 2, featured ? fcy + bh / 2 - 11 : fcy + 8, {
      size: 17, weight: 900, color: featured ? "#2a2008" : COLORS.white, anchor: "middle", spacing: 1.5,
    }, rendered));

    const flx = bx + bw + 22;
    s.push(logo(lead.teamName, flx, fcy - 34, 68));
    const ftx = flx + 68 + 20;

    const fright = LX + FW - 24;
    const leadBadge = readyBadge(fright, fcy, getReadyState(lead), rendered, { h: 44, size: 19 });
    s.push(leadBadge.svg);

    // Pills sit left of the ready badge
    let px = fright - leadBadge.w - 22;
    const leadElo = lead.elo ?? 1500;
    const bigPill = { h: 40, size: 20, pad: 16 };
    const eloW = pillWidth(eloText(leadElo), { ...bigPill, spacing: 0.4 });
    px -= eloW;
    s.push(eloPill(px, fcy, leadElo, rendered, bigPill).svg);
    if (lead.overall !== undefined && lead.overall > 0) {
      px -= 12;
      const ovrW = pillWidth(`${Math.round(lead.overall)} OVR`, bigPill);
      px -= ovrW;
      s.push(ovrPill(px, fcy, lead.overall, rendered, bigPill).svg);
    }
    px -= 12 + 70;
    s.push(rankPill(px, fcy, lead.apRank, rendered, { ...bigPill, w: 70 }).svg);
    s.push(text("AP", px - 12, fcy + 6, { size: 13, weight: 700, color: "#b9a36a", anchor: "end", spacing: 1.2 }, rendered));

    const nameMaxW = Math.max(120, px - 44 - ftx);
    s.push(text(lead.teamName, ftx, fcy - 4, { size: 32, weight: 900, color: COLORS.white, maxWidth: nameMaxW }, rendered));
    const leadContext = contextLine(lead);
    const leadSub = leadContext ? `${lead.userName}  \u00b7  ${leadContext}` : lead.userName;
    s.push(text(leadSub, ftx, fcy + 26, { size: 19, weight: 500, color: "#d9c48a", maxWidth: nameMaxW }, rendered));

    // Remaining coaches, 3-column grid, no truncation
    members.slice(1).forEach((row, index) => {
      const x = LX + (index % 3) * (gridCardW + gridGapX);
      const y = G2Y + Math.floor(index / 3) * (gridCardH + gridGapY);
      const state = getReadyState(row);
      const stroke = state === "ready" ? "#2f6b45" : state === "discord" ? COLORS.goldStroke : COLORS.cardStroke;
      s.push(`<rect x="${x}" y="${y}" width="${gridCardW}" height="${gridCardH}" rx="14" fill="${COLORS.card}" stroke="${stroke}" stroke-width="2"/>`);
      const pos = row.eloPosition ?? index + 2;
      s.push(text(`ELO #${pos}`, x + gridCardW - 16, y + 24, {
        size: 12, weight: 700, color: "#7f8b99", anchor: "end", spacing: 1.2,
      }, rendered));
      s.push(logo(row.teamName, x + 18, y + 14, 52));
      const teamMaxW = gridCardW - 84 - 64;
      let teamSize = 24;
      while (teamSize > 17 && measure(row.teamName, { size: teamSize, weight: 700 }) > teamMaxW) {
        teamSize -= 0.5;
      }
      s.push(text(row.teamName, x + 84, y + 38, { size: teamSize, weight: 700, color: COLORS.white, maxWidth: teamMaxW }, rendered));
      s.push(text(row.userName, x + 84, y + 62, { size: 16, weight: 500, color: COLORS.muted, maxWidth: gridCardW - 84 - 16 }, rendered));

      // Status row: ready badge on the left, context on the right
      const scy = y + 86;
      // readyBadge right-aligns, so measure it first to place it at the left edge.
      const badgeLeft = readyBadge(0, scy, state, [], { h: 26, size: 12 }).w;
      s.push(readyBadge(x + 16 + badgeLeft, scy, state, rendered, { h: 26, size: 12 }).svg);
      const ctx = contextLine(row);
      if (ctx) {
        s.push(text(ctx, x + gridCardW - 16, scy + 5, {
          size: 13, weight: 500, color: COLORS.muted, anchor: "end", maxWidth: gridCardW - 32 - badgeLeft - 12,
        }, rendered));
      }

      // Bottom pill row: AP rank, OVR, Elo
      const pcy = y + gridCardH - 20;
      const inner = gridCardW - 32;
      const pg = 8;
      const wr = 56;
      let qx = x + 16;
      s.push(rankPill(qx, pcy, row.apRank, rendered, { h: 28, size: 15, w: wr }).svg);
      qx += wr + pg;
      let wo = 0;
      if (row.overall !== undefined && row.overall > 0) {
        wo = measure("99 OVR", { size: 15, weight: 700 }) + 22;
        s.push(ovrPill(qx, pcy, row.overall, rendered, { h: 28, size: 15, w: wo }).svg);
        qx += wo + pg;
      }
      const we = inner - wr - (wo > 0 ? wo + 2 * pg : pg);
      s.push(eloPill(qx, pcy, row.elo ?? 1500, rendered, { h: 28, size: 15, w: we }).svg);
    });
  }

  // footer
  s.push(text(`Snapshot pulled ${formatEasternTime(input.pulledAt)}  \u00b7  API v${input.dataVersion}  \u00b7  EA League ${input.leagueId}  \u00b7  Season ${input.season}`, LX, footerY, {
    size: 15, weight: 400, color: COLORS.muted2, maxWidth: FW,
  }, rendered));

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${STATUS_CARD_WIDTH}" height="${height}" viewBox="0 0 ${STATUS_CARD_WIDTH} ${height}">` +
    defs + s.join("") + "</svg>";
  return { svg, width: STATUS_CARD_WIDTH, height, layers, renderedTexts: rendered };
}

export async function renderDynastyStatusPoster(input: DynastyStatusPosterInput): Promise<Buffer> {
  const logoMap = new Map<string, Buffer>();
  await Promise.all(
    [...new Set(input.members.map((m) => m.teamName))].map(async (teamName) => {
      const buffer = await loadTeamLogo(teamName);
      if (buffer) logoMap.set(teamName, buffer);
    }),
  );
  const built = buildDynastyStatusPosterSvg(input, { hasLogo: (teamName) => logoMap.has(teamName) });
  const base = await sharp(Buffer.from(built.svg)).png().toBuffer();
  const overlays = await Promise.all(
    built.layers.map(async (layer) => ({
      input: await sharp(logoMap.get(layer.teamName)!)
        .resize(layer.size, layer.size, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
        .png()
        .toBuffer(),
      left: Math.round(layer.x),
      top: Math.round(layer.y),
    })),
  );
  return overlays.length
    ? sharp(base).composite(overlays).png({ compressionLevel: 9 }).toBuffer()
    : base;
}
