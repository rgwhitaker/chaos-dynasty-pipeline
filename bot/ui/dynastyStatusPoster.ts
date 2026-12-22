import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import * as fontkit from "fontkit";
import type { Font } from "fontkit";
import sharp from "sharp";

const POSTER_WIDTH = 1000;
const HEADER_HEIGHT = 130;
const CARD_WIDTH = 472;
const CARD_HEIGHT = 155;
const CARD_GAP = 12;
const COLUMN_GAP = 16;
const PAGE_PADDING = 20;
const LOGO_SIZE = 60;
const TEAM_LOGO_FILES: Record<string, string> = {
  florida: "florida-100.webp",
  georgia: "georgia-100.webp",
  iowa: "iowa-100.webp",
  oregon: "oregon-100.webp",
  rutgers: "rutgers-100.webp",
  stanford: "stanford-100.webp",
  usc: "usc-100.webp",
};

export interface DynastyStatusPosterMember {
  teamName: string;
  userName: string;
  role: string;
  online: boolean;
  ready: boolean;
  gameResult: string;
  opponent: string;
  recruitingHours: number;
  autoPilot: string;
  discordName?: string;
  linked: boolean;
}

export interface DynastyStatusPosterInput {
  leagueId: number;
  periodDisplayName: string;
  season: number;
  dataVersion: number;
  pulledAt: string;
  firstSeenAt: string;
  lastSeenAt: string;
  members: DynastyStatusPosterMember[];
}

const logoBufferCache = new Map<string, Promise<Buffer>>();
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

function normalizedName(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function logoFileForTeam(teamName: string): string | undefined {
  const name = normalizedName(teamName);
  const matches = Object.keys(TEAM_LOGO_FILES).filter(
    (team) => name === team || name.startsWith(team),
  );
  return matches.length === 1 ? TEAM_LOGO_FILES[matches[0]] : undefined;
}

async function getTeamLogoBuffer(teamName: string): Promise<Buffer | undefined> {
  const fileName = logoFileForTeam(teamName);
  if (!fileName) {
    return undefined;
  }

  let logoBuffer = logoBufferCache.get(fileName);
  if (!logoBuffer) {
    logoBuffer = readFile(
      join(process.cwd(), "public", "team-logos", fileName),
    );
    logoBufferCache.set(fileName, logoBuffer);
  }

  return logoBuffer;
}

function cleanText(value: string, limit: number): string {
  const compact = value.replace(/\s+/g, " ").trim();
  return compact.length > limit ? `${compact.slice(0, limit - 1)}…` : compact || "—";
}

function cleanPosterNickname(value: string, limit: number): string {
  const withoutEmoji = value
    .replace(/\p{Extended_Pictographic}/gu, "")
    .replace(/[\uFE0E\uFE0F\u200D]/g, "");
  return cleanText(withoutEmoji, limit);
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
  let text = cleanText(value, options.limit ?? 52);
  const font = (options.weight ?? 400) >= 600 ? BOLD_FONT : REGULAR_FONT;
  const scale = (options.size ?? 18) / font.unitsPerEm;
  let run = font.layout(text);
  const width = () => run.positions.reduce((sum, position) => sum + position.xAdvance, 0) * scale;
  if (options.maxWidth !== undefined && width() > options.maxWidth) {
    const characters = Array.from(text);
    do {
      characters.pop();
      text = `${characters.join("")}…`;
      run = font.layout(text);
    } while (characters.length > 0 && width() > options.maxWidth);
  }
  const advance = width();
  let cursorX = x;
  if (options.anchor === "middle") {
    cursorX -= advance / 2;
  } else if (options.anchor === "end") {
    cursorX -= advance;
  }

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

function formatUtc(value: string): string {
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
    timeZone: "UTC",
    timeZoneName: "short",
  }).format(date);
}

function getResultColor(result: string): string {
  if (/^w\b/i.test(result.trim())) {
    return "#53c878";
  }
  if (/^l\b/i.test(result.trim())) {
    return "#f05252";
  }
  return "#e7ebf0";
}

function renderCard(
  member: DynastyStatusPosterMember,
  index: number,
  hasLogo: boolean,
): string {
  const x = 20 + (index % 2) * (CARD_WIDTH + COLUMN_GAP);
  const y = HEADER_HEIGHT + 8 + Math.floor(index / 2) * (CARD_HEIGHT + CARD_GAP);
  const logo = hasLogo
    ? ""
    : `<rect x="${x + 16}" y="${y + 17}" width="${LOGO_SIZE}" height="${LOGO_SIZE}" rx="14" fill="#26313d"/>${svgText(member.teamName.slice(0, 3).toUpperCase(), x + 46, y + 54, { size: 18, weight: 700, anchor: "middle" })}`;
  const isBye = member.opponent.trim().toLowerCase() === "bye";
  const gameResult = isBye ? "Bye" : cleanText(member.gameResult, 20);
  const opponent = isBye
    ? ""
    : member.opponent.trim()
      ? `vs ${cleanText(member.opponent, 30)}`
      : "Opponent unavailable";
  const discordLabel = member.linked
    ? `@${cleanPosterNickname(member.discordName ?? "Linked", 18)}`
    : "Not linked";
  const roleColor = member.role.toLowerCase() === "owner" ? "#713338" : "#303944";

  return [
    `<rect x="${x}" y="${y}" width="${CARD_WIDTH}" height="${CARD_HEIGHT}" rx="18" fill="#171e26" stroke="#303a46" stroke-width="2"/>`,
    logo,
    svgText(`${member.teamName} · ${member.userName}`, x + 94, y + 29, {
      size: 23,
      weight: 700,
      limit: 35,
      maxWidth: CARD_WIDTH - 110,
    }),
    `<rect x="${x + 94}" y="${y + 37}" width="76" height="23" rx="7" fill="${roleColor}"/>`,
    svgText(cleanText(member.role, 14), x + 132, y + 54, {
      size: 16,
      weight: 600,
      anchor: "middle",
      maxWidth: 68,
    }),
    `<circle cx="${x + 189}" cy="${y + 49}" r="6" fill="${member.online ? "#55c978" : "#9299a3"}"/>`,
    svgText(member.online ? "Online" : "Offline", x + 202, y + 55, {
      size: 18,
      color: "#c5cbd2",
    }),
    `<circle cx="${x + 310}" cy="${y + 49}" r="6" fill="${member.ready ? "#55c978" : "#eb4248"}"/>`,
    svgText(member.ready ? "Ready" : "Not ready", x + 323, y + 55, {
      size: 18,
      color: member.ready ? "#55c978" : "#f05252",
    }),
    svgText(gameResult, x + 94, y + 82, {
      size: 19,
      color: getResultColor(gameResult),
      weight: 700,
      limit: 20,
      maxWidth: 108,
    }),
    opponent
      ? svgText(opponent, x + 210, y + 82, {
          size: 18,
          color: "#aeb7c2",
          limit: 32,
          maxWidth: CARD_WIDTH - 226,
        })
      : "",
    `<path d="M${x + 16} ${y + 91}h${CARD_WIDTH - 32}" stroke="#46515e" stroke-width="2"/>`,
    svgText(`Recruiting: ${member.recruitingHours} hrs`, x + 16, y + 116, {
      size: 19,
      color: member.recruitingHours > 0 ? "#55c978" : "#e7ebf0",
      maxWidth: 218,
    }),
    svgText(`Autopilot: ${member.autoPilot}`, x + 240, y + 116, {
      size: 19,
      maxWidth: CARD_WIDTH - 256,
    }),
    svgText(`Discord: ${discordLabel}`, x + 16, y + 141, {
      size: 19,
      maxWidth: CARD_WIDTH - 32,
    }),
  ].join("");
}

export async function renderDynastyStatusPoster(
  input: DynastyStatusPosterInput,
): Promise<Buffer> {
  const rows = Math.ceil(input.members.length / 2);
  const height = Math.max(
    330,
    HEADER_HEIGHT + 16 + rows * (CARD_HEIGHT + CARD_GAP) - CARD_GAP + PAGE_PADDING,
  );
  const logos = await Promise.all(input.members.map((member) => getTeamLogoBuffer(member.teamName)));
  const pulledAt = formatUtc(input.pulledAt);
  const observedRange = `${formatUtc(input.firstSeenAt)} to ${formatUtc(input.lastSeenAt)}`;
  const header = [
    svgText("DYNASTY · MEMBER STATUS", 24, 35, { size: 32, weight: 700, limit: 32 }),
    svgText(
      `${input.periodDisplayName} · EA League ${input.leagueId} · Season ${input.season}`,
      24,
      65,
      {
      size: 21,
      color: "#b1b8c2",
      limit: 56,
      },
    ),
    svgText(`Snapshot pulled ${pulledAt} · API v${input.dataVersion}`, 24, 90, {
      size: 18,
      color: "#b1b8c2",
      limit: 90,
    }),
    svgText(`Period observed ${observedRange}`, 24, 114, {
      size: 16,
      color: "#8f99a6",
      limit: 112,
    }),
  ].join("");
  const cards = input.members.length
    ? input.members.map((member, index) => renderCard(member, index, Boolean(logos[index]))).join("")
    : svgText("No members were returned for this period.", POSTER_WIDTH / 2, HEADER_HEIGHT + 80, {
        size: 22,
        color: "#b1b8c2",
        anchor: "middle",
      });
  const svg = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${POSTER_WIDTH}" height="${height}" viewBox="0 0 ${POSTER_WIDTH} ${height}"><defs><linearGradient id="background" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stop-color="#10151b"/><stop offset="1" stop-color="#1b222b"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#background)"/>${header}${cards}</svg>`,
  );

  const baseImage = await sharp(svg).png({ compressionLevel: 9 }).toBuffer();
  const logoLayers = await Promise.all(
    logos.map(async (logo, index) => {
      if (!logo) {
        return undefined;
      }
      const left = 20 + (index % 2) * (CARD_WIDTH + COLUMN_GAP) + 16;
      const top = HEADER_HEIGHT + 8 + Math.floor(index / 2) * (CARD_HEIGHT + CARD_GAP) + 17;
      return {
        input: await sharp(logo)
          .resize(LOGO_SIZE, LOGO_SIZE, {
            fit: "contain",
            background: { r: 0, g: 0, b: 0, alpha: 0 },
          })
          .png()
          .toBuffer(),
        left,
        top,
      };
    }),
  );
  const overlays = logoLayers.filter(
    (layer): layer is NonNullable<typeof layer> => layer !== undefined,
  );
  return overlays.length
    ? sharp(baseImage).composite(overlays).png({ compressionLevel: 9 }).toBuffer()
    : baseImage;
}
