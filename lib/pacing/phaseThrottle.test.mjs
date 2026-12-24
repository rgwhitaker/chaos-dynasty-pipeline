import assert from "node:assert/strict";
import test from "node:test";
import { createTsLoader } from "../season/testLoader.mjs";

const { resolvePhaseThrottlePolicy, isPlayableWeek } = createTsLoader().load("lib/pacing/phaseThrottle.ts");

const MATRIX = [
  { weekIndex: 0, phase: "preseason", mode: "minimal", blitz: false, maxHighlights: 0, playable: false },
  { weekIndex: 1, phase: "regular", mode: "full", blitz: true, maxHighlights: 3, playable: true },
  { weekIndex: 8, phase: "regular", mode: "full", blitz: true, maxHighlights: 3, playable: true },
  { weekIndex: 17, phase: "conference_championship", mode: "full", blitz: true, maxHighlights: 4, playable: true },
  { weekIndex: 19, phase: "bowl_cfp", mode: "full", blitz: true, maxHighlights: 3, playable: true },
  { weekIndex: 24, phase: "offseason", mode: "minimal", blitz: false, maxHighlights: 0, playable: false },
  { weekIndex: 28, phase: "offseason", mode: "minimal", blitz: false, maxHighlights: 0, playable: false },
];

for (const row of MATRIX) {
  test(`phase throttle matrix: weekIndex=${row.weekIndex} phase=${row.phase}`, () => {
    const policy = resolvePhaseThrottlePolicy(row.phase, row.weekIndex);
    assert.equal(policy.mode, row.mode);
    assert.equal(policy.postAdvanceCard, true);
    assert.equal(policy.updateStatusCard, true);
    assert.equal(policy.blitzEpisode, row.blitz);
    assert.equal(policy.maxHighlightDrops, row.maxHighlights);
    assert.equal(policy.allowMarquee, true);
    assert.equal(isPlayableWeek(row.weekIndex), row.playable);
  });
}
