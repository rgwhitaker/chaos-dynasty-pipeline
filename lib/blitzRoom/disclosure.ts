import type { BlitzScript, BlitzScriptTurn } from "./types";

export const AI_DISCLOSURE_TEXT =
  "The Chaos Blitz Room is written and voiced by AI, featuring fictional hosts.";

export const EA_DISCLAIMER_TEXT =
  "This project is not endorsed by or affiliated with EA or its licensors.";

export const DISCLOSURE_TURN: Readonly<BlitzScriptTurn> = Object.freeze({
  speaker: "dev",
  text: AI_DISCLOSURE_TEXT,
  segment: "disclosure",
});

export function appendDisclosureTurn(script: BlitzScript): BlitzScript {
  const withoutExisting = script.turns.filter(
    (t) => t.segment !== "disclosure" && t.text.trim() !== AI_DISCLOSURE_TEXT,
  );
  return {
    ...script,
    turns: [...withoutExisting, { ...DISCLOSURE_TURN }],
  };
}

export function hasValidDisclosureTurn(turns: readonly BlitzScriptTurn[]): boolean {
  const matches = turns.filter(
    (t) => t.segment === "disclosure" || t.text.trim() === AI_DISCLOSURE_TEXT,
  );
  if (matches.length !== 1) return false;
  const last = turns[turns.length - 1];
  return (
    Boolean(last) &&
    last.speaker === "dev" &&
    last.segment === "disclosure" &&
    last.text.trim() === AI_DISCLOSURE_TEXT
  );
}
