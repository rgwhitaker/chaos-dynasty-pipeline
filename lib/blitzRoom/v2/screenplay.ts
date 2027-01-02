import type { BlitzScript, BlitzScriptTurn, BlitzSegment, BlitzSpeaker } from "../types";
import type { BitId, BlitzV2Topic } from "./types";

export interface ScreenplayParseResult {
  script: BlitzScript | null;
  topics: BlitzV2Topic[];
  parseError?: string;
  unknownSpeakers: string[];
}

const SPEAKER_MAP: Record<string, BlitzSpeaker> = {
  MOE: "moe",
  "BIG MOE": "moe",
  ICE: "ice",
  VINNY: "vinny",
  DEV: "dev",
};

const BIT_IDS = new Set<string>([
  "tape_room",
  "receipts_desk",
  "coach_on_the_clock",
  "stat_or_fiction",
  "mount_dynasty",
  "revenge_meter",
  "overrated_underrated",
  "record_watch",
  "hot_seat_cool_throne",
  "mount_rushmore",
]);

const BIT_NAME_TO_ID: Record<string, BitId> = {
  "tape room": "tape_room",
  "the tape room": "tape_room",
  "receipts desk": "receipts_desk",
  "coach on the clock": "coach_on_the_clock",
  "stat or fiction": "stat_or_fiction",
  "mount dynasty": "mount_dynasty",
  "revenge meter": "revenge_meter",
  "the revenge meter": "revenge_meter",
  "overrated underrated": "overrated_underrated",
  "overrated, underrated, properly rated": "overrated_underrated",
  "record watch": "record_watch",
  "hot seat cool throne": "hot_seat_cool_throne",
  "hot seat, cool throne": "hot_seat_cool_throne",
  "mount rushmore": "mount_rushmore",
};

function stripFences(raw: string): string {
  const t = raw.trim();
  const m = t.match(/^```[a-zA-Z]*\s*([\s\S]*?)\s*```$/);
  return m ? m[1] : t.replace(/^```[a-zA-Z]*\s*/, "").replace(/```\s*$/, "");
}

function sectionFor(marker: string): { segment: BlitzSegment; topic: BlitzV2Topic } | null {
  const m = marker.trim().toUpperCase();
  if (m === "INTRO" || m === "COLD OPEN" || m === "OPEN") return { segment: "intro", topic: "intro" };
  if (m === "DEEP DIVE" || m === "PVP DEEP DIVE") return { segment: "rounds", topic: "pvp_deep_dive" };
  if (m === "PREVIEW" || m === "PVP PREVIEW") return { segment: "rounds", topic: "pvp_preview" };
  if (m === "VINNY" || m.startsWith("VINNY")) return { segment: "vinny", topic: "vinny" };
  if (m === "CLOSE" || m === "CLOSING" || m === "OUTRO") return { segment: "close", topic: "close" };
  if (m.startsWith("BIT")) {
    const rest = marker.trim().slice(3).replace(/^[:\s]+/, "").trim();
    const key = rest.toLowerCase().replace(/[_]+/g, " ");
    const id = BIT_IDS.has(rest.toLowerCase()) ? (rest.toLowerCase() as BitId) : BIT_NAME_TO_ID[key];
    if (id) return { segment: "rounds", topic: ("bit:" + id) as BlitzV2Topic };
    return { segment: "rounds", topic: "other" };
  }
  if (m === "OTHER") return { segment: "rounds", topic: "other" };
  return null;
}

export function parseScreenplay(raw: string): ScreenplayParseResult {
  const text = stripFences(raw ?? "");
  const lines = text.split(/\r?\n/);
  const turns: BlitzScriptTurn[] = [];
  const topics: BlitzV2Topic[] = [];
  const unknownSpeakers: string[] = [];
  let segment: BlitzSegment = "rounds";
  let topic: BlitzV2Topic = "other";
  let sectionKey: string | undefined;
  let title = "";
  let sawMarker = false;

  for (const rawLine of lines) {
    const line = rawLine.trim().replace(/^\*\*|\*\*$/g, "").trim();
    if (!line) continue;
    const titleMatch = line.match(/^(?:#+\s*)?TITLE:\s*(.+)$/i);
    if (titleMatch) {
      title = titleMatch[1].trim();
      continue;
    }
    if (/^#{1,6}\s*/.test(line) || /^\[[A-Z][A-Z\s:_]+\]$/.test(line)) {
      const marker = line.replace(/^#{1,6}\s*/, "").replace(/^\[|\]$/g, "");
      const sec = sectionFor(marker);
      if (sec) {
        segment = sec.segment;
        topic = sec.topic;
        sectionKey = sec.topic;
        if (sec.topic === "other" && marker.trim().toUpperCase().startsWith("BIT")) {
          sectionKey = "bit:" + marker.trim().slice(3).replace(/^[:\s]+/, "").trim().toLowerCase().replace(/[\s_]+/g, " ");
        }
        sawMarker = true;
        continue;
      }
    }
    const sp = line.match(/^\**\s*([A-Za-z][A-Za-z ]{1,20}?)\s*\**\s*:\s*\**\s*(.*)$/);
    if (!sp) {
      if (turns.length > 0 && !/^\(/.test(line)) {
        turns[turns.length - 1].text = (turns[turns.length - 1].text + " " + line).trim();
      }
      continue;
    }
    const label = sp[1].trim().toUpperCase();
    const speaker = SPEAKER_MAP[label];
    if (!speaker) {
      if (/^(SUMMARY|SHOW NOTES|NOTE|NOTES)$/.test(label)) continue;
      unknownSpeakers.push(sp[1].trim());
      continue;
    }
    const body = sp[2].replace(/\*\*/g, "").trim();
    if (!body) continue;
    turns.push({ speaker, text: body, segment, ...(sectionKey ? { sectionKey } : {}) });
    topics.push(topic);
  }

  if (unknownSpeakers.length > 0) {
    return { script: null, topics: [], parseError: "Unknown speakers: " + unknownSpeakers.join(", "), unknownSpeakers };
  }
  if (turns.length === 0) {
    return { script: null, topics: [], parseError: "No screenplay lines found", unknownSpeakers };
  }
  if (!sawMarker) {
    return { script: null, topics: [], parseError: "No section markers found", unknownSpeakers };
  }
  const firstLine = turns[0].text;
  return {
    script: {
      title: title || "The Chaos Blitz Room: " + firstLine.split(/\s+/).slice(0, 6).join(" "),
      summary: turns.slice(0, 2).map((t) => t.text).join(" ").slice(0, 240),
      showNotes: [],
      turns,
    },
    topics,
    unknownSpeakers,
  };
}

const LABEL: Record<BlitzSpeaker, string> = { moe: "MOE", ice: "ICE", vinny: "VINNY", dev: "DEV" };

/** Serialize turns back to screenplay text, used for targeted line rewrites. */
export function toScreenplay(script: BlitzScript, topics: readonly BlitzV2Topic[]): string {
  const out: string[] = [];
  let lastTopic: string | null = null;
  script.turns.forEach((t, i) => {
    if (t.segment === "disclosure") return;
    const topic = topics[i] ?? "other";
    if (topic !== lastTopic) {
      const marker =
        topic === "intro" ? "INTRO"
          : topic === "pvp_deep_dive" ? "DEEP DIVE"
            : topic === "pvp_preview" ? "PREVIEW"
              : topic === "vinny" ? "VINNY"
                : topic === "close" ? "CLOSE"
                  : topic.startsWith("bit:") ? "BIT " + topic.slice(4)
                    : "OTHER";
      out.push("## " + marker);
      lastTopic = topic;
    }
    out.push(LABEL[t.speaker] + ": " + t.text);
  });
  return out.join("\n");
}
