import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const source = readFileSync(new URL("./chat.ts", import.meta.url), "utf8");
const ast = ts.createSourceFile("chat.ts", source, ts.ScriptTarget.Latest, true);
const helpers = ast.statements
  .filter((node) => ts.isFunctionDeclaration(node) && ["isBotMentioned", "stripBotMentions"].includes(node.name?.text))
  .map((node) => node.getText(ast))
  .join("\n");
const compiled = ts.transpileModule(helpers, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const mod = { exports: {} };
new Function("exports", "module", compiled)(mod.exports, mod);
const { isBotMentioned, stripBotMentions } = mod.exports;

const botUserId = "100";
const botRoleId = "200";
const mentioned = (userMentionIds = [], roleMentionIds = [], roleId = botRoleId) =>
  isBotMentioned({ userMentionIds, roleMentionIds, botUserId, botRoleId: roleId });

test("user mention triggers", () => {
  assert.equal(mentioned([botUserId]), true);
  assert.equal(mentioned(["999"]), false);
});

test("managed role mention triggers", () => {
  assert.equal(mentioned([], [botRoleId]), true);
});

test("another role does not", () => {
  assert.equal(mentioned([], ["300", "400"]), false);
});

test("@everyone does not", () => {
  const message = { mentions: { everyone: true, users: new Map(), roles: new Map() } };
  assert.equal(mentioned(message.mentions.users.keys(), message.mentions.roles.keys()), false);
  assert.equal(mentioned([], ["500"]), false);
  assert.equal(stripBotMentions("@everyone hello <@&500>", botUserId, botRoleId), "@everyone hello <@&500>");
});

test("strip removes both forms and leaves other text intact", () => {
  assert.equal(
    stripBotMentions(" <@100> hello <@!100> and <@&200>, ask <@300> or <@&400> ", botUserId, botRoleId),
    "hello  and , ask <@300> or <@&400>",
  );
  assert.equal(
    stripBotMentions("keep <@1000> and <@&2000>", botUserId, botRoleId),
    "keep <@1000> and <@&2000>",
  );
});

test("a null botRoleId falls back to user only", () => {
  assert.equal(mentioned([botUserId], [], null), true);
  assert.equal(mentioned([], [botRoleId], null), false);
  assert.equal(stripBotMentions("<@100> check <@&200>", botUserId, null), "check <@&200>");
});
