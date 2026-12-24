/**
 * xAI TTS speech tag handling for The Chaos Blitz Room.
 *
 * The xAI text to speech docs (https://docs.x.ai/developers/model-capabilities/audio/text-to-speech,
 * section "Speech tags") document these inline tags:
 * [pause] [long-pause] [hum-tune] [laugh] [chuckle] [giggle] [cry]
 * [tsk] [tongue-click] [lip-smack] [breath] [inhale] [exhale] [sigh]
 * plus wrapping tags such as <whisper>...</whisper>.
 *
 * The script may use only the small allowlist below, sparingly. Every other bracket or
 * angle tag is rejected by Stage A and stripped before audio synthesis so it is never read aloud.
 */

/** Documented xAI inline tags the script is allowed to use. */
export const ALLOWED_SPEECH_TAGS: readonly string[] = Object.freeze([
  "laugh",
  "chuckle",
  "sigh",
  "pause",
]);

export const MIN_SPEECH_TAGS_PER_EPISODE = 2;
export const MAX_SPEECH_TAGS_PER_EPISODE = 4;

const BRACKET_TAG_RE = /\[([^\[\]]*)\]/g;
const WRAPPING_TAG_RE = /<\/?[a-zA-Z][^<>]*>/g;

function normalizeTagName(inner: string): string {
  return inner.trim().toLowerCase();
}

export function isAllowedSpeechTag(inner: string): boolean {
  return ALLOWED_SPEECH_TAGS.includes(normalizeTagName(inner));
}

/** Returns every bracket or angle tag in the text that is not an allowed xAI inline tag. */
export function findDisallowedSpeechTags(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(BRACKET_TAG_RE)) {
    if (!isAllowedSpeechTag(m[1])) out.push(m[0]);
  }
  for (const m of text.matchAll(WRAPPING_TAG_RE)) out.push(m[0]);
  if (/[\[\]]/.test(text.replace(BRACKET_TAG_RE, ""))) out.push("unmatched bracket");
  return out;
}

export function countAllowedSpeechTags(text: string): number {
  let n = 0;
  for (const m of text.matchAll(BRACKET_TAG_RE)) {
    if (isAllowedSpeechTag(m[1])) n += 1;
  }
  return n;
}

function tidy(text: string): string {
  return text
    .replace(/\s+([,.!?;:])/g, "$1")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/** Removes every speech tag. Used for word counts and display transcripts. */
export function stripAllSpeechTags(text: string): string {
  return tidy(text.replace(BRACKET_TAG_RE, " ").replace(WRAPPING_TAG_RE, " ").replace(/[\[\]]/g, " "));
}

/** TTS-only pronunciation rewrites so all-caps handles are spoken naturally instead of spelled out. */
const TTS_PRONUNCIATION_REWRITES: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bJPATT\b/gi, "Jay Pat"],
];

function applyTtsPronunciationRewrites(text: string): string {
  let out = text;
  for (const [pattern, replacement] of TTS_PRONUNCIATION_REWRITES) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

/**
 * Prepares a turn for synthesis. xAI keeps allowed inline tags and drops everything else.
 * Other providers do not document these tags, so all tags are removed for them.
 */
export function prepareTextForTts(text: string, providerId: string): string {
  if (providerId !== "xai") return applyTtsPronunciationRewrites(stripAllSpeechTags(text));
  const kept = text
    .replace(BRACKET_TAG_RE, (whole, inner: string) => (isAllowedSpeechTag(inner) ? "[" + normalizeTagName(inner) + "]" : " "))
    .replace(BRACKET_TAG_RE, (whole) => "\u0001" + whole.slice(1, -1) + "\u0002")
    .replace(WRAPPING_TAG_RE, " ")
    .replace(/[\[\]]/g, " ")
    .replace(/\u0001/g, "[")
    .replace(/\u0002/g, "]");
  return applyTtsPronunciationRewrites(tidy(kept));
}
