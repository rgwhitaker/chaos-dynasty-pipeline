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
    RegExp,
    Array,
    String,
    Object,
    Boolean,
  })(exports, requireImpl);
  return exports;
}

const intentMod = compileTs(new URL("./feedbackIntent.ts", import.meta.url), (n) => {
  throw new Error(n);
});

test("1. Exact live repro: Commissioner reply with 'lets add this to the backlog. I approve it' matches commissioner_backlog, approved: true", () => {
  const res = intentMod.detectFeedbackIntent({
    prompt: "lets add this to the backlog. I approve it",
    isCommissioner: true,
    hasReplyParent: true,
    replyParentIsOtherUser: true,
    replyParentText: "Can we get a revert button on the depth chart after AI optimize?",
  });
  assert.equal(res.matched, true);
  assert.equal(res.source, "commissioner_backlog");
  assert.equal(res.approved, true);
  assert.equal(res.kind, "suggestion");
});

test("2. Commissioner variants: add this to the backlog, put this on the board, log this feature, I approve this as reply", () => {
  for (const prompt of [
    "add this to the backlog",
    "put this on the board",
    "log this feature",
    "I approve this",
    "backlog this",
    "queue this",
  ]) {
    const res = intentMod.detectFeedbackIntent({
      prompt,
      isCommissioner: true,
      hasReplyParent: true,
      replyParentIsOtherUser: true,
      replyParentText: "Add dark mode toggle",
    });
    assert.equal(res.matched, true, `Expected match for: ${prompt}`);
    assert.equal(res.source, "commissioner_backlog");
    assert.equal(res.approved, true);
  }

  /* Bug inference from parent text */
  const bugRes = intentMod.detectFeedbackIntent({
    prompt: "add this to the backlog",
    isCommissioner: true,
    hasReplyParent: true,
    replyParentIsOtherUser: true,
    replyParentText: "The depth chart save button is broken and throws an error",
  });
  assert.equal(bugRes.matched, true);
  assert.equal(bugRes.kind, "bug");
});

test("3. Non-commissioner 'add this to the backlog' as a reply matches member_backlog, approved: false", () => {
  const res = intentMod.detectFeedbackIntent({
    prompt: "add this to the backlog",
    isCommissioner: false,
    hasReplyParent: true,
    replyParentIsOtherUser: true,
    replyParentText: "Can we add depth chart undo?",
  });
  assert.equal(res.matched, true);
  assert.equal(res.source, "member_backlog");
  assert.equal(res.approved, false);
  assert.equal(res.kind, "suggestion");

  /* Non-commissioner approval phrase alone never matches */
  const appr = intentMod.detectFeedbackIntent({
    prompt: "I approve this",
    isCommissioner: false,
    hasReplyParent: true,
    replyParentIsOtherUser: true,
    replyParentText: "Add undo",
  });
  assert.equal(appr.matched, false);
});

test("4. Negations do not match", () => {
  for (const prompt of [
    "don't add this to the backlog",
    "do not put this on the board",
    "never backlog this",
    "I do not approve this",
    "not approved",
  ]) {
    const res = intentMod.detectFeedbackIntent({
      prompt,
      isCommissioner: true,
      hasReplyParent: true,
      replyParentIsOtherUser: true,
      replyParentText: "Some idea",
    });
    assert.equal(res.matched, false, `Expected negation to block: ${prompt}`);
  }
});

test("5. Existing prefixes still match with source prefix, including empty body and attachments", () => {
  const basic = intentMod.detectFeedbackIntent({
    prompt: "suggestion: add depth chart revert",
    isCommissioner: false,
    hasReplyParent: false,
  });
  assert.equal(basic.matched, true);
  assert.equal(basic.source, "prefix");
  assert.equal(basic.kind, "suggestion");
  assert.equal(basic.empty, false);

  const empty = intentMod.detectFeedbackIntent({
    prompt: "bug:",
    attachmentCount: 0,
    isCommissioner: false,
    hasReplyParent: false,
  });
  assert.equal(empty.matched, true);
  assert.equal(empty.source, "prefix");
  assert.equal(empty.empty, true);

  const attachOnly = intentMod.detectFeedbackIntent({
    prompt: "bug:",
    attachmentCount: 1,
    isCommissioner: false,
    hasReplyParent: false,
  });
  assert.equal(attachOnly.matched, true);
  assert.equal(attachOnly.empty, false);
  assert.equal(attachOnly.content, "(attachment only)");
});

test("6. Normal chat questions do not match", () => {
  for (const prompt of [
    "who wins this week?",
    "what is my Elo rating?",
    "roast Kevin for losing to Oregon",
  ]) {
    const res = intentMod.detectFeedbackIntent({
      prompt,
      isCommissioner: true,
      hasReplyParent: false,
    });
    assert.equal(res.matched, false);
  }
});

test("7. Commissioner override phrases are not captured by intake", () => {
  for (const prompt of [
    "set week to week 5",
    "pause the advance deadline",
    "extend the deadline by 24 hours",
    "clear commissioner override",
    "undo the last override",
  ]) {
    const res = intentMod.detectFeedbackIntent({
      prompt,
      isCommissioner: true,
      hasReplyParent: false,
    });
    assert.equal(res.matched, false, `Override phrase must not match intake: ${prompt}`);
  }
});
const portalReplyPrompt = "Perhaps we should simulate a portal with real player data that we have saved now. Pick a small subset of real players from user teams so we can verify accuracy. Maybe some from another cpu school.";

function detectPortalReply(prompt, isCommissioner) {
  return intentMod.detectFeedbackIntent({
    prompt,
    isCommissioner,
    hasReplyParent: true,
    replyParentIsOtherUser: false,
    replyParentText: "Portal Scout: here is the latest transfer portal activity.",
  });
}

test("Commissioner reply suggesting a simulated portal is a commissioner_directive suggestion", () => {
  const res = detectPortalReply(portalReplyPrompt, true);
  assert.equal(res.matched, true);
  assert.equal(res.kind, "suggestion");
  assert.equal(res.source, "commissioner_directive");
  assert.equal(res.content, portalReplyPrompt);
});

test("Member reply suggesting a simulated portal goes to member_backlog", () => {
  const res = detectPortalReply(portalReplyPrompt, false);
  assert.equal(res.matched, true);
  assert.equal(res.kind, "suggestion");
  assert.equal(res.source, "member_backlog");
  assert.equal(res.content, portalReplyPrompt);
});

test("maybe we should add a position filter to portal scout is a suggestion", () => {
  for (const isCommissioner of [true, false]) {
    const res = detectPortalReply("maybe we should add a position filter to portal scout", isCommissioner);
    assert.equal(res.matched, true);
    assert.equal(res.kind, "suggestion");
  }
});

test("portal and recruiting read requests are still not feedback", () => {
  for (const prompt of ["show me the transfer portal", "what's in the portal this week?", "who committed this week"]) {
    for (const isCommissioner of [true, false]) {
      assert.equal(detectPortalReply(prompt, isCommissioner).matched, false, prompt);
    }
  }
});
test("can you show me the transfer portal is not feedback", () => {
  for (const isCommissioner of [true, false]) {
    assert.equal(detectPortalReply("can you show me the transfer portal", isCommissioner).matched, false);
  }
});

test("could you pull the standings is not feedback", () => {
  for (const isCommissioner of [true, false]) {
    assert.equal(detectPortalReply("could you pull the standings", isCommissioner).matched, false);
  }
});
