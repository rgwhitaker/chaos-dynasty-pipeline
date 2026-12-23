export const DYNASTY_SYNC_ACCOUNT = "pc-sync-01";

export function isDynastySyncAccount(member: { user_name: string }): boolean {
  return member.user_name.trim().toLowerCase() === DYNASTY_SYNC_ACCOUNT;
}

/** Current members minus pc-sync-01, in API order. */
export function listActiveHumanCoaches<T extends { user_name: string }>(
  members: readonly T[],
): T[] {
  return members.filter((member) => !isDynastySyncAccount(member));
}
