import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as fontkit from "fontkit";
import type { Font } from "fontkit";
import sharp from "sharp";
import type { CommentaryPersonality } from "@/lib/commentary/personalities";
import { normalizeDisallowedDashes } from "@/lib/commentary/validateCopy";

export const COMMENTARY_CARD_WIDTH = 984;
export const COMMENTARY_CARD_HEIGHT = 566;

export interface CommentaryCardInput {
  personality: CommentaryPersonality;
  headerPill: string;
  timestampLabel: string;
  copyText: string;
  comparisonLeft: string;
  comparisonRight: string;
  weekLabel: string;
}

/*
 * Text is drawn as vector glyph outlines from the bundled Roboto files, the same
 * approach the Record Book card uses. The production container has no system
 * fonts, so SVG <text> with font-family "system-ui" rendered as empty boxes.
 */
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
    throw new Error("Unsupported card font collection: " + fileName);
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

interface TextStyle {
  size?: number;
  weight?: number;
  color?: string;
  anchor?: "start" | "middle" | "end";
  spacing?: number;
  maxWidth?: number;
}

/** Drop emoji and any other character the bundled font cannot draw, so no boxes appear. */
function sanitizeForFont(value: string, font: Font): string {
  return Array.from(normalizeDisallowedDashes(value))
    .map((ch) => {
      const cp = ch.codePointAt(0);
      if (cp === undefined || font.hasGlyphForCodePoint(cp)) return ch;
      if (ch === "\u2013") return "-";
      return "";
    })
    .join("")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function measureText(value: string, options: TextStyle = {}): number {
  const font = pickFont(options.weight);
  const size = options.size ?? 18;
  const scale = size / font.unitsPerEm;
  const text = sanitizeForFont(String(value), font);
  const run = font.layout(text);
  let width = run.positions.reduce((sum, pos) => sum + pos.xAdvance, 0) * scale;
  if (options.spacing) {
    width += options.spacing * Math.max(0, Array.from(text).length - 1);
  }
  return width;
}

function fitTextWithEllipsis(value: string, options: TextStyle): string {
  const font = pickFont(options.weight);
  const compact = sanitizeForFont(value, font);
  if (options.maxWidth === undefined || measureText(compact, options) <= options.maxWidth) {
    return compact;
  }
  const chars = Array.from(compact);
  while (chars.length > 0) {
    chars.pop();
    const candidate = chars.join("").trimEnd() + "...";
    if (measureText(candidate, options) <= options.maxWidth) {
      return candidate;
    }
  }
  return "...";
}

function renderGlyphText(value: string, x: number, y: number, options: TextStyle = {}): string {
  const text = fitTextWithEllipsis(value, options);
  const font = pickFont(options.weight);
  const size = options.size ?? 18;
  const scale = size / font.unitsPerEm;
  const spacing = options.spacing ?? 0;
  const total = measureText(text, { ...options, maxWidth: undefined });
  let cursorX = x;
  if (options.anchor === "middle") cursorX -= total / 2;
  else if (options.anchor === "end") cursorX -= total;

  const parts: string[] = [];
  for (const ch of Array.from(text)) {
    const run = font.layout(ch);
    const cx = cursorX;
    run.glyphs.forEach((glyph, index) => {
      const pos = run.positions[index];
      const gx = cx + pos.xOffset * scale;
      const gy = y - pos.yOffset * scale;
      const d = glyph.path.toSVG();
      if (d) {
        parts.push(
          '<path d="' +
            d +
            '" transform="translate(' +
            gx.toFixed(2) +
            " " +
            gy.toFixed(2) +
            ") scale(" +
            scale.toFixed(5) +
            " " +
            (-scale).toFixed(5) +
            ')" fill="' +
            (options.color ?? "#F8FAFC") +
            '"/>',
        );
      }
    });
    const advance = run.positions.reduce((sum, pos) => sum + pos.xAdvance, 0) * scale;
    cursorX += advance + spacing;
  }
  return parts.join("");
}

function wrapLines(text: string, maxCharsPerLine: number, maxLines: number): string[] {
  const font = pickFont(500);
  const words = sanitizeForFont(text, font).split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const next = current ? current + " " + word : word;
    if (next.length <= maxCharsPerLine) {
      current = next;
    } else {
      if (current) lines.push(current);
      current = word;
      if (lines.length >= maxLines - 1) break;
    }
  }
  if (current && lines.length < maxLines) lines.push(current);
  return lines;
}

export function buildCommentaryCardSvg(input: CommentaryCardInput): string {
  const isIce = input.personality.id === "ice";
  const isBlitz = input.personality.avatarStyle === "blitz_room_monogram";
  const accentColor = isIce ? "#7DD3FC" : "#F59E0B";
  const bodyLines = wrapLines(input.copyText, 48, 5);

  const textElements = bodyLines
    .map((line, idx) =>
      renderGlyphText(line, 56, 232 + idx * 36, {
        size: 25,
        weight: 500,
        color: "#F8FAFC",
        maxWidth: COMMENTARY_CARD_WIDTH - 112,
      }),
    )
    .join("");

  const blitzBadge = isBlitz
    ? '<circle cx="116" cy="136" r="14" fill="#F59E0B"/>' +
      renderGlyphText("B", 116, 141, {
        size: 13,
        weight: 800,
        color: "#0B0F17",
        anchor: "middle",
      })
    : "";

  const svg = [
    '<svg xmlns="http://www.w3.org/2000/svg" width="' + COMMENTARY_CARD_WIDTH + '" height="' + COMMENTARY_CARD_HEIGHT + '">',
    "  <defs>",
    '    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">',
    '      <stop offset="0%" stop-color="#0B0F17"/>',
    '      <stop offset="100%" stop-color="#151B24"/>',
    "    </linearGradient>",
    "  </defs>",
    '  <rect width="100%" height="100%" rx="24" fill="url(#bg)"/>',
    '  <rect x="2" y="2" width="' + (COMMENTARY_CARD_WIDTH - 4) + '" height="' + (COMMENTARY_CARD_HEIGHT - 4) + '" rx="22" fill="none" stroke="' + accentColor + '" stroke-opacity="0.45" stroke-width="2"/>',
    '  <rect x="56" y="34" width="380" height="32" rx="16" fill="#1E293B" stroke="' + accentColor + '" stroke-opacity="0.6" stroke-width="1.5"/>',
    renderGlyphText(input.headerPill, 74, 55, { size: 13, weight: 700, color: accentColor, spacing: 1.2, maxWidth: 350 }),
    renderGlyphText(input.timestampLabel, 928, 55, { size: 14, color: "#94A3B8", anchor: "end", maxWidth: 460 }),
    '  <circle cx="92" cy="118" r="34" fill="#0F172A" stroke="' + accentColor + '" stroke-width="3"/>',
    renderGlyphText(input.personality.monogram, 92, 127, { size: 22, weight: 800, color: "#F8FAFC", anchor: "middle" }),
    blitzBadge,
    renderGlyphText(input.personality.displayName, 144, 110, { size: 24, weight: 700, color: "#F8FAFC", maxWidth: 780 }),
    renderGlyphText(input.personality.handle + "  ·  " + input.personality.showOrNetwork, 144, 138, { size: 17, color: "#94A3B8", maxWidth: 780 }),
    textElements,
    '  <rect x="56" y="424" width="872" height="96" rx="14" fill="#0F172A" stroke="#334155" stroke-width="1.5"/>',
    renderGlyphText(input.weekLabel.toUpperCase(), 80, 456, { size: 13, weight: 700, color: "#94A3B8", spacing: 1, maxWidth: 820 }),
    renderGlyphText(input.comparisonLeft, 80, 492, { size: 22, weight: 700, color: "#F8FAFC", maxWidth: 520 }),
    renderGlyphText(input.comparisonRight, 904, 492, { size: 22, weight: 700, color: accentColor, anchor: "end", maxWidth: 300 }),
    "</svg>",
  ].join("\n");

  return svg;
}

export async function renderCommentaryCardPng(input: CommentaryCardInput): Promise<Buffer> {
  return sharp(Buffer.from(buildCommentaryCardSvg(input))).png().toBuffer();
}

export function buildCommentaryCardFallbackText(input: CommentaryCardInput): string {
  return normalizeDisallowedDashes(
    [
      "**" + input.personality.displayName + "** (" + input.personality.handle + ") · " + input.personality.showOrNetwork,
      input.copyText,
      input.weekLabel + ": " + input.comparisonLeft + " | " + input.comparisonRight,
    ].join("\n"),
  );
}
