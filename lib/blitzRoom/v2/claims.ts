import type { BlitzScript } from "../types";
import { extractNumbersNormalized } from "./spokenNumbers";
import { buildNameWhitelist } from "./nameWhitelist";
import type { BlitzV2Topic, FactCheckClaim, FactCheckIssue, FactSheet } from "./types";

const BENIGN_NUMBERS = new Set(["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13", "14", "15", "16"]);

const NON_NAME_WORDS = new Set([
  "i", "i'm", "i've", "the", "a", "an", "and", "but", "so", "or", "if", "no", "yes", "okay", "ok", "oh", "hey", "well",
  "look", "wait", "come", "because", "that's", "it's", "you", "you're", "we", "we're", "they", "he", "she", "it",
  "this", "that", "these", "those", "there", "here's", "what's", "what", "why", "how", "who", "when", "where",
  "week", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday", "big", "moe", "ice", "vinny",
  "dev", "welcome", "thanks", "thank", "alright", "right", "sure", "exactly", "absolutely", "listen", "man", "folks",
  "everybody", "hold", "stop", "nah", "yeah", "yep", "nope", "maybe", "honestly", "seriously", "meanwhile", "plus",
  "then", "now", "still", "also", "even", "just", "let", "let's", "give", "tell", "did", "do", "does", "is", "are",
  "was", "were", "can", "could", "would", "should", "will", "my", "our", "his", "her", "their", "one", "two", "three",
  "four", "five", "six", "seven", "eight", "nine", "ten", "not", "never", "every", "all", "some", "any", "both",
  "overtime", "pvp", "cpu", "tape", "room", "blitz", "chaos", "dynasty", "coach", "coaches", "state", "ohio",
  "in", "of", "to", "for", "on", "at", "from", "by", "with", "about", "against", "receipts", "desk", "record", "watch",
  "mount", "revenge", "meter", "stat", "fiction", "overrated", "underrated", "properly", "rated", "clock", "board",
  "week's", "tonight", "today", "here", "welcome", "back", "next", "last", "first", "second", "third", "fourth",
]);

function allowedNumberSet(sheet: FactSheet): Set<string> {
  const allowed = new Set<string>();
  for (const n of sheet.allowedNumbers) {
    const clean = n.replace(/,/g, "");
    allowed.add(clean);
    if (clean.includes(".")) {
      const f = Number(clean);
      if (Number.isFinite(f)) {
        allowed.add(String(Math.floor(f)));
        allowed.add(String(Math.round(f)));
      }
    }
  }
  return allowed;
}

interface NameIndex {
  full: Set<string>;
  last: Map<string, number>;
  first: Set<string>;
  teamsAndCoaches: Set<string>;
}

function buildNameIndex(sheet: FactSheet): NameIndex {
  const full = new Set<string>();
  const last = new Map<string, number>();
  const first = new Set<string>();
  const teamsAndCoaches = new Set<string>();
  const addPlayer = (n: string) => {
    const clean = n.trim();
    if (!clean) return;
    full.add(clean.toLowerCase());
    const parts = clean.split(/\s+/).filter((p) => !/^(?:jr\.?|sr\.?|ii|iii|iv|v)$/i.test(p));
    if (parts.length >= 2) {
      first.add(parts[0].toLowerCase());
      const ln = parts[parts.length - 1].toLowerCase();
      last.set(ln, (last.get(ln) ?? 0) + 1);
    } else {
      last.set(parts[0].toLowerCase(), (last.get(parts[0].toLowerCase()) ?? 0) + 1);
    }
  };
  sheet.playerNames.forEach(addPlayer);
  for (const n of sheet.allowedNames) {
    teamsAndCoaches.add(n.toLowerCase());
    for (const tok of n.split(/\s+/)) teamsAndCoaches.add(tok.toLowerCase());
  }
  for (const c of sheet.coaches) {
    teamsAndCoaches.add(c.preferredName.toLowerCase());
    teamsAndCoaches.add(c.team.toLowerCase());
  }
  return { full, last, first, teamsAndCoaches };
}

function isKnownName(candidate: string, idx: NameIndex): boolean {
  const c = candidate.toLowerCase().replace(/['\u2019]s$/, "");
  if (idx.full.has(c) || idx.teamsAndCoaches.has(c)) return true;
  const parts = c.split(/\s+/).filter((p) => !/^(?:jr\.?|sr\.?|ii|iii|iv|v)$/i.test(p));
  if (parts.length === 1) {
    return idx.last.has(parts[0]) || idx.first.has(parts[0]) || NON_NAME_WORDS.has(parts[0]);
  }
  // first plus last, or last with suffix
  const joined = parts.join(" ");
  if (idx.full.has(joined)) return true;
  return parts.every((p) => idx.teamsAndCoaches.has(p) || NON_NAME_WORDS.has(p));
}

export interface DeterministicClaimReport {
  claims: FactCheckClaim[];
  issues: FactCheckIssue[];
}

/** Extract factual claims (numbers, records, names) deterministically and verify them against the sheet. */
export function extractDeterministicClaims(
  script: BlitzScript,
  topics: readonly BlitzV2Topic[],
  sheet: FactSheet,
): DeterministicClaimReport {
  const allowed = allowedNumberSet(sheet);
  const names = buildNameIndex(sheet);
  const whitelist = buildNameWhitelist(sheet);
  const claims: FactCheckClaim[] = [];
  const issues: FactCheckIssue[] = [];

  script.turns.forEach((turn, turnIndex) => {
    if (turn.segment === "disclosure") return;
    const text = turn.text.replace(/\[[^\]]*\]/g, " ");
    const inStatOrFiction = (topics[turnIndex] ?? "") === "bit:stat_or_fiction";

    // Records like "five and zero" or "2 and 2" and scores
    const numbers = extractNumbersNormalized(text.replace(/\bweek\s+(?:\d+|[a-z]+)\b/gi, " "));
    for (const num of numbers) {
      const ok = allowed.has(num) || BENIGN_NUMBERS.has(num);
      claims.push({ turnIndex, quote: num, kind: "stat", verified: ok, factRef: ok ? "allowedNumbers" : null });
      if (!ok && !inStatOrFiction) {
        issues.push({
          turnIndex,
          severity: "hard",
          kind: "unverified_stat",
          quote: num,
          problem: "Number " + num + " is not in the fact sheet.",
          suggestedFix: null,
          removable: true,
        });
      }
    }

    const initialMatches = text.match(/\b[A-Z]\.\s?[A-Z][a-z]+/g) ?? [];
    for (const ini of initialMatches) {
      claims.push({ turnIndex, quote: ini, kind: "name", verified: false, factRef: null });
      issues.push({
        turnIndex,
        severity: "hard",
        kind: "unverified_name",
        quote: ini,
        problem: "Initial style player name " + ini + ". Use the full name or last name.",
        suggestedFix: null,
        removable: false,
      });
    }

    const nameRe = /\b((?:[A-Z][a-z'\u2019-]+|JPATT['\u2019]s)(?:\s+[A-Z][a-z'\u2019-]+){0,3})\b/g;
    let m: RegExpExecArray | null;
    while ((m = nameRe.exec(text)) !== null) {
      const candidate = m[1];
      const words = candidate.split(/\s+/);
      const sentenceStart = m.index === 0 || /[.!?]\s*$/.test(text.slice(0, m.index));
      if (words.length === 1 && (sentenceStart || NON_NAME_WORDS.has(candidate.toLowerCase()))) continue;
      if (words.every((w) => NON_NAME_WORDS.has(w.toLowerCase()))) continue;
      // Trim leading common words from multiword candidates
      let cand = candidate;
      while (cand.includes(" ") && NON_NAME_WORDS.has(cand.split(/\s+/)[0].toLowerCase())) {
        cand = cand.split(/\s+/).slice(1).join(" ");
      }
      if (!cand || (cand.split(/\s+/).length === 1 && NON_NAME_WORDS.has(cand.toLowerCase()))) continue;
      const wl = whitelist.isWhitelisted(cand);
      const parts = cand.split(/\s+/);
      let handled = false;
      let splitFromWhitelist = false;
      if (wl) {
        claims.push({ turnIndex, quote: cand, kind: "name", verified: true, factRef: "name whitelist" });
        handled = true;
      } else if (parts.length > 1) {
        // A whitelisted name followed by another name must not hide that other name.
        for (let n = parts.length - 1; n >= 1; n -= 1) {
          const head = parts.slice(0, n).join(" ");
          if (whitelist.isWhitelisted(head)) {
            const tail = parts.slice(n).join(" ");
            claims.push({ turnIndex, quote: head, kind: "name", verified: true, factRef: "name whitelist" });
            cand = tail;
            splitFromWhitelist = true;
            break;
          }
        }
      }
      if (handled) continue;
      const known = whitelist.isWhitelisted(cand) || isKnownName(cand, names);
      const looksLikePerson = cand.split(/\s+/).length >= 2 || !sentenceStart;
      if (!looksLikePerson && !known) continue;
      claims.push({ turnIndex, quote: cand, kind: "name", verified: known, factRef: known ? "allowedNames" : null });
      const candWords = cand.split(/\s+/);
      const containsCommon = candWords.some((w) => NON_NAME_WORDS.has(w.toLowerCase()));
      if (!known && (candWords.length >= 2 || splitFromWhitelist) && !containsCommon && !inStatOrFiction) {
        issues.push({
          turnIndex,
          severity: "hard",
          kind: "unverified_name",
          quote: cand,
          problem: "Name " + cand + " is not in the fact sheet.",
          suggestedFix: null,
          removable: true,
        });
      }
    }
  });

  return { claims, issues };
}
