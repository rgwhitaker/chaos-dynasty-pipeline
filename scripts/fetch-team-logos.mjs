#!/usr/bin/env node
// Dev-only: refresh bot/ui/teamLogoManifest.json and bot/ui/teamLogoData.json (base64 WebP logos).
// Does not write binary files into public/team-logos.
import { writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const SOURCE_URL = "https://www.teamcrafters.net/rosters/CFB27/12-11-26";
const USER_AGENT =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const EXPECTED_FBS_COUNT = 138;
const LOGO_SIZE = 100;
const CONCURRENCY = 8;

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const LOGO_DATA_PATH = join(ROOT, "bot", "ui", "teamLogoData.json");
const MANIFEST_PATH = join(ROOT, "bot", "ui", "teamLogoManifest.json");

const CANONICAL_SLUGS = {
  "texas-a-and-m": "texas-am",
  "sacramento-state-university": "sacramento-state",
};

function normalizeTeamName(value) {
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

function extractTeamsFromHtml(html) {
  const chunks = [];
  const re = /self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g;
  let match;
  while ((match = re.exec(html)) !== null) {
    chunks.push(JSON.parse(match[1]));
  }
  const combined = chunks.join("");
  const teamsKeyIdx = combined.indexOf('"teams":[');
  if (teamsKeyIdx === -1) {
    throw new Error("Could not locate embedded teams array in teamcrafters HTML.");
  }
  const start = combined.indexOf("[", teamsKeyIdx);
  let depth = 0;
  let inString = false;
  let escaped = false;
  let end = -1;
  for (let i = start; i < combined.length; i += 1) {
    const ch = combined[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;
    if (ch === "[") depth += 1;
    else if (ch === "]") {
      depth -= 1;
      if (depth === 0) {
        end = i + 1;
        break;
      }
    }
  }
  if (end === -1) {
    throw new Error("Unterminated teams array in teamcrafters HTML.");
  }
  return JSON.parse(combined.slice(start, end));
}

async function fetchBuffer(url) {
  const response = await fetch(url, {
    headers: { "User-Agent": USER_AGENT },
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} fetching ${url}`);
  }
  return Buffer.from(await response.arrayBuffer());
}

async function processLogo(team, slug) {
  const url = team.images?.[0]?.downloadUrl;
  if (!url) {
    throw new Error(`Missing image URL for ${team.name} (id ${team.id})`);
  }
  const raw = await fetchBuffer(url);
  const meta = await sharp(raw).metadata();
  const isPng = url.toLowerCase().endsWith(".png") || meta.format === "png";
  const transparent = { r: 0, g: 0, b: 0, alpha: 0 };

  let output;
  let action;
  if (isPng) {
    output = await sharp(raw)
      .ensureAlpha()
      .trim({ threshold: 1 })
      .resize(LOGO_SIZE, LOGO_SIZE, { fit: "contain", background: transparent })
      .webp({ quality: 90, alphaQuality: 100 })
      .toBuffer();
    action = `png->webp (${meta.width}x${meta.height} -> 100x100)`;
  } else if (meta.format === "webp" && meta.hasAlpha && meta.width === LOGO_SIZE && meta.height === LOGO_SIZE) {
    output = raw;
    action = "webp unchanged (100x100)";
  } else {
    output = await sharp(raw)
      .ensureAlpha()
      .resize(LOGO_SIZE, LOGO_SIZE, { fit: "contain", background: transparent })
      .webp({ quality: 90, alphaQuality: 100 })
      .toBuffer();
    action = `normalized (${meta.format} ${meta.width}x${meta.height} -> 100x100 webp)`;
  }

  const file = `${slug}-100.webp`;
  const meta2 = await sharp(output).metadata();
  if (meta2.format !== "webp" || !meta2.hasAlpha || meta2.width !== LOGO_SIZE || meta2.height !== LOGO_SIZE) {
    throw new Error(`Normalized logo for ${team.name} is not a ${LOGO_SIZE}x${LOGO_SIZE} WebP with alpha.`);
  }
  return { file, action, output };
}

async function main() {
  const res = await fetch(SOURCE_URL, {
    headers: {
      "User-Agent": USER_AGENT,
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    },
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch ${SOURCE_URL}: HTTP ${res.status}`);
  }
  const html = await res.text();
  const allTeams = extractTeamsFromHtml(html);
  const fbsTeams = allTeams.filter((t) => t.conference?.classification === "FBS");
  if (fbsTeams.length !== EXPECTED_FBS_COUNT) {
    throw new Error(`Expected ${EXPECTED_FBS_COUNT} FBS teams, found ${fbsTeams.length}`);
  }

  const seenSlugs = new Map();
  const entries = fbsTeams.map((team) => {
    const normalized = normalizeTeamName(team.name);
    const slug = CANONICAL_SLUGS[normalized] ?? normalized;
    if (!slug) {
      throw new Error(`Empty slug for team ${JSON.stringify(team.name)}`);
    }
    if (seenSlugs.has(slug)) {
      throw new Error(`Slug collision: "${slug}" for "${seenSlugs.get(slug)}" and "${team.name}"`);
    }
    seenSlugs.set(slug, team.name);
    return { team, slug, name: team.name, mascot: team.mascot ?? "", file: `${slug}-100.webp` };
  });

  const normalizedLog = [];
  const logoData = {};
  for (let i = 0; i < entries.length; i += CONCURRENCY) {
    const batch = entries.slice(i, i + CONCURRENCY);
    const results = await Promise.all(batch.map((entry) => processLogo(entry.team, entry.slug)));
    for (let j = 0; j < results.length; j += 1) {
      logoData[batch[j].slug] = results[j].output;
      if (results[j].action !== "webp unchanged (100x100)") {
        normalizedLog.push(`${batch[j].name} (${batch[j].slug}): ${results[j].action}`);
      }
    }
  }

  const manifest = entries
    .map(({ slug, name, mascot, file }) => ({ slug, name, mascot, file }))
    .sort((a, b) => a.slug.localeCompare(b.slug));

  await writeFile(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + "\n", "utf8");
  // Store the logos as base64 in a pure-ASCII JSON file so no binary .webp assets need to be committed.
  const encoded = {};
  for (const { slug } of manifest) {
    const buffer = logoData[slug];
    if (!buffer) throw new Error(`Missing normalized logo for ${slug}`);
    encoded[slug] = buffer.toString("base64");
  }
  if (Object.keys(encoded).length !== EXPECTED_FBS_COUNT) {
    throw new Error(`Expected ${EXPECTED_FBS_COUNT} encoded logos, found ${Object.keys(encoded).length}`);
  }
  const logoDataJson = JSON.stringify(encoded, null, 2) + "\n";
  if (/[^\x00-\x7f]/.test(logoDataJson)) {
    throw new Error("teamLogoData.json must be pure ASCII.");
  }
  await writeFile(LOGO_DATA_PATH, logoDataJson, "utf8");
  console.log(`Fetched ${manifest.length} FBS team logos and wrote ${MANIFEST_PATH} and ${LOGO_DATA_PATH}`);
  if (normalizedLog.length) {
    console.log("Normalized/converted:");
    for (const line of normalizedLog) console.log("  -", line);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
