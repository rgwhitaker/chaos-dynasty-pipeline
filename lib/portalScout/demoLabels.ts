import type { PortalDemoKind } from "./types";

export function getPortalDemoLabels(
  demoKind: PortalDemoKind | undefined,
  periodLabel?: string,
  playerCount = 20,
) {
  if (demoKind === "simulated_real") {
    return {
      header: "Simulated Portal: Real League Players",
      chip: "Simulated Portal",
      mode: "Simulated Portal",
      banner: "Simulated Portal",
      subline: playerCount + " real players from our last roster sync" +
        (periodLabel ? " (" + periodLabel + ")" : "") +
        ", placed in a pretend portal so you can check names, ratings and schools against the game. None of them are actually in the portal.",
      accuracy: "Names, positions, ratings, dev traits and schools come from the game data. Fit scores, NIL and scout notes are our estimates.",
    };
  }
  return {
    header: "Portal Scout",
    chip: "Offseason Demo Mode (Sample Portal Class)",
    mode: "Portal Demo Mode",
    banner: "Offseason Demo Mode (24 sample portal transfers)",
    subline: null,
    accuracy: null,
  };
}
