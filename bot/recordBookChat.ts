import { filterActiveRecords } from "@/lib/records/types";
import type { Message } from "discord.js";
import { getDynastyStatusSnapshot } from "@/bot/dynastyStatus";
import { logError } from "@/bot/logger";
import { buildRecordBookOpenButtonRow } from "@/bot/recordBookButtons";
import { getDynastyMemberLinkStore, type DynastyMemberLink } from "@/bot/store/dynastyMemberLinks";
import { getRecordBookStore } from "@/bot/store/recordBookStore";
import {
  buildCoachDisplayNameByTeamKey,
  buildCoachDisplayNameMap,
  resolveCoachDisplayName,
} from "@/lib/dynasty/coachName";
import {
  RECORD_CATEGORY_LABELS,
  type LeagueRecordRow,
  type RecordCategory,
} from "@/lib/records/types";

export interface RecordBookIntent {
  category?: RecordCategory;
  recordKeyHint?: string;
}

const RECORD_BOOK_INTENT =
  /\b(record\s+book|league\s+records?|all[-\s]?time\s+records?|who\s+(?:has|holds)\s+the\b.*\brecord|longest\s+(?:pvp|win|ranked|home|h2h)\s+streak|peak\s+elo\s+record|biggest\s+(?:poll\s+)?upset|largest\s+(?:mov|margin\s+of\s+victory)|single[-\s]?game\s+(?:passing|rushing|receiving|sacks|interceptions|points)\s+record|single[-\s]?season\s+(?:passing|rushing|receiving|sacks|interceptions|points)\s+record|career\s+(?:passing|rushing|receiving|sacks|interceptions)\s+record|recruiting\s+class\s+record|draft\s+class\s+record)\b/i;

export function parseRecordBookIntent(text: string): RecordBookIntent | undefined {
  if (!RECORD_BOOK_INTENT.test(text)) return undefined;
  const lower = text.toLowerCase();

  if (/\bpvp\s+(?:win\s+)?streak\b/.test(lower)) return { category: "streaks", recordKeyHint: "streak_pvp_wins" };
  if (/\branked\s+(?:win\s+)?streak\b/.test(lower)) return { category: "streaks", recordKeyHint: "streak_ranked_wins" };
  if (/\bhome\s+(?:win\s+)?streak\b/.test(lower)) return { category: "streaks", recordKeyHint: "streak_home_wins" };
  if (/\b(?:overall\s+)?win\s+streak\b|\bstreak/.test(lower)) return { category: "streaks" };

  if (/\bpeak\s+elo\b|\belo\s+record\b/.test(lower)) return { category: "elo", recordKeyHint: "elo_peak" };
  if (/\bh2h\b|head[-\s]to[-\s]head/.test(lower)) return { category: "h2h" };
  if (/\bupset|margin|mov\b|blowout/.test(lower)) return { category: "upsets_margins" };
  if (/\bsingle[-\s]?game\b/.test(lower)) return { category: "single_game" };
  if (/\bsingle[-\s]?season\b/.test(lower)) return { category: "single_season" };
  if (/\bcareer\b/.test(lower)) return { category: "career" };
  if (/\bheisman|championship|natty|all[-\s]?american/.test(lower)) return { category: "championships_awards" };
  if (/\brecruit|draft\b/.test(lower)) return { category: "recruiting_draft" };

  return {};
}

function formatChatRecordLine(
  r: LeagueRecordRow,
  byMember: ReadonlyMap<number, string>,
  byTeam: ReadonlyMap<number, string>,
): string {
  const displayName =
    (r.holderMemberUserId !== undefined ? byMember.get(r.holderMemberUserId) : undefined) ??
    (r.holderTeamKey !== undefined ? byTeam.get(r.holderTeamKey) : undefined);
  const coach = resolveCoachDisplayName({ displayName, userName: r.holderUserName });
  const holder = r.holderPlayerName
    ? r.holderPlayerName + " (" + coach + (r.holderTeamName ? ", " + r.holderTeamName : "") + ")"
    : coach + (r.holderTeamName ? " (" + r.holderTeamName + ")" : "");
  return (
    "• **" +
    r.displayLabel +
    ":** **" +
    r.displayValue +
    "** by " +
    holder +
    " (Season " +
    r.season +
    ", " +
    r.weekLabel +
    ")"
  );
}

export async function handleRecordBookRequest(
  message: Message<true>,
  text: string,
  links: readonly DynastyMemberLink[],
): Promise<{ content: string } | undefined> {
  const intent = parseRecordBookIntent(text);
  if (!intent) return undefined;

  const allowedMentions: { parse: []; repliedUser: boolean } = {
    parse: [],
    repliedUser: false,
  };

  try {
    const snapshot = await getDynastyStatusSnapshot({ cacheMaxAgeMs: 60_000 });
    const leagueId = snapshot.response.league_id;
    const resolvedLinks =
      links.length > 0
        ? links
        : await getDynastyMemberLinkStore().listForLeague(leagueId).catch(() => []);
    const byMember = buildCoachDisplayNameMap(resolvedLinks);
    const byTeam = buildCoachDisplayNameByTeamKey(resolvedLinks);

    const store = getRecordBookStore();
    let records = filterActiveRecords(await store.listRecords(leagueId, intent.category));

    if (intent.recordKeyHint) {
      const exact = records.find((r) => r.recordKey === intent.recordKeyHint);
      if (exact) records = [exact];
    }

    if (records.length === 0) {
      const content = intent.category
        ? "No Chaos Dynasty records are on the books in **" +
          RECORD_CATEGORY_LABELS[intent.category] +
          "** yet. Tap below to open the full Record Book."
        : "No Chaos Dynasty records are on the books yet. They populate automatically as games and seasons sync.";
      await message.reply({
        content,
        components: [buildRecordBookOpenButtonRow()],
        allowedMentions,
      });
      return { content };
    }

    const header = intent.category
      ? "**Chaos Dynasty Record Book: " + RECORD_CATEGORY_LABELS[intent.category] + "**"
      : "**Chaos Dynasty Record Book Highlights**";
    const lines = records.slice(0, 8).map((r) => formatChatRecordLine(r, byMember, byTeam));
    const more = records.length > 8 ? "\n...and " + (records.length - 8) + " more in the Record Book." : "";
    const content = header + "\n" + lines.join("\n") + more;

    await message.reply({
      content: content.slice(0, 1900),
      components: [buildRecordBookOpenButtonRow()],
      allowedMentions,
    });
    return { content };
  } catch (error) {
    logError("Failed to answer Record Book mention request", error);
    const content = "I couldn't load the Chaos Dynasty Record Book right now. Please try again in a moment.";
    await message.reply({ content, allowedMentions });
    return { content };
  }
}
