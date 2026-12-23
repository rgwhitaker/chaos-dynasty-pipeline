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

function escapeSvg(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function wrapLines(text: string, maxCharsPerLine: number, maxLines: number): string[] {
  const words = normalizeDisallowedDashes(text).split(/\s+/).filter(Boolean);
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

export async function renderCommentaryCardPng(input: CommentaryCardInput): Promise<Buffer> {
  const isIce = input.personality.id === "ice";
  const isBlitz = input.personality.avatarStyle === "blitz_room_monogram";
  const accentColor = isIce ? "#7DD3FC" : "#F59E0B";
  const bodyLines = wrapLines(input.copyText, 48, 5);

  const textElements = bodyLines
    .map(
      (line, idx) =>
        '<text x="56" y="' +
        (232 + idx * 36) +
        '" fill="#F8FAFC" font-size="25" font-weight="500" font-family="system-ui, -apple-system, sans-serif">' +
        escapeSvg(line) +
        "</text>",
    )
    .join("");

  const blitzBadge = isBlitz
    ? '<circle cx="116" cy="136" r="14" fill="#F59E0B"/><text x="116" y="141" text-anchor="middle" fill="#0B0F17" font-size="13" font-weight="800" font-family="system-ui, sans-serif">B</text>'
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
    '  <text x="74" y="55" fill="' + accentColor + '" font-size="13" font-weight="700" letter-spacing="1.2" font-family="system-ui, sans-serif">' + escapeSvg(input.headerPill) + "</text>",
    '  <text x="928" y="55" text-anchor="end" fill="#94A3B8" font-size="14" font-family="system-ui, sans-serif">' + escapeSvg(input.timestampLabel) + "</text>",
    '  <circle cx="92" cy="118" r="34" fill="#0F172A" stroke="' + accentColor + '" stroke-width="3"/>',
    '  <text x="92" y="127" text-anchor="middle" fill="#F8FAFC" font-size="22" font-weight="800" font-family="system-ui, sans-serif">' + escapeSvg(input.personality.monogram) + "</text>",
    blitzBadge,
    '  <text x="144" y="110" fill="#F8FAFC" font-size="24" font-weight="700" font-family="system-ui, sans-serif">' + escapeSvg(input.personality.displayName) + "</text>",
    '  <text x="144" y="138" fill="#94A3B8" font-size="17" font-family="system-ui, sans-serif">' + escapeSvg(input.personality.handle + "  ·  " + input.personality.showOrNetwork) + "</text>",
    textElements,
    '  <rect x="56" y="424" width="872" height="96" rx="14" fill="#0F172A" stroke="#334155" stroke-width="1.5"/>',
    '  <text x="80" y="456" fill="#94A3B8" font-size="13" font-weight="700" letter-spacing="1" font-family="system-ui, sans-serif">' + escapeSvg(input.weekLabel.toUpperCase()) + "</text>",
    '  <text x="80" y="492" fill="#F8FAFC" font-size="22" font-weight="700" font-family="system-ui, sans-serif">' + escapeSvg(input.comparisonLeft) + "</text>",
    '  <text x="904" y="492" text-anchor="end" fill="' + accentColor + '" font-size="22" font-weight="700" font-family="system-ui, sans-serif">' + escapeSvg(input.comparisonRight) + "</text>",
    "</svg>",
  ].join("\n");

  return sharp(Buffer.from(svg)).png().toBuffer();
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
