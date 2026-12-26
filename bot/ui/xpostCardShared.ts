import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as fontkit from "fontkit";
import type { Font } from "fontkit";

/*
 * Shared drawing pieces for the dark and gold Chaos Dynasty X-post cards.
 * Text is drawn as vector glyph outlines from the bundled Roboto files because
 * the production container has no system fonts.
 */
export const XPOST_GOLD = "#F59E0B";
export const XPOST_GOLD_SOFT = "#f6d37b";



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

export interface TextStyle {
  size?: number;
  weight?: number;
  color?: string;
  anchor?: "start" | "middle" | "end";
  spacing?: number;
  maxWidth?: number;
}

export function sanitizeForFont(value: string, font: Font): string {
  return Array.from(value.replace(/\u2014|--/g, ", "))
    .map((ch) => {
      const cp = ch.codePointAt(0);
      if (cp === undefined || font.hasGlyphForCodePoint(cp)) return ch;
      if (ch === "\u2013") return "-";
      return "";
    })
    .join("");
}

export function measureText(value: string, options: TextStyle = {}): number {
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

export function fitTextWithEllipsis(value: string, options: TextStyle): string {
  const font = pickFont(options.weight);
  const compact = sanitizeForFont(value, font).replace(/\s+/g, " ").trim();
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

export function renderGlyphText(value: string, x: number, y: number, options: TextStyle = {}): string {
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
    let cx = cursorX;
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
            (options.color ?? "#f4f6f8") +
            '"/>',
        );
      }
      cx += pos.xAdvance * scale;
    });
    cursorX = cx + spacing;
  }
  return parts.join("");
}

export function wrapText(text: string, maxW: number, style: TextStyle, maxLines = 4): string[] {
  const words = text.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const candidate = cur ? cur + " " + w : w;
    if (measureText(candidate, style) <= maxW) {
      cur = candidate;
    } else {
      if (cur) lines.push(cur);
      cur = w;
      if (lines.length === maxLines - 1) {
        break;
      }
    }
  }
  if (cur) {
    const consumedWords = lines.join(" ").split(" ").filter(Boolean).length;
    const remaining = words.slice(consumedWords).join(" ");
    lines.push(fitTextWithEllipsis(remaining || cur, { ...style, maxWidth: maxW }));
  }
  return lines.slice(0, maxLines);
}

export function pill(
  text: string,
  x: number,
  y: number,
  o: {
    size: number;
    spacing?: number;
    pad: number;
    lead?: number;
    h: number;
    rx?: number;
    fill: string;
    stroke?: string;
    color: string;
    right?: boolean;
  },
): { w: number; x: number; svg: string } {
  const w = (o.lead ?? 0) + measureText(text, { size: o.size, weight: 700, spacing: o.spacing }) + o.pad * 2;
  const bx = o.right ? x - w : x;
  const rx = o.rx ?? o.h / 2;
  const strokeAttr = o.stroke ? ' stroke="' + o.stroke + '" stroke-width="1.4"' : "";
  const svg =
    '<rect x="' + bx.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + w.toFixed(1) + '" height="' + o.h + '" rx="' + rx + '" fill="' + o.fill + '"' + strokeAttr + "/>" +
    renderGlyphText(text, bx + o.pad + (o.lead ?? 0), y + o.h / 2 + o.size * 0.36, {
      size: o.size,
      weight: 700,
      color: o.color,
      spacing: o.spacing,
    });
  return { w, x: bx, svg };
}

export function trophySvg(cx: number, cy: number, sc: number, color: string): string {
  return (
    '<g transform="translate(' + cx + " " + cy + ") scale(" + sc + ') translate(-12 -12)" fill="' + color + '">' +
    '<path d="M6 3h12v5a6 6 0 0 1-12 0V3z"/>' +
    '<path d="M6 5H3.5A1.5 1.5 0 0 0 2 6.5C2 9 4 10.5 6.3 10.7" fill="none" stroke="' + color + '" stroke-width="1.6"/>' +
    '<path d="M18 5h2.5A1.5 1.5 0 0 1 22 6.5c0 2.5-2 4-4.3 4.2" fill="none" stroke="' + color + '" stroke-width="1.6"/>' +
    '<rect x="10.8" y="13" width="2.4" height="4.5"/>' +
    '<rect x="7" y="17.5" width="10" height="3" rx="1"/></g>'
  );
}

export function engagementIcon(k: string, x: number, y: number): string {
  const ICON = "#8b98a5";
  const g = (d: string) =>
    '<path d="' + d + '" transform="translate(' + x.toFixed(1) + " " + y.toFixed(1) + ')" fill="none" stroke="' + ICON + '" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>';
  if (k === "reply") return g("M3 4.5A2.5 2.5 0 0 1 5.5 2h11A2.5 2.5 0 0 1 19 4.5v7a2.5 2.5 0 0 1-2.5 2.5H9l-4.5 4v-4h-1A2.5 2.5 0 0 1 1 11.5z");
  if (k === "repost") return g("M5 7V5.5A1.5 1.5 0 0 1 6.5 4H16m-3-3 3 3-3 3M17 15v1.5a1.5 1.5 0 0 1-1.5 1.5H6m3 3-3-3 3-3");
  if (k === "like") return g("M11 18.5S2.5 13.5 2.5 7.8A4.3 4.3 0 0 1 11 6a4.3 4.3 0 0 1 8.5 1.8c0 5.7-8.5 10.7-8.5 10.7z");
  if (k === "views") return g("M3 19V12m5.3 7V7m5.4 12v-9m5.3 9V3");
  return g("M5 3h12v17l-6-4-6 4z");
}

export function teamInitialsBadge(teamName: string, cx: number, cy: number, r: number): string {
  const words = teamName.trim().split(/\s+/).filter(Boolean);
  const initials = words.length >= 2
    ? (words[0][0] + words[1][0]).toUpperCase()
    : teamName.slice(0, 2).toUpperCase() || "CD";
  return (
    '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="#1f2937" stroke="#3b4656" stroke-width="2"/>' +
    renderGlyphText(initials, cx, cy + r * 0.34, { size: Math.round(r * 0.72), weight: 900, color: XPOST_GOLD_SOFT, anchor: "middle" })
  );
}
