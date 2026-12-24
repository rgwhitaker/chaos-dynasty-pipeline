import assert from "node:assert/strict";
import test from "node:test";
import { createTsLoader } from "../season/testLoader.mjs";

const { parseAdvanceIntent } = createTsLoader().load("lib/pacing/advanceIntent.ts");

const POSITIVES = [
  "week advanced",
  "Week has advanced!",
  "we advanced",
  "We just advanced.",
  "dynasty advanced",
  "League advanced!",
  "sync new week",
  "sync the new week",
  "check for new week",
  "check the new week",
  "new week is up",
  "advanced to the next week",
  "<@123456789> hey week advanced!",
];

for (const phrase of POSITIVES) {
  test(`parseAdvanceIntent matches positive phrase: "${phrase}"`, () => {
    assert.equal(parseAdvanceIntent(phrase), true);
  });
}

const NEGATIVES = [
  "did the week advance?",
  "has the week advanced",
  "when will we advance",
  "we haven't advanced yet",
  "we didn't advance",
  "week not advanced",
  "before we advance can we check rosters",
  "once we advance let's play",
  "if we advance tonight",
  "what is the advance deadline",
  "force advance to week 3",
  "about to advance",
  "going to advance soon",
  "should we advance now",
  "This is a very long unrelated message about college football recruiting and roster battles where someone happens to mention week advanced at the very end past one hundred twenty characters.",
];

for (const phrase of NEGATIVES) {
  test(`parseAdvanceIntent rejects negative phrase: "${phrase.slice(0, 48)}"`, () => {
    assert.equal(parseAdvanceIntent(phrase), false);
  });
}
