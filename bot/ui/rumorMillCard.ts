import sharp from "sharp";
import type { CommentaryPersonality } from "@/lib/commentary/personalities";
import { normalizeDisallowedDashes } from "@/lib/commentary/validateCopy";
import { loadTeamLogo } from "./teamLogos";
import {
  XPOST_GOLD as GOLD,
  XPOST_GOLD_SOFT as GOLD_SOFT,
  engagementIcon,
  measureText,
  pill,
  renderGlyphText,
  teamInitialsBadge,
  wrapText,
  type TextStyle,
} from "./xpostCardShared";

export const RUMOR_CARD_WIDTH = 984;
export const RUMOR_CARD_HEIGHT = 566;

export interface RumorMillCardInput {
  personality: CommentaryPersonality;
  headerPill: string;
  timestampLabel: string;
  copyText: string;
  /** Optional phrase at the start of the copy to highlight in gold. Auto-detected when omitted. */
  leadPhrase?: string;
  recruitLine: string;
  subjectTeamName: string;
  subjectCoachName: string;
  weekLabel: string;
  /** Plain words heat label, for example "Growing Frustration" or "Full Crash Out". Never a letter grade. */
  heatLabel: string;
  /** Stable seed for the engagement numbers, usually the rumor id. */
  seed: string;
  typeTag?: string;
  logoDir?: string;
}

function seededRumorMetrics(seed: string) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const next = () => {
    h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0;
    return (h % 1000) / 1000;
  };
  const replies = Math.round(180 + next() * 420);
  const reposts = Math.round(420 + next() * 900);
  const likes = Math.round(2400 + next() * 3800);
  const views = Math.round(48000 + next() * 90000);
  const bookmarks = Math.round(120 + next() * 380);
  const fmt = (n: number) => (n >= 1000 ? (n / 1000).toFixed(n >= 100000 ? 0 : 1) + "K" : String(n));
  return [
    { k: "reply", n: fmt(replies) },
    { k: "repost", n: fmt(reposts) },
    { k: "like", n: fmt(likes) },
    { k: "views", n: fmt(views) },
    { k: "bookmark", n: fmt(bookmarks) },
  ];
}

/** Pick the opening phrase to highlight: text up to the first colon, or the first sentence if short. */
export function detectRumorLeadPhrase(copyText: string): string {
  const text = copyText.trim();
  const colon = text.indexOf(":");
  if (colon > 0 && colon <= 32) return text.slice(0, colon + 1);
  const sentence = text.match(/^(.{2,64}?[.!?])(\s|$)/);
  if (sentence && sentence[1].length < text.length) return sentence[1];
  const comma = text.indexOf(",");
  if (comma > 0 && comma <= 24) return text.slice(0, comma + 1);
  return "";
}

function rumorIconSvg(cx: number, cy: number, color: string): string {
  // Small speech bubble with an exclamation mark, drawn as vectors.
  return (
    '<g transform="translate(' + (cx - 9) + " " + (cy - 9) + ')" fill="none" stroke="' + color + '" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M3 3.5A2 2 0 0 1 5 1.5h8A2 2 0 0 1 15 3.5v6a2 2 0 0 1-2 2H8l-3.5 3v-3H5a2 2 0 0 1-2-2z"/>' +
    '<path d="M9 4v3.2M9 9.2v.1" stroke-width="2"/></g>'
  );
}

export async function renderRumorMillCardPng(input: RumorMillCardInput): Promise<Buffer> {
  const W = RUMOR_CARD_WIDTH;
  const H = RUMOR_CARD_HEIGHT;
  const s: string[] = [];

  /* Outer card and gold accent rail */
  s.push('<rect x="0" y="0" width="' + W + '" height="' + H + '" rx="10" fill="#151b24" stroke="#242d39" stroke-width="1.5"/>');
  s.push('<path d="M0 10a10 10 0 0 1 10 -10h-4a6 6 0 0 0 -6 6v' + (H - 12) + 'a6 6 0 0 0 6 6h4a10 10 0 0 1 -10 -10z" fill="' + GOLD + '"/>');
  s.push('<rect x="0" y="6" width="6" height="' + (H - 12) + '" fill="' + GOLD + '"/>');

  /* Header bar */
  const HH = 60;
  s.push('<path d="M6 0h' + (W - 16) + 'a10 10 0 0 1 10 10v' + (HH - 10) + 'h-' + (W - 6) + 'z" fill="#0F172A"/>');
  s.push('<rect x="6" y="' + (HH - 1) + '" width="' + (W - 6) + '" height="1.5" fill="#2a3342"/>');

  const hp = pill(input.headerPill, 30, 15, {
    size: 16,
    spacing: 2,
    pad: 16,
    lead: 28,
    h: 30,
    fill: "#2a2114",
    stroke: "#8a6d2f",
    color: GOLD_SOFT,
  });
  s.push(hp.svg);
  s.push(rumorIconSvg(hp.x + 26, 30, GOLD_SOFT));

  /* Persona row */
  const AX = 34;
  const AY = HH + 22;
  const AS = 68;
  const acx = AX + AS / 2;
  const acy = AY + AS / 2;
  s.push('<circle cx="' + acx + '" cy="' + acy + '" r="' + (AS / 2 + 3) + '" fill="#0F172A" stroke="' + GOLD + '" stroke-width="3"/>');
  s.push('<circle cx="' + acx + '" cy="' + acy + '" r="' + (AS / 2 - 4) + '" fill="#1f2937"/>');
  s.push('<g transform="skewX(-8)">' + renderGlyphText(input.personality.monogram, acx + acy * 0.1405 - 1, acy + 9, {
    size: 27,
    weight: 900,
    color: GOLD_SOFT,
    anchor: "middle",
    spacing: 0.5,
  }) + "</g>");

  /* Gold mic badge */
  const bx = AX + AS - 2;
  const by = AY + AS - 2;
  s.push('<circle cx="' + bx + '" cy="' + by + '" r="13" fill="' + GOLD + '" stroke="#151b24" stroke-width="2.5"/>');
  s.push('<rect x="' + (bx - 3) + '" y="' + (by - 8) + '" width="6" height="9.5" rx="3" fill="#1a1206"/>');
  s.push('<path d="M' + (bx - 5.5) + " " + (by - 1) + 'a5.5 5.5 0 0 0 11 0" stroke="#1a1206" stroke-width="1.8" fill="none" stroke-linecap="round"/>');
  s.push('<path d="M' + bx + " " + (by + 4.5) + 'v3m-3 0h6" stroke="#1a1206" stroke-width="1.8" stroke-linecap="round"/>');

  const PX = AX + AS + 22;
  const nameY = AY + 30;
  s.push(renderGlyphText(input.personality.displayName, PX, nameY, { size: 26, weight: 700, color: "#ffffff" }));
  const cxk = PX + measureText(input.personality.displayName, { size: 26, weight: 700 }) + 20;
  s.push('<circle cx="' + cxk.toFixed(1) + '" cy="' + (nameY - 8) + '" r="11" fill="' + GOLD + '"/>');
  s.push('<path d="M' + (cxk - 5).toFixed(1) + " " + (nameY - 8) + 'l3.5 3.5 6.5 -7" stroke="#1a1206" stroke-width="2.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/>');

  const timeLabel = input.timestampLabel?.trim() || "Just now";
  const subline = input.personality.handle + "  \u00B7  " + timeLabel + "  \u00B7  " + input.personality.showOrNetwork;
  s.push(renderGlyphText(subline, PX, AY + 58, { size: 18, weight: 400, color: "#9aa6b4", maxWidth: 620 }));

  const rt = pill((input.typeTag ?? "RUMOR").toUpperCase(), W - 26, AY + 18, {
    size: 14,
    spacing: 1.5,
    pad: 14,
    h: 30,
    fill: "#1e2733",
    stroke: "#3b4656",
    color: "#cbd5e1",
    right: true,
  });
  s.push(rt.svg);

  /* Rumor copy body with highlighted lead phrase */
  const BO: TextStyle = { size: 26, weight: 400 };
  const BX = 34;
  const BW = W - 68;
  const copy = normalizeDisallowedDashes(input.copyText).replace(/\s+/g, " ").trim();
  const wrappedLines = wrapText(copy, BW, BO, 4);
  const LH = 38;
  let ly = AY + AS + 50;
  const lead = (input.leadPhrase ?? detectRumorLeadPhrase(copy)).trim();

  wrappedLines.forEach((line, i) => {
    if (i === 0 && lead && line.toUpperCase().startsWith(lead.toUpperCase())) {
      const actualLead = line.slice(0, lead.length);
      s.push(renderGlyphText(actualLead, BX, ly, { size: 26, weight: 900, color: GOLD_SOFT, spacing: 0.5 }));
      const off = measureText(actualLead, { size: 26, weight: 900, spacing: 0.5 }) + measureText(" ", BO);
      const rest = line.slice(lead.length).trimStart();
      if (rest) {
        s.push(renderGlyphText(rest, BX + off, ly, { ...BO, color: "#f4f6f8" }));
      }
    } else {
      s.push(renderGlyphText(line, BX, ly, { ...BO, color: "#f4f6f8" }));
    }
    ly += LH;
  });

  /* Recruit panel */
  const SH = 100;
  const SY = H - 22 - 48 - 18 - SH;
  const SX = 26;
  const SW = W - 52;
  s.push('<rect x="' + SX + '" y="' + SY + '" width="' + SW + '" height="' + SH + '" rx="14" fill="#0F172A" stroke="#2f3a4a" stroke-width="1.5"/>');

  const logoOverlays: Array<{ input: Buffer; left: number; top: number }> = [];
  const logoBuf = await loadTeamLogo(input.subjectTeamName, input.logoDir ? { logoDir: input.logoDir } : undefined);
  if (logoBuf) {
    const resized = await sharp(logoBuf)
      .resize(64, 64, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 }, kernel: "lanczos3" })
      .png()
      .toBuffer();
    logoOverlays.push({ input: resized, left: Math.round(SX + 18), top: Math.round(SY + (SH - 64) / 2) });
  } else {
    s.push(teamInitialsBadge(input.subjectTeamName, SX + 50, SY + SH / 2, 30));
  }

  const LX = SX + 98;
  s.push(renderGlyphText(input.weekLabel.toUpperCase() + "  \u00B7  RECRUITING BUZZ", LX, SY + 30, {
    size: 14,
    weight: 700,
    color: GOLD,
    spacing: 1.8,
  }));
  s.push(renderGlyphText(input.recruitLine.toUpperCase(), LX, SY + 60, {
    size: 27,
    weight: 900,
    color: GOLD_SOFT,
    spacing: 0.6,
    maxWidth: 470,
  }));
  s.push(renderGlyphText(input.subjectTeamName + "  \u00B7  " + input.subjectCoachName, LX, SY + 86, {
    size: 18,
    weight: 400,
    color: "#dbe1e8",
    maxWidth: 470,
  }));

  const rpRight = SX + SW - 22;
  s.push(renderGlyphText("RUMOR HEAT", rpRight, SY + 40, {
    size: 14,
    weight: 700,
    color: "#9aa6b4",
    spacing: 1.8,
    anchor: "end",
  }));
  s.push(renderGlyphText(input.heatLabel.toUpperCase(), rpRight, SY + 72, {
    size: 24,
    weight: 900,
    color: GOLD_SOFT,
    spacing: 0.6,
    anchor: "end",
    maxWidth: 330,
  }));

  /* X engagement bar */
  const EY2 = SY + SH + 18;
  s.push('<line x1="' + SX + '" y1="' + (EY2 - 9) + '" x2="' + (SX + SW) + '" y2="' + (EY2 - 9) + '" stroke="#242d39" stroke-width="1.2"/>');
  const xLogoX = SX + SW - 24;
  s.push('<path d="M' + xLogoX + " " + (EY2 + 13) + 'l18 22m0-22l-18 22" stroke="#e7e9ea" stroke-width="2.4" stroke-linecap="round"/>');
  const metrics = seededRumorMetrics(input.seed);
  const slot = (xLogoX - 20 - SX) / metrics.length;
  metrics.forEach((it, i) => {
    const x = SX + 6 + i * slot;
    s.push(engagementIcon(it.k, x, EY2 + 13));
    s.push(renderGlyphText(it.n, x + 32, EY2 + 31, { size: 17, weight: 500, color: "#8b98a5" }));
  });

  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="' +
    W +
    '" height="' +
    H +
    '" viewBox="0 0 ' +
    W +
    " " +
    H +
    '">' +
    s.join("") +
    "</svg>";

  const base = await sharp(Buffer.from(svg)).png().toBuffer();
  if (logoOverlays.length === 0) {
    return sharp(base).png({ compressionLevel: 9 }).toBuffer();
  }
  return sharp(base).composite(logoOverlays).png({ compressionLevel: 9 }).toBuffer();
}

export function buildRumorMillCardFallbackText(input: RumorMillCardInput): string {
  return normalizeDisallowedDashes(
    [
      "**" + input.personality.displayName + "** (" + input.personality.handle + " \u00B7 " + input.personality.showOrNetwork + ")",
      input.copyText,
      input.recruitLine + " (" + input.subjectTeamName + " \u00B7 " + input.subjectCoachName + ")",
      input.weekLabel + ": " + input.heatLabel,
    ].join("\n"),
  );
}
