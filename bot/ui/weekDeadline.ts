export function formatDeadline(deadline?: string): string | undefined {
  if (!deadline) {
    return undefined;
  }
  const parsed = Date.parse(deadline);
  if (Number.isNaN(parsed)) {
    return undefined;
  }
  const unix = Math.floor(parsed / 1000);
  return `<t:${unix}:F> (<t:${unix}:R>)`;
}
