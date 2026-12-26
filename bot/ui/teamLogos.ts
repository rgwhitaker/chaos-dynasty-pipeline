import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { logWarn } from "@/bot/logger";
import logoDataImport from "./teamLogoData.json";
import manifestDataImport from "./teamLogoManifest.json";

export interface TeamLogoManifestEntry {
  slug: string;
  name: string;
  mascot?: string;
  file: string;
}

/*
 * Some CommonJS test loaders resolve relative imports as TypeScript modules,
 * which turns a JSON array into an empty object, and a default import can also
 * arrive wrapped as { default: ... }. Normalize both, and if the import did not
 * yield real data, read the bundled JSON from disk instead.
 */
function unwrapJsonModule(mod: unknown): unknown {
  if (mod && typeof mod === "object" && "default" in (mod as Record<string, unknown>) && !Array.isArray(mod)) {
    return (mod as { default: unknown }).default;
  }
  return mod;
}

function readBundledJson(fileName: string): unknown {
  const fs = process.getBuiltinModule("node:fs");
  const candidates = [
    join(process.cwd(), "bot", "ui", fileName),
    join(process.cwd(), fileName),
  ];
  for (const candidate of candidates) {
    try {
      return JSON.parse(fs.readFileSync(candidate, "utf8"));
    } catch {
      /* try next */
    }
  }
  return undefined;
}

const logoDataCandidate = unwrapJsonModule(logoDataImport);
const logoData = (
  logoDataCandidate && typeof logoDataCandidate === "object" && Object.keys(logoDataCandidate).length > 0
    ? logoDataCandidate
    : readBundledJson("teamLogoData.json")
) as Record<string, string>;

const manifestCandidate = unwrapJsonModule(manifestDataImport);
const manifestData = (
  Array.isArray(manifestCandidate) ? manifestCandidate : readBundledJson("teamLogoManifest.json")
) as TeamLogoManifestEntry[];

const MANIFEST: readonly TeamLogoManifestEntry[] = manifestData;

/**
 * Normalize a school or alias name into a hyphen-delimited lookup key.
 * Rules: NFKD + strip combining marks, lowercase, unify dashes, & -> " and ",
 * strip apostrophes/periods/commas, collapse non-alphanumerics to spaces,
 * expand trailing "st" -> "state", join tokens with "-".
 */
export function normalizeTeamName(value: string): string {
  const cleaned = value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/&/g, " and ")
    .replace(/['\u2019.,]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  if (!cleaned) return "";
  const tokens = cleaned.split(/\s+/);
  if (tokens[tokens.length - 1] === "st") {
    tokens[tokens.length - 1] = "state";
  }
  return tokens.join("-");
}

const FILE_BY_SLUG = new Map<string, string>();
const EXACT_SLUG_BY_KEY = new Map<string, string>();

for (const entry of MANIFEST) {
  FILE_BY_SLUG.set(entry.slug, entry.file);
  EXACT_SLUG_BY_KEY.set(entry.slug, entry.slug);
  const normalizedName = normalizeTeamName(entry.name);
  if (normalizedName && !EXACT_SLUG_BY_KEY.has(normalizedName)) {
    EXACT_SLUG_BY_KEY.set(normalizedName, entry.slug);
  }
}

const EXPLICIT_ALIASES: Record<string, string> = {
  // Miami disambiguation
  miami: "miami-fl",
  "miami-florida": "miami-fl",
  "miami-fl": "miami-fl",
  "the-u": "miami-fl",
  "miami-hurricanes": "miami-fl",
  "miami-ohio": "miami-oh",
  "miami-oh": "miami-oh",
  miamioh: "miami-oh",
  "miami-redhawks": "miami-oh",
  // Common abbreviations and alternates
  "ole-miss": "ole-miss",
  mississippi: "ole-miss",
  miss: "ole-miss",
  pitt: "pittsburgh",
  pittsburgh: "pittsburgh",
  "nc-state": "nc-state",
  "north-carolina-state": "nc-state",
  "nc-st": "nc-state",
  "app-state": "appalachian-state",
  "appalachian-state": "appalachian-state",
  "appalachian-st": "appalachian-state",
  ulm: "ul-monroe",
  "louisiana-monroe": "ul-monroe",
  "ul-monroe": "ul-monroe",
  "louisiana-monroe-warhawks": "ul-monroe",
  louisiana: "louisiana",
  "louisiana-lafayette": "louisiana",
  ull: "louisiana",
  "ul-lafayette": "louisiana",
  usf: "south-florida",
  "south-florida": "south-florida",
  fau: "florida-atlantic",
  "florida-atlantic": "florida-atlantic",
  fiu: "fiu",
  "florida-international": "fiu",
  ndsu: "north-dakota-state",
  "north-dakota-state": "north-dakota-state",
  "sac-state": "sacramento-state",
  "sacramento-state": "sacramento-state",
  "sacramento-state-university": "sacramento-state",
  "southern-miss": "southern-miss",
  "southern-mississippi": "southern-miss",
  "middle-tennessee": "middle-tennessee",
  "middle-tennessee-state": "middle-tennessee",
  mtsu: "middle-tennessee",
  cal: "california",
  california: "california",
  "uc-berkeley": "california",
  hawaii: "hawaii",
  "hawai-i": "hawaii",
  utsa: "utsa",
  utep: "utep",
  uab: "uab",
  ucf: "ucf",
  unlv: "unlv",
  usc: "usc",
  lsu: "lsu",
  smu: "smu",
  tcu: "tcu",
  byu: "byu",
  uconn: "uconn",
  umass: "umass",
  connecticut: "uconn",
  massachusetts: "umass",
  "texas-am": "texas-am",
  "texas-a-and-m": "texas-am",
  tamu: "texas-am",
  "sam-houston": "sam-houston",
  "sam-houston-state": "sam-houston",
  "boston-college": "boston-college",
  bc: "boston-college",
  "florida-state": "florida-state",
  fsu: "florida-state",
  "georgia-tech": "georgia-tech",
  gt: "georgia-tech",
  "virginia-tech": "virginia-tech",
  vt: "virginia-tech",
  "penn-state": "penn-state",
  psu: "penn-state",
  "western-kentucky": "western-kentucky",
  wku: "western-kentucky",
  "central-michigan": "central-michigan",
  cmu: "central-michigan",
  "eastern-michigan": "eastern-michigan",
  emu: "eastern-michigan",
  "western-michigan": "western-michigan",
  wmu: "western-michigan",
  "bowling-green": "bowling-green",
  bgsu: "bowling-green",
  "jacksonville-state": "jacksonville-state",
  "jax-state": "jacksonville-state",
  "james-madison": "james-madison",
  jmu: "james-madison",
  "coastal-carolina": "coastal-carolina",
  coastal: "coastal-carolina",
};

const TEAM_ALIASES: Record<string, string> = { ...EXPLICIT_ALIASES };

for (const entry of MANIFEST) {
  if (!entry.mascot) continue;
  const normalizedMascot = normalizeTeamName(entry.mascot);
  if (!normalizedMascot) continue;
  const mascotAlias = `${entry.slug}-${normalizedMascot}`;
  if (mascotAlias in TEAM_ALIASES && TEAM_ALIASES[mascotAlias] !== entry.slug) {
    throw new Error(`Mascot alias collision for "${mascotAlias}": ${TEAM_ALIASES[mascotAlias]} vs ${entry.slug}`);
  }
  TEAM_ALIASES[mascotAlias] = entry.slug;
}

export function teamLogoSlug(teamName: string): string | undefined {
  const key = normalizeTeamName(teamName);
  if (!key) return undefined;
  return EXACT_SLUG_BY_KEY.get(key) ?? TEAM_ALIASES[key];
}

export function teamLogoFile(teamName: string): string | undefined {
  const slug = teamLogoSlug(teamName);
  return slug ? FILE_BY_SLUG.get(slug) : undefined;
}

export interface LoadTeamLogoOptions {
  /**
   * Read logos from this directory instead of the embedded base64 data.
   * Defaults to `public/team-logos` when a slug has no embedded data.
   */
  logoDir?: string;
}

const LOGO_DATA: Readonly<Record<string, string>> = logoData;

const logoBufferCache = new Map<string, Promise<Buffer | undefined>>();
const warnedMissingFiles = new Set<string>();

function warnOnce(key: string, message: string): void {
  if (warnedMissingFiles.has(key)) return;
  warnedMissingFiles.add(key);
  logWarn(`${message}; falling back to initials badge`);
}

function decodeEmbeddedLogo(slug: string, fileName: string): Buffer | undefined {
  const encoded = LOGO_DATA[slug];
  if (typeof encoded !== "string" || encoded.length === 0) {
    warnOnce(`data:${slug}`, `Team logo "${slug}" has no embedded data`);
    return undefined;
  }
  const buffer = Buffer.from(encoded, "base64");
  if (buffer.length === 0) {
    warnOnce(`data:${slug}`, `Team logo "${fileName}" has invalid embedded data`);
    return undefined;
  }
  return buffer;
}

/**
 * Load a team's logo. By default the logo comes from the embedded base64 data in
 * `teamLogoData.json`; if the slug isn't embedded there (or a custom `logoDir` is
 * given) it is read from `<logoDir>/<file>`. Unknown teams and unreadable logos
 * resolve to `undefined` so the poster can draw its initials badge.
 */
export function loadTeamLogo(
  teamName: string,
  options?: LoadTeamLogoOptions,
): Promise<Buffer | undefined> {
  const slug = teamLogoSlug(teamName);
  const fileName = slug ? FILE_BY_SLUG.get(slug) : undefined;
  if (!slug || !fileName) {
    return Promise.resolve(undefined);
  }

  const logoDir = options?.logoDir;
  const useEmbedded = logoDir === undefined && typeof LOGO_DATA[slug] === "string";
  const cacheKey = useEmbedded
    ? `data:${slug}`
    : `file:${logoDir ?? join("public", "team-logos")}:${fileName}`;

  let cached = logoBufferCache.get(cacheKey);
  if (!cached) {
    if (useEmbedded) {
      cached = Promise.resolve().then(() => decodeEmbeddedLogo(slug, fileName));
    } else {
      const directory = logoDir ?? join(process.cwd(), "public", "team-logos");
      cached = readFile(join(directory, fileName)).catch((error: unknown) => {
        warnOnce(
          cacheKey,
          `Failed to read team logo "${fileName}": ${error instanceof Error ? error.message : String(error)}`,
        );
        return undefined;
      });
    }
    logoBufferCache.set(cacheKey, cached);
  }

  return cached;
}
