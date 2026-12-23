/** PostgREST returns int8 as a JSON number; tolerate numeric strings defensively. */
export function toMemberUserId(value: unknown): number {
  const id = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0) {
    throw new Error(`Invalid Dynasty member user ID: ${String(value)}`);
  }
  return id;
}
