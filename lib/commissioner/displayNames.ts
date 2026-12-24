import type { MembersResponse } from "cfb27-dynasty";
import { listActiveHumanCoaches } from "@/bot/dynastyMembers";
import { getDynastyApiClient } from "@/bot/dynastyStatus";
import { getDynastyMemberLinkStore } from "@/bot/store/dynastyMemberLinks";
import {
  MAX_DISPLAY_NAME_LENGTH,
  normalizeDisplayName,
} from "@/lib/dynasty/coachName";

const HYPHEN_OR_UNICODE_DASH_RE = /[-\u2010-\u2015\u2212]/;

export type DisplayNameValidationResult =
  | { ok: true; value: string | null }
  | { ok: false; error: string };

export function validateCoachDisplayName(
  raw: string | null | undefined,
): DisplayNameValidationResult {
  if (raw === null || raw === undefined) {
    return { ok: true, value: null };
  }
  if (typeof raw !== "string") {
    return { ok: false, error: "Display name must be text or null." };
  }

  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { ok: true, value: null };
  }

  if (trimmed.toLowerCase() === "pc-sync-01") {
    return { ok: false, error: "That name is reserved for the sync account." };
  }

  if (HYPHEN_OR_UNICODE_DASH_RE.test(trimmed)) {
    return { ok: false, error: "Display names cannot contain hyphens or dashes." };
  }

  const whitespaceCollapsed = trimmed.normalize("NFKC").replace(/\s+/g, " ");
  const codePoints = Array.from(whitespaceCollapsed);
  if (codePoints.length > MAX_DISPLAY_NAME_LENGTH) {
    return {
      ok: false,
      error: `Display name must be ${MAX_DISPLAY_NAME_LENGTH} characters or fewer.`,
    };
  }

  const normalized = normalizeDisplayName(trimmed);
  if (!normalized) {
    return { ok: false, error: "Display name contains disallowed characters." };
  }

  if (normalized !== whitespaceCollapsed) {
    return {
      ok: false,
      error: "Display name cannot contain @, <, >, mentions, or control characters.",
    };
  }

  if (normalized.toLowerCase() === "pc-sync-01") {
    return { ok: false, error: "That name is reserved for the sync account." };
  }

  return { ok: true, value: normalized };
}

export type UpdateCoachDisplayNameResult =
  | {
      ok: true;
      status: 200;
      memberUserId: number;
      displayName: string | null;
    }
  | {
      ok: false;
      status: 400 | 404;
      error: string;
    };

export interface UpdateCoachDisplayNameDeps {
  loadMembers?: () => Promise<MembersResponse>;
  setDisplayName?: (
    leagueId: number,
    memberUserId: number,
    displayName: string | null,
  ) => Promise<boolean>;
}

export async function updateCoachDisplayName(
  input: { memberUserId: number; displayName: string | null },
  deps: UpdateCoachDisplayNameDeps = {},
): Promise<UpdateCoachDisplayNameResult> {
  if (!Number.isInteger(input.memberUserId) || input.memberUserId <= 0) {
    return { ok: false, status: 400, error: "Invalid memberUserId." };
  }

  const validation = validateCoachDisplayName(input.displayName);
  if (!validation.ok) {
    return { ok: false, status: 400, error: validation.error };
  }

  const loadMembers = deps.loadMembers ?? (() => getDynastyApiClient().listMembers());
  const setDisplayName =
    deps.setDisplayName ??
    ((leagueId, memberUserId, value) =>
      getDynastyMemberLinkStore().setDisplayName(leagueId, memberUserId, value));

  const membersResponse = await loadMembers();
  const activeCoaches = listActiveHumanCoaches(membersResponse.data);
  const target = activeCoaches.find((m) => m.user_id === input.memberUserId);
  if (!target) {
    return { ok: false, status: 404, error: "Coach not found in active roster." };
  }

  const updated = await setDisplayName(
    membersResponse.league_id,
    input.memberUserId,
    validation.value,
  );
  if (!updated) {
    return { ok: false, status: 404, error: "Coach is not linked." };
  }

  return {
    ok: true,
    status: 200,
    memberUserId: input.memberUserId,
    displayName: validation.value,
  };
}
