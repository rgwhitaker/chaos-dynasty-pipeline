import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import sharp from "sharp";
import ts from "typescript";

const manifestUrl = new URL("./teamLogoManifest.json", import.meta.url);
const manifest = JSON.parse(readFileSync(manifestUrl, "utf8"));
const logoDataRaw = readFileSync(new URL("./teamLogoData.json", import.meta.url), "utf8");
const logoData = JSON.parse(logoDataRaw);
const logosDir = path.resolve(new URL("../../public/team-logos", import.meta.url).pathname);

function loadTeamLogos(warnings = [], data = logoData) {
  const source = readFileSync(new URL("./teamLogos.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText;
  const exports = {};
  const require = createRequire(import.meta.url);
  vm.runInNewContext(`(function(exports, require) {${compiled}\n})`, { Buffer, console, process })(
    exports,
    (name) => {
      if (name === "node:fs/promises") return require(name);
      if (name === "node:path") return path;
      if (name === "./teamLogoManifest.json") return manifest;
      if (name === "./teamLogoData.json") return data;
      if (name === "@/bot/logger") return { logWarn: (...args) => warnings.push(args) };
      throw new Error(`Unexpected dependency: ${name}`);
    },
  );
  return exports;
}

test("teamLogoManifest has 138 unique entries and every slug has embedded logo data", async () => {
  assert.equal(manifest.length, 138);
  const slugs = new Set(manifest.map((entry) => entry.slug));
  const files = new Set(manifest.map((entry) => entry.file));
  assert.equal(slugs.size, 138, "all manifest slugs are unique");
  assert.equal(files.size, 138, "all manifest files are unique");

  assert.match(logoDataRaw, /^[\x00-\x7f]*$/, "teamLogoData.json is pure ASCII");
  const manifestSlugs = manifest.map((entry) => entry.slug).sort();
  assert.deepEqual(Object.keys(logoData).sort(), manifestSlugs, "teamLogoData.json keys match manifest slugs exactly");

  // Only the 7 logos that were already committed stay in public/team-logos.
  assert.deepEqual(readdirSync(logosDir).sort(), [
    "florida-100.webp", "georgia-100.webp", "iowa-100.webp", "oregon-100.webp",
    "rutgers-100.webp", "stanford-100.webp", "usc-100.webp",
  ]);

  const { loadTeamLogo } = loadTeamLogos();
  await Promise.all(
    manifest.map(async (entry) => {
      assert.equal(entry.file, `${entry.slug}-100.webp`);
      const encoded = logoData[entry.slug];
      assert.equal(typeof encoded, "string", `missing embedded logo: ${entry.slug}`);
      assert.match(encoded, /^[A-Za-z0-9+/]+={0,2}$/, `${entry.slug} must be base64`);
      const buffer = Buffer.from(encoded, "base64");
      assert.equal(buffer.toString("base64"), encoded, `${entry.slug} base64 round-trips`);
      const meta = await sharp(buffer).metadata();
      assert.equal(meta.format, "webp", `${entry.slug} must be webp`);
      assert.equal(meta.hasAlpha, true, `${entry.slug} must have alpha channel`);
      assert.equal(meta.width, 100, `${entry.slug} width`);
      assert.equal(meta.height, 100, `${entry.slug} height`);
      const loaded = await loadTeamLogo(entry.name);
      assert.ok(Buffer.isBuffer(loaded), `loadTeamLogo(${entry.name}) returns a buffer`);
      assert.ok(loaded.equals(buffer), `loadTeamLogo(${entry.name}) returns the embedded logo`);
    }),
  );
});

test("loadTeamLogo caches embedded logos and returns undefined for unknown teams", async () => {
  const { loadTeamLogo } = loadTeamLogos();
  const [a, b] = await Promise.all([loadTeamLogo("Ohio State"), loadTeamLogo("Ohio State Buckeyes")]);
  assert.equal(await loadTeamLogo("Ohio State"), a, "repeated loads reuse the cached buffer");
  assert.ok(a.equals(b), "aliases share the same logo");
  assert.equal(await loadTeamLogo("Unknown U"), undefined);
});

test("loadTeamLogo falls back to public/team-logos or a custom logoDir and warns once per file", async () => {
  const warnings = [];
  // Simulate slugs missing from the embedded data so the file fallback is exercised.
  const withoutIowaOrOhio = { ...logoData };
  delete withoutIowaOrOhio.iowa;
  delete withoutIowaOrOhio["ohio-state"];
  const { loadTeamLogo } = loadTeamLogos(warnings, withoutIowaOrOhio);

  const iowa = await loadTeamLogo("Iowa");
  assert.ok(Buffer.isBuffer(iowa), "Iowa falls back to public/team-logos/iowa-100.webp");
  assert.ok(iowa.equals(Buffer.from(logoData.iowa, "base64")));

  assert.equal(await loadTeamLogo("Ohio State"), undefined, "Ohio State has no file on disk");
  assert.equal(await loadTeamLogo("Ohio State"), undefined);
  assert.equal(warnings.length, 1, "a missing file is warned about once");

  const dir = await mkdtemp(path.join(tmpdir(), "team-logos-"));
  try {
    const custom = Buffer.from(logoData.clemson, "base64");
    await writeFile(path.join(dir, "clemson-100.webp"), custom);
    const fromDir = await loadTeamLogo("Clemson", { logoDir: dir });
    assert.ok(fromDir.equals(custom), "a custom logoDir reads from that directory");
    assert.equal(await loadTeamLogo("Alabama", { logoDir: dir }), undefined);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("every manifest team name resolves to its own slug", () => {
  const { teamLogoSlug, teamLogoFile } = loadTeamLogos();
  for (const entry of manifest) {
    assert.equal(teamLogoSlug(entry.name), entry.slug, `manifest name "${entry.name}"`);
    assert.equal(teamLogoFile(entry.name), entry.file, `manifest file "${entry.name}"`);
  }
});

test("explicit aliases, mascots, and disambiguation rules resolve accurately", () => {
  const { teamLogoSlug } = loadTeamLogos();
  const cases = [
    // Miami disambiguation
    ["Miami", "miami-fl"],
    ["Miami (FL)", "miami-fl"],
    ["Miami Florida", "miami-fl"],
    ["The U", "miami-fl"],
    ["Miami Hurricanes", "miami-fl"],
    ["Miami (OH)", "miami-oh"],
    ["Miami OH", "miami-oh"],
    ["Miami Ohio", "miami-oh"],
    ["MiamiOH", "miami-oh"],
    // Spec alias table
    ["Ole Miss", "ole-miss"],
    ["Mississippi", "ole-miss"],
    ["Miss", "ole-miss"],
    ["Pitt", "pittsburgh"],
    ["Pittsburgh", "pittsburgh"],
    ["NC State", "nc-state"],
    ["North Carolina State", "nc-state"],
    ["NC St", "nc-state"],
    ["App State", "appalachian-state"],
    ["App St", "appalachian-state"],
    ["Appalachian State", "appalachian-state"],
    ["Appalachian St", "appalachian-state"],
    ["ULM", "ul-monroe"],
    ["Louisiana-Monroe", "ul-monroe"],
    ["UL–Monroe", "ul-monroe"],
    ["Louisiana-Monroe Warhawks", "ul-monroe"],
    ["Louisiana", "louisiana"],
    ["Louisiana-Lafayette", "louisiana"],
    ["ULL", "louisiana"],
    ["UL-Lafayette", "louisiana"],
    ["USF", "south-florida"],
    ["South Florida", "south-florida"],
    ["FAU", "florida-atlantic"],
    ["Florida Atlantic", "florida-atlantic"],
    ["FIU", "fiu"],
    ["Florida International", "fiu"],
    ["NDSU", "north-dakota-state"],
    ["North Dakota State", "north-dakota-state"],
    ["Sac State", "sacramento-state"],
    ["Sacramento State", "sacramento-state"],
    ["Sacramento State University", "sacramento-state"],
    ["Southern Miss", "southern-miss"],
    ["Southern Mississippi", "southern-miss"],
    ["Middle Tennessee", "middle-tennessee"],
    ["Middle Tennessee State", "middle-tennessee"],
    ["MTSU", "middle-tennessee"],
    ["Cal", "california"],
    ["California", "california"],
    ["UC Berkeley", "california"],
    ["Hawaii", "hawaii"],
    ["Hawai'i", "hawaii"],
    ["Hawai’i", "hawaii"],
    ["UTSA", "utsa"],
    ["UTEP", "utep"],
    ["UAB", "uab"],
    ["UCF", "ucf"],
    ["UNLV", "unlv"],
    ["USC", "usc"],
    ["LSU", "lsu"],
    ["SMU", "smu"],
    ["TCU", "tcu"],
    ["BYU", "byu"],
    ["UConn", "uconn"],
    ["Connecticut", "uconn"],
    ["UMass", "umass"],
    ["Massachusetts", "umass"],
    ["Texas A&M", "texas-am"],
    ["Texas AM", "texas-am"],
    ["TAMU", "texas-am"],
    ["Sam Houston", "sam-houston"],
    ["Sam Houston State", "sam-houston"],
    ["Boston College", "boston-college"],
    ["BC", "boston-college"],
    ["Florida State", "florida-state"],
    ["FSU", "florida-state"],
    ["Georgia Tech", "georgia-tech"],
    ["GT", "georgia-tech"],
    ["Virginia Tech", "virginia-tech"],
    ["VT", "virginia-tech"],
    ["Penn State", "penn-state"],
    ["PSU", "penn-state"],
    ["Western Kentucky", "western-kentucky"],
    ["WKU", "western-kentucky"],
    ["Central Michigan", "central-michigan"],
    ["CMU", "central-michigan"],
    ["Eastern Michigan", "eastern-michigan"],
    ["EMU", "eastern-michigan"],
    ["Western Michigan", "western-michigan"],
    ["WMU", "western-michigan"],
    ["Bowling Green", "bowling-green"],
    ["BGSU", "bowling-green"],
    ["Jacksonville State", "jacksonville-state"],
    ["Jax State", "jacksonville-state"],
    ["James Madison", "james-madison"],
    ["JMU", "james-madison"],
    ["Coastal Carolina", "coastal-carolina"],
    ["Coastal", "coastal-carolina"],
    // Mascot aliases
    ["Ohio State Buckeyes", "ohio-state"],
    ["Clemson Tigers", "clemson"],
    ["Alabama Crimson Tide", "alabama"],
  ];

  for (const [input, expected] of cases) {
    assert.equal(teamLogoSlug(input), expected, `input "${input}" -> expected "${expected}"`);
  }
});

test("ambiguous school pairs stay distinct and unknown teams return undefined", () => {
  const { teamLogoSlug } = loadTeamLogos();
  assert.equal(teamLogoSlug("Ohio"), "ohio");
  assert.equal(teamLogoSlug("Ohio State"), "ohio-state");
  assert.notEqual(teamLogoSlug("Ohio"), teamLogoSlug("Ohio State"));

  assert.equal(teamLogoSlug("Florida"), "florida");
  assert.equal(teamLogoSlug("Florida State"), "florida-state");
  assert.notEqual(teamLogoSlug("Florida State"), "florida");
  assert.equal(teamLogoSlug("Florida Atlantic"), "florida-atlantic");
  assert.equal(teamLogoSlug("Florida International"), "fiu");

  assert.equal(teamLogoSlug("Texas"), "texas");
  assert.equal(teamLogoSlug("Texas A&M"), "texas-am");
  assert.equal(teamLogoSlug("Texas State"), "texas-state");
  assert.equal(teamLogoSlug("Texas Tech"), "texas-tech");

  assert.equal(teamLogoSlug("Georgia"), "georgia");
  assert.equal(teamLogoSlug("Georgia Southern"), "georgia-southern");
  assert.equal(teamLogoSlug("Georgia State"), "georgia-state");
  assert.equal(teamLogoSlug("Georgia Tech"), "georgia-tech");

  assert.equal(teamLogoSlug("Michigan"), "michigan");
  assert.equal(teamLogoSlug("Michigan State"), "michigan-state");
  assert.equal(teamLogoSlug("Oregon"), "oregon");
  assert.equal(teamLogoSlug("Oregon State"), "oregon-state");
  assert.equal(teamLogoSlug("Washington"), "washington");
  assert.equal(teamLogoSlug("Washington State"), "washington-state");
  assert.equal(teamLogoSlug("North Carolina"), "north-carolina");
  assert.equal(teamLogoSlug("South Carolina"), "south-carolina");

  assert.equal(teamLogoSlug("Unknown U"), undefined);
  assert.equal(teamLogoSlug("Team 9"), undefined);
  assert.equal(teamLogoSlug(""), undefined);
});
