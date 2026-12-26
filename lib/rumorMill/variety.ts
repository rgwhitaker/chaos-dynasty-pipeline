/**
 * Variety helpers for Rumor Mill copy.
 *
 * Two rumors "share a script" when they open the same way or follow the same
 * sentence skeleton once the recruit, school, coach, rival and star rating are
 * swapped out. These helpers detect both so a week of rumors reads distinctly.
 */

export interface RumorEntityNames {
  recruitName?: string | null;
  subjectTeamName?: string | null;
  subjectCoachName?: string | null;
  rivalTeamName?: string | null;
}

export interface RecentRumorPhrase {
  text: string;
  entities?: RumorEntityNames;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[\u2018\u2019']/g, "")
    .replace(/[^a-z0-9<>\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

/** First three words, lowercased. */
export function rumorOpener(text: string): string {
  return normalizeWords(text).slice(0, 3).join(" ");
}

function replaceEntity(text: string, value: string | null | undefined, token: string): string {
  const v = (value ?? "").trim();
  if (v.length < 2) return text;
  return text.replace(new RegExp("(?<![A-Za-z0-9])" + escapeRegExp(v) + "(?![A-Za-z0-9])", "gi"), token);
}

/**
 * Sentence skeleton: entities become placeholders and star counts collapse, so
 * "Sources tell me: 4-star ATH Khalid Hood ... at Clemson under Tony. Tennessee is lurking."
 * and the same sentence about another recruit produce the same skeleton.
 */
export function rumorSkeleton(text: string, entities: RumorEntityNames = {}): string {
  let t = " " + text + " ";
  t = replaceEntity(t, entities.recruitName, " <recruit> ");
  const lastName = (entities.recruitName ?? "").trim().split(/\s+/).pop();
  if (lastName && lastName !== entities.recruitName) t = replaceEntity(t, lastName, " <recruit> ");
  t = replaceEntity(t, entities.subjectTeamName, " <school> ");
  t = replaceEntity(t, entities.rivalTeamName, " <rival> ");
  t = replaceEntity(t, entities.subjectCoachName, " <coach> ");
  t = t.replace(/\b[1-5]\s*-?\s*star\b/gi, " <stars> ");
  return normalizeWords(t).join(" ");
}

function trigrams(words: string[]): Set<string> {
  const out = new Set<string>();
  for (let i = 0; i + 2 < words.length; i += 1) {
    out.add(words.slice(i, i + 3).join(" "));
  }
  return out;
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter += 1;
  return inter / (a.size + b.size - inter);
}


const PHRASE_STOPWORDS = new Set([
  "the", "a", "an", "and", "or", "but", "to", "of", "in", "on", "at", "for", "with", "is", "are", "was",
  "be", "been", "his", "him", "he", "that", "this", "it", "its", "as", "by", "from", "about", "has", "have",
  "not", "so", "than", "then", "there", "their", "they", "under", "up", "out", "more", "who", "what",
]);

/** Content bigrams (stopword pairs dropped) used to catch repeated stock phrases like "scheme fit". */
export function rumorContentBigrams(text: string, entities: RumorEntityNames = {}): Set<string> {
  const words = rumorSkeleton(text, entities)
    .split(" ")
    .filter((w) => w && !w.startsWith("<"));
  const out = new Set<string>();
  for (let i = 0; i + 1 < words.length; i += 1) {
    const a = words[i];
    const b = words[i + 1];
    if (PHRASE_STOPWORDS.has(a) || PHRASE_STOPWORDS.has(b)) continue;
    if (a === "stars" || b === "stars") continue;
    out.add(a + " " + b);
  }
  return out;
}

export interface RumorVarietyConflict {
  kind: "opener" | "skeleton" | "similar" | "phrase";
  phrase?: string;
  against: string;
}

/**
 * Returns the first conflict between candidate copy and recent rumors, or null
 * when the candidate reads distinctly.
 */
export function findRumorVarietyConflict(
  candidateText: string,
  candidateEntities: RumorEntityNames,
  recent: readonly RecentRumorPhrase[],
  options: { similarityThreshold?: number } = {},
): RumorVarietyConflict | null {
  const threshold = options.similarityThreshold ?? 0.34;
  const opener = rumorOpener(candidateText);
  const skeleton = rumorSkeleton(candidateText, candidateEntities);
  const grams = trigrams(skeleton.split(" "));

  for (const prev of recent) {
    if (!prev.text) continue;
    if (rumorOpener(prev.text) === opener) return { kind: "opener", against: prev.text };
    const prevSkeleton = rumorSkeleton(prev.text, prev.entities ?? {});
    if (prevSkeleton === skeleton) return { kind: "skeleton", against: prev.text };
    if (jaccard(grams, trigrams(prevSkeleton.split(" "))) >= threshold) {
      return { kind: "similar", against: prev.text };
    }
  }

  // Stock phrase check: a content phrase may appear in at most one earlier rumor.
  const mine = rumorContentBigrams(candidateText, candidateEntities);
  const counts = new Map<string, { count: number; text: string }>();
  for (const prev of recent) {
    if (!prev.text) continue;
    for (const bg of rumorContentBigrams(prev.text, prev.entities ?? {})) {
      const entry = counts.get(bg) ?? { count: 0, text: prev.text };
      entry.count += 1;
      counts.set(bg, entry);
    }
  }
  for (const bg of mine) {
    const entry = counts.get(bg);
    if (entry && entry.count >= 1) return { kind: "phrase", against: entry.text, phrase: bg };
  }
  return null;
}
