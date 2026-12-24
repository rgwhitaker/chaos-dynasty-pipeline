import crypto from "node:crypto";
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  type ButtonInteraction,
  type Client,
  type GuildMember,
  type Message,
  type MessageEditOptions,
} from "discord.js";
import { getLeagueConfig } from "@/bot/config";
import {
  resolveEffectiveDeadline,
  type EffectiveDeadline,
} from "@/bot/effectiveDeadline";
import { logBot, logError } from "@/bot/logger";
import {
  hasCommissionerRole,
  type CommissionerCheckableMember,
} from "@/bot/permissions";
import { updateStatusDashboard } from "@/bot/statusDashboard";
import { getDynastyAdvanceStore } from "@/bot/store/dynastyAdvanceStore";
import { getReadyStore, type ReadyStore } from "@/bot/store/readyStore";
import { formatEasternDeadline } from "@/bot/ui/weekAdvanceCard";
import { formatDeadline } from "@/bot/ui/weekDeadline";
import type { LeagueConfig, WeekState } from "@/lib/types";
import { getWeekByIndex, getWeekName } from "@/lib/weekSchedule";

/* Display only: schedule index 0 shows the granular label "Preseason Setup". */
function displayWeekName(index: number): string {
  return index === 0 ? "Preseason Setup" : getWeekName(index);
}

export const COMM_OVERRIDE_PREFIX = "comm-override:";
export const PROPOSAL_TTL_MS = 5 * 60 * 1000;

export type OverrideMutation =
  | { kind: "pause"; reason?: string; quietly?: boolean }
  | {
      kind: "reset";
      resetHours?: number;
      deadlineIso?: string;
      resolvedDeadlineIso: string;
      reason?: string;
      quietly?: boolean;
    }
  | { kind: "week"; weekIndex: number; reason?: string; quietly?: boolean }
  | {
      kind: "deadline";
      deadlineIso: string;
      reason?: string;
      quietly?: boolean;
    }
  | {
      kind: "week+deadline";
      weekIndex: number;
      deadlineIso: string;
      reason?: string;
      quietly?: boolean;
    }
  | { kind: "clear"; reason?: string; quietly?: boolean };

export interface ProposalStateSnapshot {
  apiPeriodKey?: string;
  weekNumber: number;
  overridePaused: boolean;
  effectiveDeadlineIso?: string;
}

export interface PendingOverride {
  token: string;
  requesterId: string;
  channelId: string;
  messageId?: string;
  mutation: OverrideMutation;
  snapshot: ProposalStateSnapshot;
  createdAt: number;
  disableMessage?: () => Promise<void>;
}

const pendingProposals = new Map<string, PendingOverride>();

export function generateProposalToken(): string {
  return crypto.randomBytes(9).toString("base64url").slice(0, 12);
}

export function sweepExpiredProposals(nowMs: number = Date.now()): void {
  for (const [token, proposal] of pendingProposals.entries()) {
    if (nowMs - proposal.createdAt > PROPOSAL_TTL_MS) {
      pendingProposals.delete(token);
    }
  }
}

export function clearPendingProposalsForTesting(): void {
  pendingProposals.clear();
}

export function getPendingProposal(token: string): PendingOverride | undefined {
  return pendingProposals.get(token);
}

export async function registerPendingProposal(
  proposal: Omit<PendingOverride, "token" | "createdAt"> & {
    token?: string;
    createdAt?: number;
  },
): Promise<PendingOverride> {
  const nowMs = proposal.createdAt ?? Date.now();
  sweepExpiredProposals(nowMs);

  // Replace any existing pending proposal from the same commissioner (§6.2).
  for (const [existingToken, existing] of pendingProposals.entries()) {
    if (existing.requesterId === proposal.requesterId) {
      pendingProposals.delete(existingToken);
      if (existing.disableMessage) {
        await existing.disableMessage().catch(() => {});
      }
    }
  }

  const full: PendingOverride = {
    ...proposal,
    token: proposal.token ?? generateProposalToken(),
    createdAt: nowMs,
  };
  pendingProposals.set(full.token, full);
  return full;
}

export function parseLeagueIdFromPeriodKey(periodKey?: string): number | undefined {
  if (!periodKey) return undefined;
  const first = periodKey.split(":")[0];
  if (!/^\d+$/.test(first)) return undefined;
  const id = Number(first);
  return Number.isSafeInteger(id) ? id : undefined;
}

export function buildStateSnapshot(
  week: WeekState,
  effective: EffectiveDeadline,
): ProposalStateSnapshot {
  return {
    apiPeriodKey: week.apiPeriodKey,
    weekNumber: week.weekNumber,
    overridePaused: Boolean(week.overridePaused),
    effectiveDeadlineIso: effective.kind === "deadline" ? effective.iso : undefined,
  };
}

function isStateStale(
  expected: ProposalStateSnapshot,
  actual: ProposalStateSnapshot,
): boolean {
  return (
    expected.apiPeriodKey !== actual.apiPeriodKey ||
    expected.weekNumber !== actual.weekNumber ||
    expected.overridePaused !== actual.overridePaused ||
    expected.effectiveDeadlineIso !== actual.effectiveDeadlineIso
  );
}

function formatDeadlineSummary(effective: EffectiveDeadline): string {
  if (effective.kind === "paused") {
    return "DEADLINE PAUSED (clock held by commissioner)";
  }
  if (effective.kind === "deadline") {
    return formatEasternDeadline(effective.iso) ?? formatDeadline(effective.iso) ?? effective.iso;
  }
  return "Not set";
}

function formatIsoEastern(iso: string): string {
  return formatEasternDeadline(iso) ?? formatDeadline(iso) ?? iso;
}

export function buildConfirmationButtons(
  token: string,
  disabled = false,
): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`${COMM_OVERRIDE_PREFIX}apply:${token}`)
      .setLabel("✅ Apply Override")
      .setStyle(ButtonStyle.Success)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId(`${COMM_OVERRIDE_PREFIX}cancel:${token}`)
      .setLabel("❌ Cancel")
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled),
  );
}

export function buildUndoButton(
  auditId: number,
  disabled = false,
): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`${COMM_OVERRIDE_PREFIX}undo:${auditId}`)
      .setLabel("↩️ Undo")
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled),
  );
}

export function buildProposalEmbed(
  week: WeekState,
  effective: EffectiveDeadline,
  mutation: OverrideMutation,
  now: Date = new Date(),
): EmbedBuilder {
  const lines: string[] = [];
  const currentWeekName = displayWeekName(week.weekNumber);

  if (mutation.kind === "week" || mutation.kind === "week+deadline") {
    const nextWeekName = displayWeekName(mutation.weekIndex);
    lines.push(`**Week:** ${currentWeekName} → **${nextWeekName}**`);
  } else if (mutation.kind === "clear" && week.overrideWeekSet && week.overridePrevWeek !== undefined) {
    lines.push(`**Week:** ${currentWeekName} → **${displayWeekName(week.overridePrevWeek)}** (restored)`);
  } else {
    lines.push(`**Week:** ${currentWeekName} *(unchanged)*`);
  }

  const currentDeadlineLabel = formatDeadlineSummary(effective);
  if (mutation.kind === "pause") {
    lines.push(`**Deadline:** ${currentDeadlineLabel}`);
    lines.push("→ **DEADLINE PAUSED** (clock held by commissioner)");
    lines.push("**Reminders:** deadline warnings and overdue pings are suppressed while paused.");
  } else if (mutation.kind === "reset") {
    const durationHrs = Math.round((Date.parse(mutation.resolvedDeadlineIso) - now.getTime()) / (60 * 60 * 1000));
    const windowLabel = durationHrs > 36 ? "12h warning" : "6h warning";
    lines.push(`**Deadline:** ${currentDeadlineLabel}`);
    lines.push(`→ **${formatIsoEastern(mutation.resolvedDeadlineIso)}** (clock restarts now, ~${Math.max(1, durationHrs)}h)`);
    lines.push(`**Reminders:** ${windowLabel}, then overdue, recalculated from the new clock.`);
  } else if (mutation.kind === "deadline" || mutation.kind === "week+deadline") {
    lines.push(`**Deadline:** ${currentDeadlineLabel}`);
    lines.push(`→ **${formatIsoEastern(mutation.deadlineIso)}** (set by commissioner)`);
    lines.push("**Reminders:** recalculated against the commissioner deadline.");
  } else if (mutation.kind === "clear") {
    const restoredIso = week.overridePrevDeadline;
    const restoredText = restoredIso ? formatIsoEastern(restoredIso) : "API sync default";
    lines.push(`**Deadline:** ${currentDeadlineLabel}`);
    lines.push(`→ **${restoredText}** (restored to API sync)`);
    if (restoredIso && Date.parse(restoredIso) <= now.getTime()) {
      const unix = Math.floor(Date.parse(restoredIso) / 1000);
      lines.push(`⚠️ Clearing returns to <t:${unix}:F>, which has already passed.`);
    }
  } else if (mutation.kind === "week") {
    lines.push(`**Deadline:** ${currentDeadlineLabel} *(unchanged)*`);
  }

  if ("reason" in mutation && mutation.reason) {
    lines.push(`**Reason:** ${mutation.reason}`);
  }
  if (mutation.kind !== "clear") {
    lines.push("**Ends:** automatically when the game advances to the next period.");
  }

  return new EmbedBuilder()
    .setTitle("Commissioner Override: please confirm")
    .setColor(0xd9b765)
    .setDescription(lines.join("\n"));
}

export function buildPublicNotice(
  after: WeekState,
  mutation: OverrideMutation,
): string {
  const weekName = displayWeekName(after.weekNumber);
  if (mutation.kind === "pause") {
    return `Commissioner update: the **${weekName}** advance clock is paused until further notice.`;
  }
  if (mutation.kind === "clear") {
    const deadlineText = after.deadline ? formatDeadline(after.deadline) : undefined;
    return deadlineText
      ? `Commissioner update: overrides cleared. **${weekName}** is back on API sync (ends ${deadlineText}).`
      : `Commissioner update: overrides cleared. **${weekName}** is back on API sync.`;
  }
  if (mutation.kind === "week") {
    return `Commissioner update: the current week is now **${weekName}**.`;
  }
  const deadlineText = after.deadline ? formatDeadline(after.deadline) : undefined;
  if (deadlineText) {
    return `Commissioner update: **${weekName}** now ends ${deadlineText}.`;
  }
  return `Commissioner update: **${weekName}** schedule updated by commissioner.`;
}

export interface OverrideButtonDeps {
  readyStore?: ReadyStore;
  advanceStore?: ReturnType<typeof getDynastyAdvanceStore>;
  getLeagueConfig?: () => Pick<LeagueConfig, "commissionerRoleId">;
  updateStatusDashboard?: (client: Client) => Promise<void>;
  now?: () => Date;
}

async function resolveInteractionMember(
  interaction: ButtonInteraction,
): Promise<CommissionerCheckableMember> {
  if (interaction.member) {
    const roles = interaction.member.roles;
    if (
      roles &&
      (Array.isArray(roles) || ("cache" in roles && roles.cache))
    ) {
      return interaction.member;
    }
  }
  if (interaction.guild) {
    try {
      const fetched: GuildMember = await interaction.guild.members.fetch(interaction.user.id);
      return fetched;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

async function computeCurrentEffective(
  week: WeekState,
  advanceStore: ReturnType<typeof getDynastyAdvanceStore>,
): Promise<EffectiveDeadline> {
  const leagueId = parseLeagueIdFromPeriodKey(week.apiPeriodKey);
  let earlyDeadline: string | undefined;
  let earlyAnnounced = false;
  if (leagueId !== undefined && week.apiPeriodKey && week.isGameWeek) {
    earlyAnnounced = await advanceStore.notificationSent(leagueId, week.apiPeriodKey, "announcement");
    if (earlyAnnounced) {
      earlyDeadline = await advanceStore.getDeadline(leagueId, week.apiPeriodKey);
    }
  }
  return resolveEffectiveDeadline({ week, earlyDeadline, earlyAnnounced });
}

export async function handleCommissionerOverrideButton(
  interaction: ButtonInteraction,
  deps: OverrideButtonDeps = {},
): Promise<boolean> {
  if (!interaction.customId.startsWith(COMM_OVERRIDE_PREFIX)) {
    return false;
  }

  const parts = interaction.customId.slice(COMM_OVERRIDE_PREFIX.length).split(":");
  const action = parts[0];
  const arg = parts[1];
  if (!action || !arg) {
    return false;
  }

  const config = (deps.getLeagueConfig ?? getLeagueConfig)();
  const member = await resolveInteractionMember(interaction);
  if (!hasCommissionerRole(member, config)) {
    await interaction.reply({
      content: "Only a commissioner can apply overrides.",
      flags: MessageFlags.Ephemeral,
      allowedMentions: { parse: [] },
    });
    return true;
  }

  const readyStore = deps.readyStore ?? getReadyStore();
  const advanceStore = deps.advanceStore ?? getDynastyAdvanceStore();
  const refreshDashboard = deps.updateStatusDashboard ?? updateStatusDashboard;
  const now = (deps.now ?? (() => new Date()))();

  if (action === "cancel") {
    const proposal = pendingProposals.get(arg);
    if (!proposal || now.getTime() - proposal.createdAt > PROPOSAL_TTL_MS) {
      pendingProposals.delete(arg);
      await interaction.reply({
        content: "This proposal expired. Please ask again.",
        flags: MessageFlags.Ephemeral,
        allowedMentions: { parse: [] },
      });
      return true;
    }
    pendingProposals.delete(arg);
    await interaction.update({
      content: "Override cancelled. Nothing changed.",
      embeds: [],
      components: [],
      allowedMentions: { parse: [] },
    });
    return true;
  }

  if (action === "undo") {
    const auditId = Number(arg);
    if (!Number.isSafeInteger(auditId) || auditId <= 0) {
      await interaction.reply({
        content: "Invalid undo reference. Use `clear override` instead.",
        flags: MessageFlags.Ephemeral,
        allowedMentions: { parse: [] },
      });
      return true;
    }
    try {
      const restored = await readyStore.undoCommissionerOverride(auditId, interaction.user.id, now);
      logBot(
        `Commissioner override undone by ${interaction.user.id} (audit #${auditId}) -> week=${restored.weekName}, paused=${Boolean(restored.overridePaused)}, deadline=${restored.deadline ?? "none"}`,
      );
      await refreshDashboard(interaction.client).catch((err) =>
        logError("Failed to refresh #week-advances after override undo", err),
      );
      await interaction.update({
        content: `↩️ Override undone. Restored **${displayWeekName(restored.weekNumber)}** (${restored.overridePaused ? "DEADLINE PAUSED" : restored.deadline ? formatIsoEastern(restored.deadline) : "no deadline"}).`,
        embeds: [],
        components: [],
        allowedMentions: { parse: [] },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not undo this override.";
      await interaction.reply({
        content: `${message} You can use \`clear override\` if needed.`,
        flags: MessageFlags.Ephemeral,
        allowedMentions: { parse: [] },
      });
    }
    return true;
  }

  if (action !== "apply") {
    return false;
  }

  sweepExpiredProposals(now.getTime());
  const proposal = pendingProposals.get(arg);
  if (!proposal || now.getTime() - proposal.createdAt > PROPOSAL_TTL_MS) {
    pendingProposals.delete(arg);
    await interaction.reply({
      content: "This proposal expired. Please ask again.",
      flags: MessageFlags.Ephemeral,
      allowedMentions: { parse: [] },
    });
    return true;
  }

  // Re-read current state and enforce stale guard (§2.5).
  let currentWeek: WeekState;
  let currentEffective: EffectiveDeadline;
  try {
    currentWeek = await readyStore.getWeekState();
    currentEffective = await computeCurrentEffective(currentWeek, advanceStore);
  } catch (error) {
    logError("Failed to load state before applying commissioner override", error);
    await interaction.reply({
      content: "I couldn't save the override. Nothing changed.",
      flags: MessageFlags.Ephemeral,
      allowedMentions: { parse: [] },
    });
    return true;
  }

  const currentSnapshot = buildStateSnapshot(currentWeek, currentEffective);
  if (isStateStale(proposal.snapshot, currentSnapshot)) {
    pendingProposals.delete(arg);
    await interaction.update({
      content: "The week changed since this proposal. Please ask again.",
      embeds: [],
      components: [buildConfirmationButtons(arg, true)],
      allowedMentions: { parse: [] },
    });
    return true;
  }

  pendingProposals.delete(arg);

  let beforeState: WeekState = currentWeek;
  let afterState: WeekState;
  let auditId: number | undefined;
  try {
    const m = proposal.mutation;
    if (m.kind === "clear") {
      afterState = await readyStore.clearCommissionerOverride(interaction.user.id);
    } else if (m.kind === "pause") {
      const res = await readyStore.applyCommissionerOverride({
        actorDiscordId: interaction.user.id,
        pause: true,
        reason: m.reason,
        now,
      });
      beforeState = res.before;
      afterState = res.after;
      auditId = res.auditId;
    } else if (m.kind === "reset") {
      const res = await readyStore.applyCommissionerOverride({
        actorDiscordId: interaction.user.id,
        resetClock: m.deadlineIso
          ? { deadline: m.deadlineIso }
          : { hours: m.resetHours },
        reason: m.reason,
        now,
      });
      beforeState = res.before;
      afterState = res.after;
      auditId = res.auditId;
    } else if (m.kind === "week") {
      const res = await readyStore.applyCommissionerOverride({
        actorDiscordId: interaction.user.id,
        weekIndex: m.weekIndex,
        reason: m.reason,
        now,
      });
      beforeState = res.before;
      afterState = res.after;
      auditId = res.auditId;
    } else if (m.kind === "deadline") {
      const res = await readyStore.applyCommissionerOverride({
        actorDiscordId: interaction.user.id,
        deadline: m.deadlineIso,
        reason: m.reason,
        now,
      });
      beforeState = res.before;
      afterState = res.after;
      auditId = res.auditId;
    } else {
      const res = await readyStore.applyCommissionerOverride({
        actorDiscordId: interaction.user.id,
        weekIndex: m.weekIndex,
        deadline: m.deadlineIso,
        reason: m.reason,
        now,
      });
      beforeState = res.before;
      afterState = res.after;
      auditId = res.auditId;
    }
  } catch (error) {
    logError("Failed to apply commissioner override", error);
    await interaction.reply({
      content: "I couldn't save the override. Nothing changed.",
      flags: MessageFlags.Ephemeral,
      allowedMentions: { parse: [] },
    });
    return true;
  }

  // Reminder dedupe reset (§5.3).
  const leagueId = parseLeagueIdFromPeriodKey(afterState.apiPeriodKey);
  if (leagueId !== undefined && afterState.apiPeriodKey && advanceStore.resetDeadlineNotifications) {
    const weekChanged = afterState.weekNumber !== beforeState.weekNumber;
    const beforeMs = beforeState.deadline ? Date.parse(beforeState.deadline) : Number.NaN;
    const afterMs = afterState.deadline ? Date.parse(afterState.deadline) : Number.NaN;
    const unpausedOrReset =
      proposal.mutation.kind === "reset" ||
      (Boolean(beforeState.overridePaused) && !afterState.overridePaused);
    const movedLater =
      Number.isFinite(afterMs) && (!Number.isFinite(beforeMs) || afterMs > beforeMs);

    if (unpausedOrReset || movedLater || weekChanged) {
      await advanceStore
        .resetDeadlineNotifications(leagueId, afterState.apiPeriodKey, {
          includeAllReady: weekChanged,
        })
        .catch((err) => logError("Failed to reset stale deadline notifications", err));
    }
  }

  logBot(
    `Commissioner override applied by ${interaction.user.id} (${proposal.mutation.kind}): ` +
      `week ${beforeState.weekName} -> ${afterState.weekName}, ` +
      `paused ${Boolean(beforeState.overridePaused)} -> ${Boolean(afterState.overridePaused)}, ` +
      `deadline ${beforeState.deadline ?? "none"} -> ${afterState.deadline ?? "none"}`,
  );

  await refreshDashboard(interaction.client).catch((err) =>
    logError("Failed to refresh #week-advances after commissioner override", err),
  );

  const summaryLines = [
    `✅ **Commissioner override applied** for **${displayWeekName(afterState.weekNumber)}**.`,
    afterState.overridePaused
      ? "**Deadline:** DEADLINE PAUSED (clock held by commissioner)"
      : afterState.deadline
        ? `**Deadline:** ${formatIsoEastern(afterState.deadline)}`
        : "**Deadline:** Not set",
    "The existing #lobby week card still shows the old deadline. #week-advances is up to date.",
  ];

  await interaction.update({
    content: summaryLines.join("\n"),
    embeds: [],
    components: auditId ? [buildUndoButton(auditId)] : [],
    allowedMentions: { parse: [] },
  });

  // Post one ping-free public notice in the same channel unless quietly requested (§2.5).
  if (!proposal.mutation.quietly && interaction.channel && "send" in interaction.channel) {
    const sendable = interaction.channel as { send: (opts: { content: string; allowedMentions: { parse: [] } }) => Promise<unknown> };
    await sendable
      .send({
        content: buildPublicNotice(afterState, proposal.mutation),
        allowedMentions: { parse: [] },
      })
      .catch((err) => logError("Failed to post commissioner override public notice", err));
  }

  return true;
}

export function attachDisableHelper(
  proposal: PendingOverride,
  sentMessage: Pick<Message, "id" | "edit">,
  token: string,
): void {
  proposal.messageId = sentMessage.id;
  proposal.disableMessage = async () => {
    const editOpts: MessageEditOptions = {
      components: [buildConfirmationButtons(token, true)],
      allowedMentions: { parse: [] },
    };
    await sentMessage.edit(editOpts);
  };
}

export function resolveResetPreviewDeadline(
  weekNumber: number,
  resetHours?: number,
  deadlineIso?: string,
  now: Date = new Date(),
): string {
  if (deadlineIso) return deadlineIso;
  const def = getWeekByIndex(weekNumber);
  const hours = resetHours ?? def?.defaultDurationHours ?? 24;
  return new Date(now.getTime() + hours * 60 * 60 * 1000).toISOString();
}
