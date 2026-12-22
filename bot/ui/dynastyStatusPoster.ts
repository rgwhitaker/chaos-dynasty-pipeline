import { readFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";

const POSTER_WIDTH = 1200;
const HEADER_HEIGHT = 178;
const CARD_HEIGHT = 166;
const CARD_GAP = 14;
const PAGE_PADDING = 28;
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

function escapeXml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    switch (character) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      default:
        return "&apos;";
    }
  });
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
    anchor?: "start" | "middle" | "end";
  } = {},
): string {
  const text = escapeXml(cleanText(value, options.limit ?? 52));
  return `<text x="${x}" y="${y}" fill="${options.color ?? "#f4f6f8"}" font-size="${options.size ?? 18}" font-weight="${options.weight ?? 400}" text-anchor="${options.anchor ?? "start"}">${text}</text>`;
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
  const y = HEADER_HEIGHT + 8 + index * (CARD_HEIGHT + CARD_GAP);
  const logo = hasLogo
    ? ""
    : `<rect x="44" y="${y + 40}" width="84" height="84" rx="14" fill="#26313d"/>${svgText(member.teamName.slice(0, 3).toUpperCase(), 86, y + 91, { size: 23, weight: 700, anchor: "middle" })}`;
  const isBye = member.opponent.trim().toLowerCase() === "bye";
  const gameResult = isBye ? "Bye" : cleanText(member.gameResult, 20);
  const opponent = isBye
    ? ""
    : member.opponent.trim()
      ? `vs ${cleanText(member.opponent, 30)}`
      : "Opponent unavailable";
  const discordLabel = member.linked
    ? `@${cleanPosterNickname(member.discordName ?? "Linked", 20)}`
    : "Not linked";
  const roleColor = member.role.toLowerCase() === "owner" ? "#713338" : "#303944";

  return [
    `<rect x="24" y="${y}" width="1152" height="${CARD_HEIGHT}" rx="18" fill="#171e26" stroke="#303a46" stroke-width="2"/>`,
    logo,
    svgText(`${member.teamName} · ${member.userName}`, 154, y + 48, {
      size: 25,
      weight: 700,
      limit: 42,
    }),
    svgText(gameResult, 750, y + 47, {
      size: 22,
      color: getResultColor(gameResult),
      weight: 700,
      limit: 28,
    }),
    opponent
      ? svgText(opponent, 750, y + 73, { size: 16, color: "#aeb7c2", limit: 34 })
      : "",
    `<rect x="154" y="${y + 79}" width="105" height="31" rx="8" fill="${roleColor}"/>`,
    svgText(cleanText(member.role, 14), 206, y + 101, {
      size: 15,
      weight: 600,
      anchor: "middle",
    }),
    `<circle cx="293" cy="${y + 94}" r="7" fill="${member.online ? "#55c978" : "#9299a3"}"/>`,
    svgText(member.online ? "Online" : "Offline", 308, y + 100, {
      size: 17,
      color: "#c5cbd2",
    }),
    `<circle cx="293" cy="${y + 128}" r="7" fill="${member.ready ? "#55c978" : "#eb4248"}"/>`,
    svgText(member.ready ? "Ready" : "Not ready", 308, y + 134, {
      size: 17,
      color: member.ready ? "#55c978" : "#f05252",
    }),
    `<path d="M530 ${y + 81}v67 M710 ${y + 81}v67 M890 ${y + 81}v67" stroke="#46515e" stroke-width="2"/>`,
    svgText("RECRUITING", 554, y + 101, {
      size: 13,
      color: "#aeb7c2",
      weight: 600,
      limit: 18,
    }),
    svgText(`${member.recruitingHours} hrs`, 554, y + 133, {
      size: 18,
      color: member.recruitingHours > 0 ? "#55c978" : "#e7ebf0",
      weight: 600,
    }),
    svgText("AUTOPILOT", 734, y + 101, {
      size: 13,
      color: "#aeb7c2",
      weight: 600,
    }),
    svgText(member.autoPilot, 734, y + 133, { size: 18, limit: 18 }),
    svgText("DISCORD", 914, y + 101, {
      size: 13,
      color: "#aeb7c2",
      weight: 600,
    }),
    svgText(discordLabel, 914, y + 133, { size: 17, limit: 25 }),
  ].join("");
}

export async function renderDynastyStatusPoster(
  input: DynastyStatusPosterInput,
): Promise<Buffer> {
  const height = Math.max(
    330,
    HEADER_HEIGHT + 16 + input.members.length * (CARD_HEIGHT + CARD_GAP) - CARD_GAP + PAGE_PADDING,
  );
  const logos = await Promise.all(input.members.map((member) => getTeamLogoBuffer(member.teamName)));
  const pulledAt = formatUtc(input.pulledAt);
  const observedRange = `${formatUtc(input.firstSeenAt)} → ${formatUtc(input.lastSeenAt)}`;
  const header = [
    svgText("DYNASTY · MEMBER STATUS", 28, 48, { size: 34, weight: 700, limit: 32 }),
    svgText(
      `${input.periodDisplayName} · EA League ${input.leagueId} · Season ${input.season}`,
      28,
      87,
      {
      size: 21,
      color: "#b1b8c2",
      limit: 56,
      },
    ),
    svgText(`Snapshot pulled ${pulledAt} · API v${input.dataVersion}`, 28, 121, {
      size: 16,
      color: "#b1b8c2",
      limit: 90,
    }),
    svgText(`Period observed ${observedRange}`, 28, 151, {
      size: 14,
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
    `<svg xmlns="http://www.w3.org/2000/svg" width="${POSTER_WIDTH}" height="${height}" viewBox="0 0 ${POSTER_WIDTH} ${height}"><defs><linearGradient id="background" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stop-color="#10151b"/><stop offset="1" stop-color="#1b222b"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#background)"/><g font-family="Arial, Helvetica, sans-serif">${header}${cards}</g></svg>`,
  );

  const baseImage = await sharp(svg).png({ compressionLevel: 9 }).toBuffer();
  const logoLayers = await Promise.all(
    logos.map(async (logo, index) => {
      if (!logo) {
        return undefined;
      }
      const top = HEADER_HEIGHT + 8 + index * (CARD_HEIGHT + CARD_GAP) + 37;
      return {
        input: await sharp(logo)
          .resize(88, 88, {
            fit: "contain",
            background: { r: 0, g: 0, b: 0, alpha: 0 },
          })
          .png()
          .toBuffer(),
        left: 42,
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
