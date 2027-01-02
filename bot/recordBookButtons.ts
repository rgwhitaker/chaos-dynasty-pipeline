import { filterActiveRecords } from "@/lib/records/types";
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  StringSelectMenuBuilder,
  type ButtonInteraction,
  type StringSelectMenuInteraction,
} from "discord.js";
import { getDynastyStatusSnapshot } from "@/bot/dynastyStatus";
import { logError } from "@/bot/logger";
import { getDynastyMemberLinkStore, type DynastyMemberLink } from "@/bot/store/dynastyMemberLinks";
import { getRecordBookStore } from "@/bot/store/recordBookStore";
import { siteUrl } from "@/lib/website/siteLinks";
import {
  buildCoachDisplayNameByTeamKey,
  buildCoachDisplayNameMap,
  resolveCoachDisplayName,
} from "@/lib/dynasty/coachName";
import {
  getRecordDefinition,
  RECORD_CATEGORIES,
  RECORD_CATEGORY_LABELS,
  type LeagueRecordEventRow,
  type LeagueRecordRow,
  type RecordCategory,
} from "@/lib/records/types";

const PREFIX = "record-book:";
const PAGE_SIZE = 8;
const GOLD_COLOR = 0xf59e0b;

function isRecordCategory(value: string): value is RecordCategory {
  return (RECORD_CATEGORIES as readonly string[]).includes(value);
}

export function buildRecordAlertActionRow(category: RecordCategory): ActionRowBuilder<ButtonBuilder> {
  const categoryLabel = RECORD_CATEGORY_LABELS[category] ?? "Records";
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId("record-book:open")
      .setLabel("Open Record Book")
      .setEmoji("📖")
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId("record-book:cat:" + category)
      .setLabel("View " + categoryLabel)
      .setEmoji("🏆")
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setLabel("Web Record Book")
      .setStyle(ButtonStyle.Link)
      .setURL(siteUrl("/records")),
  );
}

export function buildRecordBookOpenButtonRow(): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId("record-book:open")
      .setLabel("Open Record Book")
      .setEmoji("📖")
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setLabel("Web Record Book")
      .setStyle(ButtonStyle.Link)
      .setURL(siteUrl("/records")),
  );
}

function buildCategorySelectRow(selected?: RecordCategory): ActionRowBuilder<StringSelectMenuBuilder> {
  const menu = new StringSelectMenuBuilder()
    .setCustomId("record-book:select")
    .setPlaceholder("Jump to a record category")
    .addOptions(
      RECORD_CATEGORIES.map((cat) => ({
        label: RECORD_CATEGORY_LABELS[cat],
        value: cat,
        default: cat === selected,
      })),
    );
  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu);
}

function buildPaginationRow(
  category: RecordCategory,
  page: number,
  totalPages: number,
): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId("record-book:open")
      .setLabel("Highlights")
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId("record-book:page:" + category + ":" + Math.max(0, page - 1) + ":prev")
      .setLabel("Previous")
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(page <= 0),
    new ButtonBuilder()
      .setCustomId("record-book:page:" + category + ":" + Math.min(totalPages - 1, page + 1) + ":next")
      .setLabel("Next")
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(page >= totalPages - 1),
  );
}

function resolveName(
  memberUserId: number | undefined,
  teamKey: number | undefined,
  userName: string | undefined,
  byMember: ReadonlyMap<number, string>,
  byTeam: ReadonlyMap<number, string>,
): string {
  const displayName =
    (memberUserId !== undefined ? byMember.get(memberUserId) : undefined) ??
    (teamKey !== undefined ? byTeam.get(teamKey) : undefined);
  return resolveCoachDisplayName({ displayName, userName });
}

function formatRecordEntry(
  record: LeagueRecordRow,
  byMember: ReadonlyMap<number, string>,
  byTeam: ReadonlyMap<number, string>,
): string {
  const coach = resolveName(
    record.holderMemberUserId,
    record.holderTeamKey,
    record.holderUserName,
    byMember,
    byTeam,
  );
  const who = record.holderPlayerName
    ? record.holderPlayerName +
      (record.holderPosition ? " (" + record.holderPosition + ")" : "") +
      " · " +
      coach +
      (record.holderTeamName ? ", " + record.holderTeamName : "")
    : coach + (record.holderTeamName ? " · " + record.holderTeamName : "");

  const prev = record.brokenFromDisplayValue
    ? "\nPrev: " +
      record.brokenFromDisplayValue +
      (record.brokenFromUserName || record.brokenFromMemberUserId
        ? " (" +
          resolveName(
            record.brokenFromMemberUserId,
            undefined,
            record.brokenFromUserName,
            byMember,
            byTeam,
          ) +
          ")"
        : "")
    : "";

  return (
    "**" +
    record.displayLabel +
    ":** **" +
    record.displayValue +
    "**\n" +
    who +
    " (Season " +
    record.season +
    ", " +
    record.weekLabel +
    ")" +
    prev
  );
}

function buildHighlightsEmbed(
  records: readonly LeagueRecordRow[],
  recentEvents: readonly LeagueRecordEventRow[],
  byMember: ReadonlyMap<number, string>,
  byTeam: ReadonlyMap<number, string>,
): EmbedBuilder {
  const embed = new EmbedBuilder()
    .setColor(GOLD_COLOR)
    .setTitle("Chaos Dynasty Record Book")
    .setDescription(
      records.length === 0
        ? "No league records have been established yet. Records populate automatically as games, recruiting classes, and awards sync."
        : "Tracking " +
          records.length +
          " all-time Chaos Dynasty marks across 9 categories. Use the menu below to browse any category.",
    );

  if (recentEvents.length > 0) {
    const lines = recentEvents.slice(0, 6).map((evt) => {
      const def = getRecordDefinition(evt.recordKey);
      const label = def?.displayLabel ?? evt.recordKey;
      const coach = resolveName(
        evt.holderMemberUserId,
        evt.holderTeamKey,
        evt.holderUserName,
        byMember,
        byTeam,
      );
      const verb =
        evt.eventKind === "broken"
          ? "broke"
          : evt.eventKind === "extended"
            ? "extended"
            : evt.eventKind === "tied"
              ? "tied"
              : "set";
      return (
        "• **" +
        coach +
        "** " +
        verb +
        " **" +
        label +
        "**: " +
        evt.newDisplayValue +
        " (Season " +
        evt.season +
        ", " +
        evt.weekLabel +
        ")"
      );
    });
    embed.addFields({ name: "Recent Record Breaks", value: lines.join("\n").slice(0, 1024) });
  }

  const headlineRecords = records
    .filter((r) => (getRecordDefinition(r.recordKey)?.priorityTier ?? 3) === 1)
    .slice(0, 5);
  if (headlineRecords.length > 0) {
    embed.addFields({
      name: "Headline Benchmarks",
      value: headlineRecords
        .map((r) => formatRecordEntry(r, byMember, byTeam))
        .join("\n\n")
        .slice(0, 1024),
    });
  }

  embed.setFooter({ text: "Chaos Dynasty Record Book" });
  return embed;
}

function buildCategoryEmbed(
  category: RecordCategory,
  records: readonly LeagueRecordRow[],
  page: number,
  byMember: ReadonlyMap<number, string>,
  byTeam: ReadonlyMap<number, string>,
): { embed: EmbedBuilder; totalPages: number } {
  const totalPages = Math.max(1, Math.ceil(records.length / PAGE_SIZE));
  const safePage = Math.min(Math.max(0, page), totalPages - 1);
  const slice = records.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  const label = RECORD_CATEGORY_LABELS[category];
  const embed = new EmbedBuilder()
    .setColor(GOLD_COLOR)
    .setTitle("Record Book: " + label)
    .setDescription(
      slice.length === 0
        ? "No records recorded in " + label + " yet."
        : slice.map((r) => formatRecordEntry(r, byMember, byTeam)).join("\n\n").slice(0, 4000),
    )
    .setFooter({
      text: "Page " + (safePage + 1) + " of " + totalPages + " · " + records.length + " record" + (records.length === 1 ? "" : "s"),
    });

  return { embed, totalPages };
}

async function loadLeagueContext(): Promise<{
  leagueId: number;
  links: DynastyMemberLink[];
} | undefined> {
  try {
    const snapshot = await getDynastyStatusSnapshot({ cacheMaxAgeMs: 60_000 });
    return { leagueId: snapshot.response.league_id, links: snapshot.links };
  } catch {
    return undefined;
  }
}

async function renderBrowserPayload(
  mode: { kind: "highlights" } | { kind: "category"; category: RecordCategory; page: number },
) {
  const ctx = await loadLeagueContext();
  if (!ctx) {
    return {
      content: "The Dynasty API is currently unavailable, so I cannot open the Record Book right now.",
      embeds: [],
      components: [],
    };
  }

  let links = ctx.links;
  if (links.length === 0) {
    links = await getDynastyMemberLinkStore().listForLeague(ctx.leagueId).catch(() => []);
  }
  const byMember = buildCoachDisplayNameMap(links);
  const byTeam = buildCoachDisplayNameByTeamKey(links);
  const store = getRecordBookStore();

  if (mode.kind === "highlights") {
    const [records, recentEvents] = await Promise.all([
      store.listRecords(ctx.leagueId).then(filterActiveRecords),
      store.listRecentEvents(ctx.leagueId, 8).then(filterActiveRecords),
    ]);
    const embed = buildHighlightsEmbed(records, recentEvents, byMember, byTeam);
    return {
      embeds: [embed],
      components: [buildCategorySelectRow()],
    };
  }

  const records = filterActiveRecords(await store.listRecords(ctx.leagueId, mode.category));
  const { embed, totalPages } = buildCategoryEmbed(mode.category, records, mode.page, byMember, byTeam);
  return {
    embeds: [embed],
    components: [
      buildCategorySelectRow(mode.category),
      buildPaginationRow(mode.category, mode.page, totalPages),
    ],
  };
}

export async function handleRecordBookButton(interaction: ButtonInteraction): Promise<boolean> {
  const customId = interaction.customId;
  if (!customId.startsWith(PREFIX)) return false;

  const isUpdateFromBrowser = interaction.message.flags.has(MessageFlags.Ephemeral);

  try {
    let payload;
    if (customId === "record-book:open") {
      payload = await renderBrowserPayload({ kind: "highlights" });
    } else if (customId.startsWith("record-book:cat:")) {
      const cat = customId.slice("record-book:cat:".length);
      if (!isRecordCategory(cat)) return true;
      payload = await renderBrowserPayload({ kind: "category", category: cat, page: 0 });
    } else if (customId.startsWith("record-book:page:")) {
      const rest = customId.slice("record-book:page:".length).split(":");
      const cat = rest[0] ?? "";
      // Trailing direction (prev or next) keeps the two buttons unique on single page views.
      const page = Number.parseInt(rest[1] ?? "0", 10);
      if (!isRecordCategory(cat) || !Number.isFinite(page)) return true;
      payload = await renderBrowserPayload({ kind: "category", category: cat, page: Math.max(0, page) });
    } else {
      return false;
    }

    if (isUpdateFromBrowser) {
      await interaction.update(payload);
    } else {
      await interaction.reply({ ...payload, flags: MessageFlags.Ephemeral });
    }
  } catch (error) {
    logError("Record Book button interaction failed", error);
    if (!interaction.replied && !interaction.deferred) {
      await interaction.reply({
        content: "Could not load the Record Book right now. Please try again shortly.",
        flags: MessageFlags.Ephemeral,
      });
    }
  }
  return true;
}

export async function handleRecordBookSelectMenu(
  interaction: StringSelectMenuInteraction,
): Promise<boolean> {
  if (interaction.customId !== "record-book:select") return false;
  const selected = interaction.values[0] ?? "";
  if (!isRecordCategory(selected)) return true;

  try {
    const payload = await renderBrowserPayload({
      kind: "category",
      category: selected,
      page: 0,
    });
    await interaction.update(payload);
  } catch (error) {
    logError("Record Book select menu interaction failed", error);
    if (!interaction.replied && !interaction.deferred) {
      await interaction.reply({
        content: "Could not load that Record Book category right now.",
        flags: MessageFlags.Ephemeral,
      });
    }
  }
  return true;
}
