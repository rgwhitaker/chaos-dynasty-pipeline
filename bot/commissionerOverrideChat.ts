import type { GuildMember, Message } from "discord.js";
import {
  attachDisableHelper,
  buildConfirmationButtons,
  buildProposalEmbed,
  buildStateSnapshot,
  parseLeagueIdFromPeriodKey,
  registerPendingProposal,
  resolveResetPreviewDeadline,
  type OverrideMutation,
} from "@/bot/commissionerOverrideButtons";
import {
  matchesCommissionerOverrideIntent,
  parseCommissionerOverride,
  parseGrokOverrideJson,
  resolveDeadlineFromSpec,
  type ParsedCommissionerOverride,
} from "@/bot/commissionerOverrideParser";
import { getLeagueConfig } from "@/bot/config";
import { releaseHeldGateByCommissioner } from "@/bot/syncGate";
import { getDynastyStatusSnapshot } from "@/bot/dynastyStatus";
import { resolveEffectiveDeadline } from "@/bot/effectiveDeadline";
import { logError } from "@/bot/logger";
import {
  hasCommissionerRole,
  type CommissionerCheckableMember,
} from "@/bot/permissions";
import { getDynastyAdvanceStore } from "@/bot/store/dynastyAdvanceStore";
import { getReadyStore, type ReadyStore } from "@/bot/store/readyStore";
import { formatEasternDeadline } from "@/bot/ui/weekAdvanceCard";
import { formatDeadline } from "@/bot/ui/weekDeadline";
import { generateNarrative } from "@/lib/grok/client";
import type { LeagueConfig } from "@/lib/types";
import { getWeekName } from "@/lib/weekSchedule";

/* Display only: schedule index 0 shows the granular label "Preseason Setup". */
function displayWeekName(index: number): string {
  return index === 0 ? "Preseason Setup" : getWeekName(index);
}

const CLARIFICATION_HELP = [
  "I couldn't tell the exact override you want. Supported phrasings include:",
  "• `pause deadline` / `hold the clock`",
  "• `reset deadline` / `start clock 24h` / `unpause and set deadline to tomorrow 8pm ET`",
  "• `set deadline to Friday 9pm ET` / `extend deadline by 24 hours`",
  "• `override week to Week 0` / `set week to Conference Championships`",
  "• `set week to Week 1 and deadline to Sunday 8pm ET`",
  "• `clear override` / `override status`",
].join("\n");

const GROK_FALLBACK_SYSTEM_PROMPT = [
  "You extract structured commissioner override intents for a College Football dynasty Discord bot.",
  "Return ONLY a single raw JSON object with no markdown fences and no extra text:",
  '{"intent":"week"|"deadline"|"week+deadline"|"pause"|"reset"|"clear"|"status"|null,"weekLabel":string|null,"deadlineText":string|null,"relativeHours":number|null,"resetHours":number|null}',
  "Never invent values. If a field is not explicitly stated, return null.",
].join("\n");

export interface CommissionerOverrideChatDeps {
  readyStore?: ReadyStore;
  advanceStore?: ReturnType<typeof getDynastyAdvanceStore>;
  getLeagueConfig?: () => Pick<LeagueConfig, "commissionerRoleId">;
  getDynastyStatusSnapshot?: typeof getDynastyStatusSnapshot;
  hasGrokCredentials?: () => boolean;
  generateNarrative?: (prompt: string, systemPrompt?: string, options?: Parameters<typeof generateNarrative>[3]) => ReturnType<typeof generateNarrative>;
  now?: () => Date;
}

async function resolveMessageMember(
  message: Message,
): Promise<CommissionerCheckableMember> {
  if (!message.inGuild()) {
    return undefined;
  }
  if (message.member) {
    const roles = message.member.roles;
    if (roles && (Array.isArray(roles) || ("cache" in roles && roles.cache))) {
      return message.member;
    }
  }
  try {
    const fetched: GuildMember = await message.guild.members.fetch(message.author.id);
    return fetched;
  } catch {
    return undefined;
  }
}

async function tryGrokFallback(
  prompt: string,
  now: Date,
  deps: CommissionerOverrideChatDeps,
): Promise<ParsedCommissionerOverride | undefined> {
  const canUseGrok = deps.hasGrokCredentials ? deps.hasGrokCredentials() : Boolean(process.env.XAI_API_KEY?.trim());
  if (!canUseGrok) return undefined;

  const callGrok = deps.generateNarrative ?? ((prompt: string, systemPrompt?: string, options?: Parameters<typeof generateNarrative>[3]) => generateNarrative({ feature: "commissioner_override" }, prompt, systemPrompt, options));
  try {
    const result = await callGrok(
      `Extract override intent from this message: ${JSON.stringify(prompt)}`,
      GROK_FALLBACK_SYSTEM_PROMPT,
      { temperature: 0 },
    );
    const quietly = /\bquietly\b/i.test(prompt);
    const reasonMatch = prompt.match(/\s+(?:because|reason\s*:)\s+(.+)$/i);
    const reason = reasonMatch ? reasonMatch[1].trim() : undefined;
    return parseGrokOverrideJson(result, now, { reason, quietly });
  } catch (error) {
    logError("Commissioner override Grok fallback failed", error);
    return undefined;
  }
}

export async function handleCommissionerOverrideMessage(
  message: Message,
  prompt: string,
  deps: CommissionerOverrideChatDeps = {},
): Promise<boolean> {
  if (/\brelease\s+held\s+week\b/i.test(prompt)) {
    const member = await resolveMessageMember(message);
    const config = deps.getLeagueConfig ? deps.getLeagueConfig() : getLeagueConfig();
    if (!hasCommissionerRole(member, config)) {
      await message.reply({
        content: "Only a Commissioner can release a held weekly sync gate.",
        allowedMentions: { parse: [], repliedUser: false },
      });
      return true;
    }
    const res = await releaseHeldGateByCommissioner(message.client);
    await message.reply({
      content: res.released
        ? `Released the held sync gate for ${res.label}. Posting the week advance card and scheduling drops now.`
        : "There is no held weekly sync gate waiting right now.",
      allowedMentions: { parse: [], repliedUser: false },
    });
    return true;
  }
  if (!matchesCommissionerOverrideIntent(prompt)) {
    return false;
  }

  // §3 Strict role-only authorization (fail closed; DMs denied).
  const config = (deps.getLeagueConfig ?? getLeagueConfig)();
  const member = await resolveMessageMember(message);
  if (!hasCommissionerRole(member, config)) {
    await message.reply({
      content: "Only a commissioner can change the week or deadline.",
      allowedMentions: { parse: [] },
    });
    return true;
  }

  const now = (deps.now ?? (() => new Date()))();
  let parsed = parseCommissionerOverride(prompt, now);

  if (!parsed || parsed.kind === "ambiguous") {
    const grokParsed = await tryGrokFallback(prompt, now, deps);
    if (grokParsed) {
      parsed = grokParsed;
    }
  }

  if (!parsed || parsed.kind === "ambiguous") {
    const detail =
      parsed?.kind === "ambiguous" && parsed.missing.length
        ? `Missing or ambiguous: ${parsed.missing.join(", ")}.\n\n`
        : "";
    await message.reply({
      content: `${detail}${CLARIFICATION_HELP}`,
      allowedMentions: { parse: [] },
    });
    return true;
  }

  if (parsed.kind === "error") {
    await message.reply({
      content: parsed.message,
      allowedMentions: { parse: [] },
    });
    return true;
  }

  const readyStore = deps.readyStore ?? getReadyStore();
  const advanceStore = deps.advanceStore ?? getDynastyAdvanceStore();

  let weekState;
  try {
    weekState = await readyStore.getWeekState();
  } catch (error) {
    logError("Failed to load week state for commissioner override", error);
    await message.reply({
      content: "I couldn't save the override. Nothing changed.",
      allowedMentions: { parse: [] },
    });
    return true;
  }

  const leagueId = parseLeagueIdFromPeriodKey(weekState.apiPeriodKey);
  let earlyDeadline: string | undefined;
  let earlyAnnounced = false;
  if (leagueId !== undefined && weekState.apiPeriodKey && weekState.isGameWeek) {
    try {
      earlyAnnounced = await advanceStore.notificationSent(leagueId, weekState.apiPeriodKey, "announcement");
      if (earlyAnnounced) {
        earlyDeadline = await advanceStore.getDeadline(leagueId, weekState.apiPeriodKey);
      }
    } catch (error) {
      logError("Failed to load early advance state for commissioner override", error);
    }
  }

  const effective = resolveEffectiveDeadline({
    week: weekState,
    earlyDeadline,
    earlyAnnounced,
  });

  // Inspect / status (§2.5)
  if (parsed.kind === "status") {
    let apiLabel = displayWeekName(weekState.weekNumber);
    try {
      const snap = await (deps.getDynastyStatusSnapshot ?? getDynastyStatusSnapshot)({
        cacheMaxAgeMs: 60_000,
      });
      apiLabel = snap.periodDisplayName;
    } catch {
      // Non-fatal: fall back to current in-game week name.
    }

    let sourceText = "API sync";
    if (weekState.overrideActive) {
      const by = weekState.overrideByDiscordId ? `<@${weekState.overrideByDiscordId}>` : "commissioner";
      const atUnix = weekState.overrideAt ? Math.floor(Date.parse(weekState.overrideAt) / 1000) : undefined;
      sourceText = atUnix && Number.isFinite(atUnix)
        ? `Commissioner override by ${by} at <t:${atUnix}:f>`
        : `Commissioner override by ${by}`;
    } else if (effective.kind === "deadline" && effective.source === "early_advance") {
      sourceText = "Early advance";
    }

    const deadlineLine =
      effective.kind === "paused"
        ? "DEADLINE PAUSED (clock held by commissioner)"
        : effective.kind === "deadline"
          ? `${formatEasternDeadline(effective.iso) ?? effective.iso} (${formatDeadline(effective.iso) ?? effective.iso})`
          : "Not set";

    const statusLines = [
      `**Effective Week:** ${displayWeekName(weekState.weekNumber)}`,
      `**Deadline:** ${deadlineLine}`,
      `**Source:** ${sourceText}`,
      `**API Period:** ${apiLabel}`,
    ];
    if (weekState.overrideReason) {
      statusLines.push(`**Reason:** ${weekState.overrideReason}`);
    }

    await message.reply({
      content: statusLines.join("\n"),
      allowedMentions: { parse: [] },
    });
    return true;
  }

  // Must be synced with API before mutating (§4.3).
  if (!weekState.apiPeriodKey) {
    await message.reply({
      content: "The calendar hasn't synced with the Dynasty API yet.",
      allowedMentions: { parse: [] },
    });
    return true;
  }

  // Edge-case no-ops (§6.2)
  if (parsed.kind === "pause" && weekState.overridePaused) {
    await message.reply({
      content: "The advance clock is already paused. Nothing changed.",
      allowedMentions: { parse: [] },
    });
    return true;
  }
  if (parsed.kind === "clear" && !weekState.overrideActive) {
    await message.reply({
      content: "There is no active commissioner override to clear.",
      allowedMentions: { parse: [] },
    });
    return true;
  }
  if (parsed.kind === "week" && parsed.weekIndex === weekState.weekNumber) {
    await message.reply({
      content: `The current week is already **${displayWeekName(weekState.weekNumber)}**. Nothing changed.`,
      allowedMentions: { parse: [] },
    });
    return true;
  }

  // Build concrete mutation
  let mutation: OverrideMutation;
  if (parsed.kind === "pause") {
    mutation = { kind: "pause", reason: parsed.reason, quietly: parsed.quietly };
  } else if (parsed.kind === "clear") {
    mutation = { kind: "clear", reason: parsed.reason, quietly: parsed.quietly };
  } else if (parsed.kind === "reset") {
    const resolvedDeadlineIso = resolveResetPreviewDeadline(
      weekState.weekNumber,
      parsed.resetHours,
      parsed.deadlineIso,
      now,
    );
    mutation = {
      kind: "reset",
      resetHours: parsed.resetHours,
      deadlineIso: parsed.deadlineIso,
      resolvedDeadlineIso,
      reason: parsed.reason,
      quietly: parsed.quietly,
    };
  } else if (parsed.kind === "week") {
    mutation = {
      kind: "week",
      weekIndex: parsed.weekIndex,
      reason: parsed.reason,
      quietly: parsed.quietly,
    };
  } else if (parsed.kind === "deadline") {
    const resolved = resolveDeadlineFromSpec(parsed.deadline, effective, now);
    if ("error" in resolved) {
      await message.reply({
        content: resolved.error,
        allowedMentions: { parse: [] },
      });
      return true;
    }
    mutation = {
      kind: "deadline",
      deadlineIso: resolved.iso,
      reason: parsed.reason,
      quietly: parsed.quietly,
    };
  } else {
    const resolved = resolveDeadlineFromSpec(parsed.deadline, effective, now);
    if ("error" in resolved) {
      await message.reply({
        content: resolved.error,
        allowedMentions: { parse: [] },
      });
      return true;
    }
    mutation = {
      kind: "week+deadline",
      weekIndex: parsed.weekIndex,
      deadlineIso: resolved.iso,
      reason: parsed.reason,
      quietly: parsed.quietly,
    };
  }

  const snapshot = buildStateSnapshot(weekState, effective);
  const proposal = await registerPendingProposal({
    requesterId: message.author.id,
    channelId: message.channelId,
    mutation,
    snapshot,
    createdAt: now.getTime(),
  });

  const embed = buildProposalEmbed(weekState, effective, mutation, now);
  const row = buildConfirmationButtons(proposal.token);

  const sent = await message.reply({
    embeds: [embed],
    components: [row],
    allowedMentions: { parse: [] },
  });
  attachDisableHelper(proposal, sent, proposal.token);
  return true;
}
