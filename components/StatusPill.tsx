import type { ReadyStatusKind } from "@/lib/website/dashboardHelpers";

const CONFIG: Record<ReadyStatusKind, { label: string; colorVar: string; bgVar: string }> = {
  ready: {
    label: "Ready",
    colorVar: "var(--status-ready)",
    bgVar: "var(--status-ready-bg)",
  },
  discord: {
    label: "Discord Ready",
    colorVar: "var(--status-discord)",
    bgVar: "var(--status-discord-bg)",
  },
  not: {
    label: "Not Ready",
    colorVar: "var(--status-not)",
    bgVar: "var(--status-not-bg)",
  },
};

export function StatusPill({ status }: { status: ReadyStatusKind }) {
  const cfg = CONFIG[status];
  return (
    <span
      style={{ background: cfg.bgVar, color: cfg.colorVar }}
      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-bold"
    >
      <span
        style={{ background: cfg.colorVar }}
        className="h-1.5 w-1.5 rounded-full"
      />
      {cfg.label}
    </span>
  );
}
