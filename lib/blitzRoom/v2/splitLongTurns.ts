import { countWords } from "../scriptValidate";
import type { BlitzScriptTurn } from "../types";

/** Split a turn over 40 words into two turns at the sentence boundary nearest its middle. */
export function splitLongTurn(turn: BlitzScriptTurn): BlitzScriptTurn[] {
  if (turn.segment === "disclosure" || countWords(turn.text) <= 40) return [turn];
  const words = turn.text.trim().split(/\s+/);
  const total = countWords(turn.text);
  let best = -1;
  let bestDistance = Infinity;
  for (let i = 1; i < words.length; i += 1) {
    if (!/[.!?]["')\]\u201d\u2019]*$/.test(words[i - 1])) continue;
    const left = words.slice(0, i).join(" ");
    if ((left.match(/\[/g) ?? []).length > (left.match(/\]/g) ?? []).length) continue;
    const distance = Math.abs(total / 2 - countWords(left));
    if (distance < bestDistance) {
      best = i;
      bestDistance = distance;
    }
  }
  if (best < 0) return [turn];
  const first: BlitzScriptTurn = { ...turn, text: words.slice(0, best).join(" ") };
  delete first.pause_after_ms;
  return [first, { ...turn, text: words.slice(best).join(" ") }];
}
