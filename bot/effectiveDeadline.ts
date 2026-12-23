import type { WeekState } from "@/lib/types";

export type EffectiveDeadlineSource = "commissioner" | "early_advance" | "calendar";

export type EffectiveDeadline =
  | { kind: "paused" }
  | { kind: "deadline"; iso: string; source: EffectiveDeadlineSource }
  | { kind: "none" };

export interface ResolveEffectiveDeadlineInput {
  week: Pick<
    WeekState,
    "isGameWeek" | "deadline" | "overrideActive" | "overridePaused" | "overrideDeadlineSet"
  >;
  earlyDeadline?: string;
  earlyAnnounced?: boolean;
}

function parseValidIso(value?: string): { iso: string; ms: number } | undefined {
  if (!value) return undefined;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return undefined;
  return { iso: value, ms };
}

/**
 * Single source of truth for effective advance deadline precedence:
 * 1. Paused commissioner override -> { kind: "paused" }
 * 2. Commissioner deadline override -> week.deadline (ignores early advance)
 * 3. Early advance (game week, announced, earlier than calendar deadline)
 * 4. Calendar deadline from API sync
 * 5. None
 */
export function resolveEffectiveDeadline(
  input: ResolveEffectiveDeadlineInput,
): EffectiveDeadline {
  const { week, earlyDeadline, earlyAnnounced } = input;

  if (week.overridePaused) {
    return { kind: "paused" };
  }

  const calendar = parseValidIso(week.deadline);

  if (week.overrideDeadlineSet) {
    return calendar
      ? { kind: "deadline", iso: calendar.iso, source: "commissioner" }
      : { kind: "none" };
  }

  if (week.isGameWeek && earlyAnnounced) {
    const early = parseValidIso(earlyDeadline);
    if (early && (!calendar || early.ms < calendar.ms)) {
      return { kind: "deadline", iso: early.iso, source: "early_advance" };
    }
  }

  if (calendar) {
    return { kind: "deadline", iso: calendar.iso, source: "calendar" };
  }

  return { kind: "none" };
}
