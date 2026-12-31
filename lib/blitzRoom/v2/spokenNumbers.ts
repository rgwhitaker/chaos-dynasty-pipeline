/**
 * Spoken number normalization for the conversational v2 pipeline.
 * Converts phrases like "forty five", "two eighty four", "a hundred and twelve" to digits
 * so fact checks and scoring compare natural speech against the fact sheet.
 */

const UNITS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19,
};
const TENS: Record<string, number> = {
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};
const ORDINAL_TO_CARDINAL: Record<string, string> = {};

function isNumWord(w: string): boolean {
  return w in UNITS || w in TENS || w === "hundred" || w === "thousand" || w === "and" || w === "a";
}

function wordsToNumber(words: string[]): number | null {
  const ws = words.filter((w) => w !== "and");
  if (ws.length === 0) return null;
  if (ws[0] === "a") ws[0] = "one";
  if (ws.some((w) => w === "a")) return null;

  // "two eighty four" => 284, "one fifty" => 150
  if (ws.length >= 2 && ws[0] in UNITS && UNITS[ws[0]] >= 1 && UNITS[ws[0]] <= 9) {
    const rest = ws.slice(1);
    if (rest.length === 1 && rest[0] in TENS) return UNITS[ws[0]] * 100 + TENS[rest[0]];
    if (rest.length === 1 && rest[0] in UNITS && UNITS[rest[0]] < 10) return UNITS[ws[0]] * 100 + UNITS[rest[0]];
    if (rest.length === 2 && rest[0] in TENS && rest[1] in UNITS && UNITS[rest[1]] < 10) {
      return UNITS[ws[0]] * 100 + TENS[rest[0]] + UNITS[rest[1]];
    }
    if (rest.length === 2 && rest[0] in UNITS && UNITS[rest[0]] >= 10 && rest[1] === "hundred") {
      // fall through
    }
  }

  if (ws.includes("thousand")) {
    const ti = ws.indexOf("thousand");
    const left = wordsToNumber(ws.slice(0, ti).length ? ws.slice(0, ti) : ["one"]);
    const rightWords = ws.slice(ti + 1);
    const right = rightWords.length ? wordsToNumber(rightWords) : 0;
    if (left === null || right === null) return null;
    return left * 1000 + right;
  }
  let total = 0;
  let current = 0;
  let seen = false;
  for (const w of ws) {
    if (w in UNITS) {
      current += UNITS[w];
      seen = true;
    } else if (w in TENS) {
      current += TENS[w];
      seen = true;
    } else if (w === "hundred") {
      current = (current || 1) * 100;
      seen = true;
    } else if (w === "thousand") {
      total += (current || 1) * 1000;
      current = 0;
      seen = true;
    } else {
      return null;
    }
  }
  return seen ? total + current : null;
}

/** Replace spoken number phrases with digit strings. Digit numbers are left as is. */
export function normalizeSpokenNumbers(text: string): string {
  const tokens = text
    .toLowerCase()
    .replace(/[\u2010-\u2015]/g, " ")
    .split(/(\d[\d,]*(?:\.\d+)?|[a-z']+)/)
    .filter((t) => t.length > 0);

  const out: string[] = [];
  let i = 0;
  while (i < tokens.length) {
    const tok = tokens[i];
    const word = ORDINAL_TO_CARDINAL[tok] ?? tok;
    const startsNumber = isNumWord(word) && word !== "and" && !(word === "a" && false);
    if (/^[a-z']+$/.test(tok) && startsNumber && !(word === "oh" && false)) {
      const phrase: string[] = [];
      let j = i;
      while (j < tokens.length) {
        const t = ORDINAL_TO_CARDINAL[tokens[j]] ?? tokens[j];
        if (/^[a-z']+$/.test(tokens[j]) && isNumWord(t)) {
          // "a" only counts when followed by hundred or thousand
          if (t === "a") {
            const next = tokens[j + 2] ?? tokens[j + 1];
            if (next !== "hundred" && next !== "thousand") break;
          }
          if (t === "and" && phrase.length === 0) break;
          if (t === "and" && phrase[phrase.length - 1] !== "hundred" && phrase[phrase.length - 1] !== "thousand") break;
          phrase.push(t);
          j += 1;
          // skip spaces between words
          while (j < tokens.length && /^\s+$/.test(tokens[j])) j += 1;
          continue;
        }
        break;
      }
      while (phrase.length > 0 && phrase[phrase.length - 1] === "and") phrase.pop();
      const value = wordsToNumber(phrase);
      if (value !== null && phrase.some((w) => w !== "a")) {
        let rendered = String(value);
        // decimal: "fifty two point eight"
        let k = j;
        while (k < tokens.length && /^\s+$/.test(tokens[k])) k += 1;
        if (tokens[k] === "point") {
          let m = k + 1;
          const digits: string[] = [];
          while (m < tokens.length) {
            if (/^\s+$/.test(tokens[m])) { m += 1; continue; }
            const d = tokens[m];
            if (d in UNITS && UNITS[d] < 10) { digits.push(String(UNITS[d])); m += 1; continue; }
            break;
          }
          if (digits.length > 0) {
            rendered += "." + digits.join("");
            j = m;
          }
        }
        out.push(rendered);
        i = j;
        continue;
      }
    }
    if (/^\d/.test(tok)) {
      out.push(tok.replace(/,/g, ""));
    } else {
      out.push(tok);
    }
    i += 1;
  }
  return out.map((t) => (/^\s+$/.test(t) ? " " : t)).join(" ").replace(/\s+/g, " ").trim();
}

/** All numbers in text after spoken number normalization, as digit strings. */
export function extractNumbersNormalized(text: string): string[] {
  const norm = normalizeSpokenNumbers(text.replace(/\[[^\]]*\]/g, " "));
  return norm.match(/\d+(?:\.\d+)?/g) ?? [];
}
