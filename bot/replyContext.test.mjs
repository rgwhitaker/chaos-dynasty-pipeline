import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function compileTs(absUrl, requireImpl) {
  const source = readFileSync(absUrl, "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(`(function(exports, require) {${compiled}\n})`, {
    console,
    Array,
    String,
    Object,
    Boolean,
    Promise,
    Map,
  })(exports, requireImpl);
  return exports;
}

const coachNameMod = compileTs(new URL("../lib/dynasty/coachName.ts", import.meta.url), (n) => {
  throw new Error(n);
});

const replyCtxMod = compileTs(new URL("./replyContext.ts", import.meta.url), (n) => {
  if (n === "@/lib/dynasty/coachName") return coachNameMod;
  throw new Error(n);
});

test("loadReplyParent: no reference returns null", async () => {
  const res = await replyCtxMod.loadReplyParent({
    guildId: "g1",
    channelId: "c1",
    reference: null,
  });
  assert.equal(res, null);
});

test("loadReplyParent: success resolves preferred display name and caps content", async () => {
  const msg = {
    guildId: "g1",
    channelId: "c1",
    reference: { messageId: "p1", channelId: "c1", guildId: "g1" },
    fetchReference: async () => ({
      id: "p1",
      channelId: "c1",
      url: "https://discord.com/channels/g1/c1/p1",
      author: { id: "u-kevin", username: "pc-sync-01", globalName: "KevinGlobal", bot: false },
      member: { displayName: "KevinGuild" },
      content: "Please add Revert to Previous Order on the depth chart",
      attachments: new Map(),
    }),
  };

  const res = await replyCtxMod.loadReplyParent(msg, {
    links: [{ discordUserId: "u-kevin", displayName: "Kevin" }],
  });
  assert.equal(res.status, "ok");
  assert.equal(res.authorDiscordId, "u-kevin");
  assert.equal(res.authorDisplayName, "Kevin");
  assert.equal(res.authorIsBot, false);
  assert.equal(res.content, "Please add Revert to Previous Order on the depth chart");
  assert.equal(res.jumpUrl, "https://discord.com/channels/g1/c1/p1");
});

test("loadReplyParent: deleted or unfetchable parent returns deleted_or_unfetchable and never throws", async () => {
  const msg = {
    guildId: "g1",
    channelId: "c1",
    reference: { messageId: "p-del", channelId: "c1", guildId: "g1" },
    fetchReference: async () => {
      throw new Error("Unknown Message");
    },
  };

  const res = await replyCtxMod.loadReplyParent(msg);
  assert.equal(res.status, "deleted_or_unfetchable");
  assert.equal(res.messageId, "p-del");
  assert.equal(res.authorDiscordId, null);
  assert.equal(res.jumpUrl, "https://discord.com/channels/g1/c1/p-del");
});

test("loadReplyParent: empty content with no attachments returns content_unavailable", async () => {
  const msg = {
    guildId: "g1",
    channelId: "c1",
    reference: { messageId: "p-empty", channelId: "c1", guildId: "g1" },
    referencedMessage: {
      id: "p-empty",
      channelId: "c1",
      url: "https://discord.com/channels/g1/c1/p-empty",
      author: { id: "u-kevin", username: "kevin99", globalName: "Kevin", bot: false },
      content: "   ",
      attachments: new Map(),
    },
  };

  const res = await replyCtxMod.loadReplyParent(msg);
  assert.equal(res.status, "content_unavailable");
  assert.equal(res.authorDiscordId, "u-kevin");
  assert.equal(res.content, null);
});

test("loadReplyParent: forward reference returns status forward", async () => {
  const msg = {
    guildId: "g1",
    channelId: "c1",
    reference: { messageId: "p-fwd", channelId: "c9", guildId: "g1", type: 1 },
  };

  const res = await replyCtxMod.loadReplyParent(msg);
  assert.equal(res.status, "forward");
  assert.equal(res.authorDiscordId, null);
  assert.equal(res.content, null);
});
