export function normalizeTitleForAlias(title: string): string {
  return title.trim().toLowerCase().replace(/\s+/g, " ");
}

export const KEY_ALIASES: Readonly<Record<string, string>> = {
  "instant fresh read, weekly sync gate, organic 24 to 48h pacing & leaner discord (option b)": "DBM-35",
  "website home dashboard (/) x-post feed": "DBM-37",
};

export function resolveKeyAlias(
  title: string,
  aliases: Readonly<Record<string, string>> = KEY_ALIASES,
): string | null {
  const normalized = normalizeTitleForAlias(title);
  if (Object.prototype.hasOwnProperty.call(aliases, normalized)) {
    return aliases[normalized];
  }
  return null;
}
