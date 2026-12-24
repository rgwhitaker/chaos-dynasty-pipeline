import { EA_DISCLAIMER_TEXT } from "@/lib/blitzRoom/disclosure";

export const SPORTSBOOK_DISCLAIMER_TEXT = "Fictional league lines for entertainment only; no real-money wagering.";

export function SportsbookDisclaimer() {
  return (
    <footer className="border-t border-[var(--border-main)] pt-6 text-center text-xs text-[var(--text-muted)]">
      <p className="font-semibold text-[var(--text-secondary)]">{SPORTSBOOK_DISCLAIMER_TEXT}</p>
      <p className="mt-1">{EA_DISCLAIMER_TEXT}</p>
    </footer>
  );
}
