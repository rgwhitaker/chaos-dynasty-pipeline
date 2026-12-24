import type { SportsbookPickResult } from "@/lib/website/sportsbookTypes";

/** Spread label with an explicit sign, using a single hyphen minus for negatives. */
export function formatSpread(value: number): string {
  if (value === 0) return "PK";
  return value > 0 ? "+" + value.toFixed(1) : value.toFixed(1);
}

export function formatMoneyline(value: string | null | undefined): string {
  return value && value.trim() !== "" ? value : "Not posted";
}

export function teamWithCoach(team: string, coach: string | null | undefined): string {
  return coach ? team + " (" + coach + ")" : team;
}

export function resultLabel(result: SportsbookPickResult): string {
  switch (result) {
    case "win":
      return "Win";
    case "loss":
      return "Loss";
    case "push":
      return "Push";
    case "void":
      return "Void";
    default:
      return "Pending";
  }
}

export function basisLabel(basis: string): string {
  if (basis === "elo") return "Elo";
  if (basis === "roster_strength") return "Roster strength";
  return "Elo and OVR blend";
}

export function percentLabel(probability: number): string {
  return (probability * 100).toFixed(1) + "%";
}
