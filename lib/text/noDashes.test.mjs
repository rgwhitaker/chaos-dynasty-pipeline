import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const REPO_ROOT = path.resolve(new URL("../..", import.meta.url).pathname);

function compileTs(absUrl, requireImpl) {
  const source = readFileSync(absUrl, "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(`(function(exports, require) {${compiled}\n})`, {
    console,
    WeakSet,
    Set,
    Map,
    RegExp,
    Object,
    Array,
    String,
    Boolean,
    Promise,
  })(exports, requireImpl);
  return exports;
}

const noDashes = compileTs(new URL("./noDashes.ts", import.meta.url), (n) => {
  throw new Error(n);
});

test("1. Em dash between words becomes comma", () => {
  assert.equal(
    noDashes.sanitizeNoDashes("On it \u2014 logged for the team."),
    "On it, logged for the team.",
  );
  assert.equal(noDashes.hasDisallowedDash("On it \u2014 logged"), true);
  assert.equal(noDashes.hasDisallowedDash("On it, logged"), false);
});

test("2. En dash between words becomes comma; en dash between digits becomes single hyphen", () => {
  assert.equal(
    noDashes.sanitizeNoDashes("Ohio State \u2013 Oregon"),
    "Ohio State, Oregon",
  );
  assert.equal(noDashes.sanitizeNoDashes("Use 1\u201332 characters"), "Use 1-32 characters");
  assert.equal(noDashes.sanitizeNoDashes("Projected 29 \u2013 27"), "Projected 29-27");
});

test("3. Figure dash, horizontal bar, and single placeholder dash handled", () => {
  assert.equal(noDashes.sanitizeNoDashes("Alpha \u2012 Beta \u2015 Gamma"), "Alpha, Beta, Gamma");
  assert.equal(noDashes.sanitizeNoDashes("\u2014"), "n/a");
  assert.equal(noDashes.sanitizeNoDashes("  \u2013  "), "n/a");
});

test("4. Prose double hyphen becomes comma; horizontal rule line becomes empty line", () => {
  const doubleHyphen = String.fromCharCode(45, 45);
  assert.equal(
    noDashes.sanitizeNoDashes(`Great play ${doubleHyphen} huge win.`),
    "Great play, huge win.",
  );
  assert.equal(
    noDashes.sanitizeNoDashes(`Line 1\n${doubleHyphen}-\nLine 2`),
    "Line 1\n\nLine 2",
  );
});

test("5. URLs containing hyphens or double hyphens and Discord jump URLs stay unchanged", () => {
  const doubleHyphen = String.fromCharCode(45, 45);
  const url = `https://example.com/a${doubleHyphen}b/path`;
  const jump = "https://discord.com/channels/111/222/333";
  const input = `Check ${url} and ${jump} \u2014 done.`;
  const output = noDashes.sanitizeNoDashes(input);
  assert.ok(output.includes(url));
  assert.ok(output.includes(jump));
  assert.equal(output, `Check ${url} and ${jump}, done.`);
});

test("6. Inline code and fenced code stay unchanged", () => {
  const doubleHyphen = String.fromCharCode(45, 45);
  const tick = String.fromCharCode(96);
  const fence = tick.repeat(3);
  const inlineCode = `${tick}npm run test ${doubleHyphen}watch${tick}`;
  const input = `Run ${inlineCode} \u2014 or:\n${fence}\nfoo \u2014 bar ${doubleHyphen} baz\n${fence}\nDone \u2014 now.`;
  const output = noDashes.sanitizeNoDashes(input);
  assert.ok(output.includes(inlineCode));
  assert.ok(output.includes(`foo \u2014 bar ${doubleHyphen} baz`));
  assert.ok(output.endsWith("Done, now."));
});

test("7. Newlines preserved in multiline messages", () => {
  const input = "Line one \u2014 part two\nLine two \u2014 part three\n\nLine four";
  const output = noDashes.sanitizeNoDashes(input);
  assert.equal(output, "Line one, part two\nLine two, part three\n\nLine four");
});

test("8. Idempotent: sanitizing twice equals sanitizing once", () => {
  const samples = [
    "Approved \u2014 queued \u2013 done",
    "Score: 29 \u2013 27\nNext line \u2014 ready",
    "\u2014",
    "Visit https://discord.com/channels/1/2/3 \u2014 thanks",
  ];
  for (const s of samples) {
    const once = noDashes.sanitizeNoDashes(s);
    const twice = noDashes.sanitizeNoDashes(once);
    assert.equal(twice, once);
  }
});

test("9. sanitizeDiscordPayloadDashes cleans content, embeds, component labels without mutating input", () => {
  const original = {
    content: "Hello \u2014 world",
    embeds: [
      {
        title: "Title \u2014 here",
        description: "Desc \u2013 1\u201332",
        url: "https://example.com/a-b",
        author: { name: "CHAOS \u2014 Bot", icon_url: "https://example.com/icon.png" },
        footer: { text: "Footer \u2014 text" },
        fields: [{ name: "Field \u2014 1", value: "\u2014", inline: true }],
      },
    ],
    components: [
      {
        type: 1,
        components: [
          { type: 2, custom_id: "btn_1", label: "Go \u2014 now" },
          { type: 3, custom_id: "sel_1", placeholder: "Pick \u2014 one" },
        ],
      },
    ],
  };
  const snapshot = JSON.stringify(original);
  const cleaned = noDashes.sanitizeDiscordPayloadDashes(original);

  assert.equal(JSON.stringify(original), snapshot, "input must not be mutated");
  assert.equal(cleaned.content, "Hello, world");
  assert.equal(cleaned.embeds[0].title, "Title, here");
  assert.equal(cleaned.embeds[0].description, "Desc, 1-32");
  assert.equal(cleaned.embeds[0].url, "https://example.com/a-b");
  assert.equal(cleaned.embeds[0].author.name, "CHAOS, Bot");
  assert.equal(cleaned.embeds[0].footer.text, "Footer, text");
  assert.equal(cleaned.embeds[0].fields[0].name, "Field, 1");
  assert.equal(cleaned.embeds[0].fields[0].value, "n/a");
  assert.equal(cleaned.components[0].components[0].label, "Go, now");
  assert.equal(cleaned.components[0].components[0].custom_id, "btn_1");
  assert.equal(cleaned.components[0].components[1].placeholder, "Pick, one");
});

test("10. Guard wraps client.rest.request: message POST sanitized, command registration PUT untouched", async () => {
  const seen = [];
  const fakeClient = {
    rest: {
      request: async (options) => {
        seen.push(options);
        return { ok: true };
      },
    },
  };
  noDashes.installDiscordNoDashGuard(fakeClient);

  await fakeClient.rest.request({
    method: "POST",
    fullRoute: "/channels/12345/messages",
    body: { content: "Update \u2014 ready!" },
  });
  await fakeClient.rest.request({
    method: "PUT",
    fullRoute: "/applications/111/guilds/222/commands",
    body: [{ name: "test", description: "Command \u2014 desc" }],
  });

  assert.equal(seen[0].body.content, "Update, ready!");
  assert.equal(seen[1].body[0].description, "Command \u2014 desc");
});

test("11. Intake replies and cooldown reply contain no Unicode dash or double hyphen", () => {
  const src = readFileSync(path.join(REPO_ROOT, "bot/feedbackIntake.ts"), "utf8");
  const unicodeDashRe = /[\u2012\u2013\u2014\u2015]/;
  const doubleHyphenRe = new RegExp("\\u002d\\u002d");
  assert.doesNotMatch(src, unicodeDashRe);
  assert.doesNotMatch(src, doubleHyphenRe);
});

test("12. Source scan: user facing string literals in bot/ contain no Unicode dashes", () => {
  const unicodeDashRe = /[\u2012\u2013\u2014\u2015]/;
  const violations = [];

  function walk(dir) {
    for (const entry of readdirSync(dir)) {
      const full = path.join(dir, entry);
      const st = statSync(full);
      if (st.isDirectory()) {
        walk(full);
      } else if (full.endsWith(".ts") && !full.endsWith(".d.ts")) {
        const src = readFileSync(full, "utf8");
        const sf = ts.createSourceFile(full, src, ts.ScriptTarget.ES2022, true);
        function visit(node) {
          if (
            ts.isStringLiteral(node) ||
            ts.isNoSubstitutionTemplateLiteral(node) ||
            ts.isTemplateHead(node) ||
            ts.isTemplateMiddle(node) ||
            ts.isTemplateTail(node)
          ) {
            if (unicodeDashRe.test(node.getText(sf))) {
              const { line } = sf.getLineAndCharacterOfPosition(node.getStart());
              violations.push(`${path.relative(REPO_ROOT, full)}:${line + 1}: ${node.text}`);
            }
          }
          ts.forEachChild(node, visit);
        }
        visit(sf);
      }
    }
  }

  walk(path.join(REPO_ROOT, "bot"));
  assert.deepEqual(violations, [], `Unicode dashes found in bot/ string literals:\n${violations.join("\n")}`);
});
