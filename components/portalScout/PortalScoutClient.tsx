"use client";

import { useMemo, useState } from "react";
import {
  computePortalFit,
  computeScoutScore,
  filterAndSortProspects,
  upsideWeightToMode,
} from "@/lib/portalScout/fitScoring";
import { getPortalDemoLabels } from "@/lib/portalScout/demoLabels";
import type {
  CompatibilityTier,
  PortalDataSourceMode,
  PortalFitResult,
  PortalLeaderboardKey,
  PortalProspect,
  PortalScoutAiResult,
  PortalScoutBoardPayload,
  PortalScoutFilters,
  PortalShortlistEntry,
} from "@/lib/portalScout/types";

interface PortalScoutClientProps {
  initialBoard: PortalScoutBoardPayload;
}

const LEADERBOARD_TABS: Array<{ key: PortalLeaderboardKey; label: string }> = [
  { key: "all", label: "All Targets" },
  { key: "top_value", label: "Top Value" },
  { key: "blazing_speed", label: "Blazing Speed" },
  { key: "elite_dev", label: "Elite & Star Dev" },
  { key: "platinum_abilities", label: "Top Abilities" },
  { key: "buy_low_gems", label: "Buy-Low Gems" },
  { key: "instant_starters", label: "Instant Starters" },
];

const COMPAT_STYLE: Record<CompatibilityTier, string> = {
  great_fit: "border-emerald-500/40 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
  solid_fit: "border-sky-500/40 bg-sky-500/15 text-sky-600 dark:text-sky-400",
  risky: "border-amber-500/40 bg-amber-500/15 text-amber-600 dark:text-amber-400",
  likely_lockout: "border-red-500/40 bg-red-500/15 text-red-600 dark:text-red-400",
  unknown: "border-[var(--border-main)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]",
};

const NIL_STYLE: Record<PortalProspect["nilBudgetFit"], string> = {
  bargain: "border-emerald-500/40 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
  fair: "border-sky-500/35 bg-sky-500/10 text-sky-600 dark:text-sky-400",
  premium: "border-amber-500/40 bg-amber-500/15 text-amber-600 dark:text-amber-400",
  unlisted: "border-[var(--border-main)] bg-[var(--bg-elevated)] text-[var(--text-muted)]",
};

const DEV_STYLE: Record<string, string> = {
  Elite: "border-purple-500/45 bg-purple-500/15 text-purple-600 dark:text-purple-300",
  Star: "border-amber-500/45 bg-amber-500/15 text-amber-600 dark:text-amber-300",
  Impact: "border-sky-500/40 bg-sky-500/15 text-sky-600 dark:text-sky-300",
  Normal: "border-[var(--border-main)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]",
};

function formatStars(stars: number): string {
  const count = Math.max(0, Math.min(5, Math.round(stars)));
  return "★".repeat(count) + "☆".repeat(5 - count);
}

function formatHeight(inches: number | null): string {
  if (!inches || inches <= 0) return "";
  const ft = Math.floor(inches / 12);
  const rem = inches % 12;
  return `${ft}'${rem}"`;
}

function formatNilUnits(amount: number): string {
  if (!amount || amount <= 0) return "Unlisted";
  return `${amount.toLocaleString()} NIL`;
}

function topRatingsList(ratings: Record<string, number>): Array<{ key: string; value: number }> {
  const preferredOrder = [
    "speed",
    "acceleration",
    "throwPower",
    "shortAccuracy",
    "deepAccuracy",
    "manCoverage",
    "zoneCoverage",
    "finesseMoves",
    "powerMoves",
    "blockShedding",
    "passBlock",
    "runBlock",
    "catching",
    "tackle",
    "strength",
    "kickPower",
  ];
  const out: Array<{ key: string; value: number }> = [];
  for (const key of preferredOrder) {
    const val = ratings[key];
    if (typeof val === "number" && Number.isFinite(val)) {
      out.push({ key, value: val });
    }
    if (out.length >= 4) break;
  }
  return out;
}

function prettyRatingKey(key: string): string {
  const map: Record<string, string> = {
    speed: "SPD",
    acceleration: "ACC",
    throwPower: "THP",
    shortAccuracy: "SAC",
    deepAccuracy: "DAC",
    manCoverage: "MCV",
    zoneCoverage: "ZCV",
    finesseMoves: "FMV",
    powerMoves: "PMV",
    blockShedding: "BSH",
    passBlock: "PBK",
    runBlock: "RBK",
    catching: "CTH",
    tackle: "TAK",
    strength: "STR",
    kickPower: "KPW",
  };
  return map[key] ?? key.slice(0, 4).toUpperCase();
}

export function PortalScoutClient({ initialBoard }: PortalScoutClientProps) {
  const [board, setBoard] = useState<PortalScoutBoardPayload>(initialBoard);
  const [sourceLoading, setSourceLoading] = useState(false);
  const [upsideWeight, setUpsideWeight] = useState<number>(50);
  const [filters, setFilters] = useState<PortalScoutFilters>({
    query: "",
    position: "ALL",
    archetype: "ALL",
    minStars: 0,
    minOverall: 0,
    classYear: "ALL",
    devTrait: "ALL",
    transferFrom: "ALL",
    stage: "ALL",
    state: "ALL",
    memberInTopSchools: "all",
    compatibility: "all",
    onlyShortlisted: false,
    leaderboard: "all",
    sortBy: initialBoard.isMemberCoach ? "value" : "stars",
  });

  const [shortlist, setShortlist] = useState<PortalShortlistEntry[]>(initialBoard.shortlist);
  const [shortlistBusyKey, setShortlistBusyKey] = useState<number | null>(null);
  const [shortlistOpen, setShortlistOpen] = useState(false);
  const [nilBudget, setNilBudget] = useState<number>(2000);

  const [compareKeys, setCompareKeys] = useState<number[]>([]);
  const [compareOpen, setCompareOpen] = useState(false);

  const [aiResult, setAiResult] = useState<PortalScoutAiResult | null>(initialBoard.cachedAi);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [showMoreFilters, setShowMoreFilters] = useState(false);

  const shortlistedKeys = useMemo(
    () => new Set(shortlist.map((s) => s.prospectKey)),
    [shortlist],
  );

  /* Live client-side re-scoring whenever the Win Now <-> Future Upside slider moves! */
  const liveFitByKey = useMemo<Record<string, PortalFitResult>>(() => {
    if (!board.isMemberCoach || !board.coach) return {};
    const out: Record<string, PortalFitResult> = {};
    for (const prospect of board.prospects) {
      const baseFit = board.fitByProspectKey[String(prospect.prospectKey)];
      if (!baseFit) continue;
      out[String(prospect.prospectKey)] = computePortalFit({
        prospect,
        positionNeeds: board.positionNeeds,
        compatibility: baseFit.compatibility,
        upsideWeight,
        coachTeamKey: board.coach.teamKey,
      });
    }
    return out;
  }, [board, upsideWeight]);

  const filteredProspects = useMemo(
    () => filterAndSortProspects(board.prospects, filters, liveFitByKey, shortlistedKeys),
    [board.prospects, filters, liveFitByKey, shortlistedKeys],
  );

  const compareProspects = useMemo(
    () =>
      compareKeys
        .map((k) => board.prospects.find((p) => p.prospectKey === k))
        .filter((p): p is PortalProspect => Boolean(p)),
    [compareKeys, board.prospects],
  );

  const totalPlannedNil = useMemo(() => {
    return shortlist.reduce((sum, item) => {
      if (item.plannedNil !== null && item.plannedNil > 0) return sum + item.plannedNil;
      if (item.desiredNil > 0) return sum + item.desiredNil;
      const prospect = board.prospects.find((p) => p.prospectKey === item.prospectKey);
      return sum + (prospect?.expectedNil ?? 0);
    }, 0);
  }, [shortlist, board.prospects]);

  const nilRemaining = nilBudget - totalPlannedNil;
  const nilUsagePct = Math.min(100, Math.round((totalPlannedNil / Math.max(1, nilBudget)) * 100));

  async function switchSourceMode(nextSource: PortalDataSourceMode) {
    if (nextSource === board.sourceMode || sourceLoading) return;
    setSourceLoading(true);
    setAiError(null);
    try {
      const res = await fetch(
        `/api/portal-scout?source=${encodeURIComponent(nextSource)}&upside=${upsideWeight}`,
        { cache: "no-store" },
      );
      if (!res.ok) throw new Error("Failed to switch source mode");
      const nextBoard = (await res.json()) as PortalScoutBoardPayload;
      setBoard(nextBoard);
      setShortlist(nextBoard.shortlist);
      setAiResult(nextBoard.cachedAi);
      setCompareKeys([]);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : "Could not switch data mode.");
    } finally {
      setSourceLoading(false);
    }
  }

  async function toggleShortlist(prospect: PortalProspect) {
    if (!board.isMemberCoach || shortlistBusyKey !== null) return;
    setShortlistBusyKey(prospect.prospectKey);
    const already = shortlistedKeys.has(prospect.prospectKey);
    try {
      if (already) {
        const res = await fetch("/api/portal-scout/shortlist", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            prospectKey: prospect.prospectKey,
            seasonYear: board.seasonYear,
            sourceMode: board.sourceMode,
          }),
        });
        if (res.ok) {
          setShortlist((prev) => prev.filter((item) => item.prospectKey !== prospect.prospectKey));
        }
      } else {
        const res = await fetch("/api/portal-scout/shortlist", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            prospectKey: prospect.prospectKey,
            prospectName: prospect.name,
            position: prospect.position,
            archetype: prospect.archetype,
            stars: prospect.stars,
            transferFrom: prospect.transferFrom,
            desiredNil: prospect.desiredNil,
            plannedNil: prospect.desiredNil > 0 ? prospect.desiredNil : prospect.expectedNil,
            seasonYear: board.seasonYear,
            sourceMode: board.sourceMode,
          }),
        });
        if (res.ok) {
          const data = (await res.json()) as { item: PortalShortlistEntry };
          setShortlist((prev) => [
            data.item,
            ...prev.filter((i) => i.prospectKey !== data.item.prospectKey),
          ]);
        }
      }
    } finally {
      setShortlistBusyKey(null);
    }
  }

  async function runAiScout(forceRefresh = false) {
    if (!board.isMemberCoach || aiLoading) return;
    setAiLoading(true);
    setAiError(null);
    try {
      const res = await fetch("/api/portal-scout/ai", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          upsideWeight,
          sourceMode: board.sourceMode,
          filters,
          forceRefresh,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setAiError(data?.error ?? "Could not run AI scout.");
        return;
      }
      setAiResult(data as PortalScoutAiResult);
    } catch {
      setAiError("Network error while running AI scout.");
    } finally {
      setAiLoading(false);
    }
  }

  function toggleCompare(prospectKey: number) {
    setCompareKeys((prev) => {
      if (prev.includes(prospectKey)) return prev.filter((k) => k !== prospectKey);
      if (prev.length >= 3) return [...prev.slice(1), prospectKey];
      return [...prev, prospectKey];
    });
  }

  function resetFilters() {
    setFilters({
      query: "",
      position: "ALL",
      archetype: "ALL",
      minStars: 0,
      minOverall: 0,
      classYear: "ALL",
      devTrait: "ALL",
      transferFrom: "ALL",
      stage: "ALL",
      state: "ALL",
      memberInTopSchools: "all",
      compatibility: "all",
      onlyShortlisted: false,
      leaderboard: "all",
      sortBy: board.isMemberCoach ? "value" : "stars",
    });
  }

  const simulatedReal = board.sourceMode === "demo" && board.demoKind === "simulated_real";
  const demoLabels = getPortalDemoLabels(
    simulatedReal ? "simulated_real" : "sample",
    board.demoPeriodLabel ?? board.weekLabel,
    board.demoKind === "simulated_real" ? board.prospects.length : 20,
  );
  const displayStars = (stars: number): string =>
    simulatedReal && stars <= 0 ? "n/a" : formatStars(stars);
  const activeModeLabel = upsideWeightToMode(upsideWeight);
  const modeDisplay =
    activeModeLabel === "win_now"
      ? "Win Now"
      : activeModeLabel === "development"
        ? "Future Upside"
        : "Balanced";

  return (
    <div className="flex flex-col gap-5 pb-20">
      {/* Header & Source Mode */}
      <section className="cd-card p-5 sm:p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full border border-[var(--accent-stroke)] bg-[var(--accent-tint)] px-2.5 py-0.5 text-[11px] font-extrabold uppercase tracking-wider text-[var(--accent-primary)]">
                Transfer Portal War Room
              </span>
              <span className="rounded-full border border-[var(--border-main)] bg-[var(--bg-elevated)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--text-secondary)]">
                {board.weekLabel} · {board.seasonYear}
              </span>
              {board.sourceMode === "portal" ? (
                <span className="rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-bold text-emerald-600 dark:text-emerald-400">
                  Live Portal Open ({board.portalCount})
                </span>
              ) : board.sourceMode === "demo" ? (
                <span className="rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-bold text-amber-600 dark:text-amber-400">
                  {demoLabels.chip}
                </span>
              ) : (
                <span className="rounded-full border border-sky-500/40 bg-sky-500/15 px-2.5 py-0.5 text-[11px] font-bold text-sky-600 dark:text-sky-400">
                  Live HS Recruits Preview ({board.hsCount})
                </span>
              )}
              {board.sourceMode === "portal" && board.rosterMatchCount > 0 ? (
                <span className="rounded-full border border-purple-500/40 bg-purple-500/15 px-2.5 py-0.5 text-[11px] font-bold text-purple-600 dark:text-purple-300">
                  {board.rosterMatchCount} Roster-Matched Reveals
                </span>
              ) : null}
            </div>
            <h1 className="mt-2 font-display text-3xl font-black uppercase tracking-tight text-[var(--text-primary)] sm:text-4xl">
              {demoLabels.header}
            </h1>
            {simulatedReal ? (
              <div className="mt-1 max-w-2xl text-sm text-[var(--text-secondary)]">
                <p>{demoLabels.subline}</p>
                <p className="mt-1">{demoLabels.accuracy}</p>
              </div>
            ) : (
              <p className="mt-1 max-w-2xl text-sm text-[var(--text-secondary)]">
                Search portal targets, weigh Win Now against Future Upside, check NIL value and
                school fit, compare players side by side, and let Grok scout your top targets.
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {board.availableModes.map((m) => {
              const label =
                m === "portal"
                  ? `Live Portal (${board.portalCount})`
                  : m === "demo"
                    ? demoLabels.mode
                    : `Live HS Recruits (${board.hsCount})`;
              const active = board.sourceMode === m;
              return (
                <button
                  key={m}
                  type="button"
                  disabled={sourceLoading}
                  onClick={() => switchSourceMode(m)}
                  className={
                    "min-h-[38px] rounded-xl border px-3 py-1.5 text-xs font-bold transition " +
                    (active
                      ? "border-[var(--accent-stroke)] bg-[var(--accent-tint)] text-[var(--accent-primary)]"
                      : "border-[var(--border-main)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]")
                  }
                >
                  {label}
                </button>
              );
            })}

            {board.isMemberCoach ? (
              <button
                type="button"
                onClick={() => setShortlistOpen((prev) => !prev)}
                className="min-h-[38px] rounded-xl border border-[var(--accent-stroke)] bg-[var(--accent-tint)] px-3.5 py-1.5 text-xs font-extrabold text-[var(--accent-primary)] transition hover:opacity-90"
              >
                Shortlist &amp; NIL ({shortlist.length})
              </button>
            ) : null}
          </div>
        </div>

        {!simulatedReal && !board.portalOpen ? (
          <div className="mt-4 rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-[var(--text-primary)]">
            <strong className="font-bold text-amber-600 dark:text-amber-300">
              Transfer Portal opens in the offseason.
            </strong>{" "}
            Right now the live transfer portal has 0 entries in {board.weekLabel}. You are viewing{" "}
            <strong>
              {board.sourceMode === "demo"
                ? demoLabels.banner
                : "Live High School Recruits from this week"}
            </strong>{" "}
            so you can test every filter, slider, NIL planner, and AI scout ahead of the offseason.
            Once the portal opens, Live Portal becomes the default automatically and matches
            transfers against our weekly roster snapshots for real ratings, dev traits, and abilities.
          </div>
        ) : null}
      </section>

      {/* Coach Personal War Room Controls OR Sign-In CTA */}
      {board.isMemberCoach && board.coach ? (
        <section className="cd-card p-5">
          <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-extrabold text-[var(--text-primary)]">
                  {board.coach.displayName} · {board.coach.teamName}
                </span>
                <span className="rounded-md border border-[var(--border-main)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[11px] font-semibold text-[var(--text-secondary)]">
                  {board.coach.rosterCount} rostered players analyzed
                </span>
              </div>

              {/* Win Now to Future Upside Slider */}
              <div className="mt-3 max-w-xl">
                <div className="flex items-center justify-between text-xs font-bold">
                  <span className="text-[var(--text-secondary)]">Win Now</span>
                  <span className="rounded-full border border-[var(--accent-stroke)] bg-[var(--accent-tint)] px-2.5 py-0.5 text-[11px] text-[var(--accent-primary)]">
                    {modeDisplay} ({upsideWeight}% Upside)
                  </span>
                  <span className="text-[var(--text-secondary)]">Future Upside</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={upsideWeight}
                  aria-label="Win Now to Future Upside slider"
                  onChange={(e) => setUpsideWeight(Number(e.target.value))}
                  className="mt-2 w-full accent-[var(--accent-primary)]"
                />
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {[
                    { label: "Win Now (10%)", val: 10 },
                    { label: "Balanced (50%)", val: 50 },
                    { label: "Future Upside (90%)", val: 90 },
                  ].map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => setUpsideWeight(preset.val)}
                      className={
                        "rounded-lg border px-2.5 py-1 text-[11px] font-bold transition " +
                        (Math.abs(upsideWeight - preset.val) <= 5
                          ? "border-[var(--accent-stroke)] bg-[var(--accent-tint)] text-[var(--accent-primary)]"
                          : "border-[var(--border-main)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]")
                      }
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Scout for Me AI Action */}
            <div className="flex flex-col items-stretch gap-2 sm:flex-row sm:items-center">
              <button
                type="button"
                disabled={aiLoading}
                onClick={() => runAiScout(false)}
                className="min-h-[44px] rounded-xl border border-[var(--accent-stroke)] bg-[var(--accent-tint)] px-5 py-2.5 text-sm font-extrabold text-[var(--accent-primary)] transition hover:opacity-90 disabled:opacity-60"
              >
                {aiLoading ? "Scouting..." : "Scout for me (AI)"}
              </button>
              {aiResult ? (
                <button
                  type="button"
                  disabled={aiLoading}
                  onClick={() => runAiScout(true)}
                  className="min-h-[44px] rounded-xl border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3.5 py-2 text-xs font-bold text-[var(--text-secondary)] transition hover:text-[var(--text-primary)] disabled:opacity-60"
                >
                  Refresh Picks
                </button>
              ) : null}
            </div>
          </div>

          {/* Top Roster Needs Strip */}
          {board.positionNeeds.length > 0 ? (
            <div className="mt-4 border-t border-[var(--border-main)] pt-3.5">
              <div className="mb-2 text-[11px] font-extrabold uppercase tracking-wider text-[var(--text-muted)]">
                Your Biggest Depth Chart Needs (tap to filter)
              </div>
              <div className="flex flex-wrap gap-2">
                {board.positionNeeds.slice(0, 6).map((need) => {
                  const active = filters.position === need.positionGroup;
                  return (
                    <button
                      key={need.positionGroup}
                      type="button"
                      onClick={() =>
                        setFilters((prev) => ({
                          ...prev,
                          position: prev.position === need.positionGroup ? "ALL" : need.positionGroup,
                        }))
                      }
                      className={
                        "flex items-center gap-2 rounded-xl border px-3 py-1.5 text-left text-xs transition " +
                        (active
                          ? "border-[var(--accent-stroke)] bg-[var(--accent-tint)] text-[var(--accent-primary)]"
                          : "border-[var(--border-main)] bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:border-[var(--accent-stroke)]")
                      }
                    >
                      <span className="font-black">{need.positionGroup}</span>
                      <span className="text-[11px] font-semibold text-[var(--text-secondary)]">
                        {need.needLabel}
                      </span>
                      <span className="text-[10px] text-[var(--text-muted)]">
                        ({need.depthGapNote})
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          {/* AI Scouting Report */}
          {aiError ? (
            <div className="mt-4 rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-2.5 text-xs text-red-500">
              {aiError}
            </div>
          ) : null}

          {aiResult && aiResult.picks.length > 0 ? (
            <div className="mt-4 rounded-2xl border border-[var(--accent-stroke)] bg-[var(--bg-elevated)] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--accent-primary)]">
                    Grok Scouting Report · {aiResult.mode.replace("_", " ")} ({aiResult.upsideWeight}% upside)
                  </span>
                  <p className="mt-1 text-sm font-medium text-[var(--text-primary)]">
                    {aiResult.summary}
                  </p>
                </div>
                <span className="rounded-full border border-[var(--border-main)] bg-[var(--bg-card)] px-2.5 py-0.5 text-[10px] font-bold text-[var(--text-muted)]">
                  {aiResult.cached ? "Cached for this week" : "Freshly scouted"}
                </span>
              </div>

              <div className="mt-3 grid grid-cols-1 gap-2.5 md:grid-cols-2 lg:grid-cols-3">
                {aiResult.picks.map((pick, idx) => {
                  const prospect = board.prospects.find((p) => p.prospectKey === pick.prospectKey);
                  const starred = shortlistedKeys.has(pick.prospectKey);
                  return (
                    <div
                      key={pick.prospectKey}
                      className="flex flex-col justify-between rounded-xl border border-[var(--border-main)] bg-[var(--bg-card)] p-3"
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-black text-[var(--text-primary)]">
                            #{idx + 1} {pick.prospectName}
                          </span>
                          <span className="rounded-md border border-[var(--accent-stroke)] bg-[var(--accent-tint)] px-2 py-0.5 text-[10px] font-bold text-[var(--accent-primary)]">
                            {pick.tag}
                          </span>
                        </div>
                        <div className="mt-0.5 text-[11px] font-semibold text-[var(--text-secondary)]">
                          {pick.position} · {displayStars(pick.stars)}
                        </div>
                        <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                          {pick.reason}
                        </p>
                      </div>
                      {prospect ? (
                        <div className="mt-2.5 flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => toggleShortlist(prospect)}
                            className={
                              "rounded-lg border px-2.5 py-1 text-[11px] font-bold transition " +
                              (starred
                                ? "border-amber-500/50 bg-amber-500/15 text-amber-500"
                                : "border-[var(--border-main)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]")
                            }
                          >
                            {starred ? "★ Shortlisted" : "☆ Shortlist"}
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleCompare(prospect.prospectKey)}
                            className="rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[11px] font-bold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                          >
                            {compareKeys.includes(prospect.prospectKey) ? "Comparing" : "Compare"}
                          </button>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}
        </section>
      ) : (
        <section className="cd-card flex flex-col items-start justify-between gap-4 p-5 sm:flex-row sm:items-center">
          <div>
            <h2 className="text-base font-extrabold text-[var(--text-primary)]">
              {board.signedIn
                ? "Member coach account required for personal scouting"
                : "Sign in with Discord for personal fit, NIL planning, and AI scouting"}
            </h2>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">
              {board.signedIn
                ? "Your Discord account is not linked to a Chaos Dynasty coach. You can still search, filter, and compare all players below."
                : "Anonymous visitors can search, filter, and compare players. Linked Chaos Dynasty coaches unlock Value and Opportunity scores, Win Now to Future Upside scoring, school compatibility, private shortlists with NIL budgets, and Grok AI picks."}
            </p>
          </div>
          {!board.signedIn ? (
            <a
              href="/api/auth/discord/login?returnTo=%2Fportal-scout"
              className="inline-flex min-h-[42px] shrink-0 items-center justify-center rounded-xl border border-[var(--accent-stroke)] bg-[var(--accent-tint)] px-4 py-2 text-xs font-extrabold text-[var(--accent-primary)] transition hover:opacity-90"
            >
              Sign in with Discord
            </a>
          ) : null}
        </section>
      )}

      {/* Shortlist & NIL Budget Planner Drawer */}
      {board.isMemberCoach && shortlistOpen ? (
        <section className="cd-card p-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-lg font-black text-[var(--text-primary)]">
                Private Shortlist &amp; NIL Budget Planner
              </h2>
              <p className="text-xs text-[var(--text-secondary)]">
                Saved to your coach profile for {board.seasonYear} ({board.sourceMode} board).
              </p>
            </div>
            <div className="flex items-center gap-2">
              <label className="text-xs font-bold text-[var(--text-secondary)]" htmlFor="nil-budget-input">
                Target NIL Budget:
              </label>
              <input
                id="nil-budget-input"
                type="number"
                min={100}
                step={100}
                value={nilBudget}
                onChange={(e) => setNilBudget(Math.max(100, Number(e.target.value) || 0))}
                className="w-28 rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs font-bold text-[var(--text-primary)]"
              />
              <button
                type="button"
                onClick={() => setShortlistOpen(false)}
                className="rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 py-1 text-xs font-bold text-[var(--text-secondary)]"
              >
                Close
              </button>
            </div>
          </div>

          <div className="mt-3 rounded-xl border border-[var(--border-main)] bg-[var(--bg-elevated)] p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold">
              <span className="text-[var(--text-primary)]">
                Planned NIL: {totalPlannedNil.toLocaleString()} / {nilBudget.toLocaleString()}
              </span>
              <span
                className={
                  nilRemaining >= 0
                    ? "text-emerald-600 dark:text-emerald-400"
                    : "text-red-500"
                }
              >
                {nilRemaining >= 0
                  ? `${nilRemaining.toLocaleString()} NIL remaining`
                  : `${Math.abs(nilRemaining).toLocaleString()} NIL over budget`}
              </span>
            </div>
            <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[var(--border-main)]">
              <div
                className={
                  "h-full rounded-full transition-all " +
                  (nilRemaining >= 0 ? "bg-[var(--accent-primary)]" : "bg-red-500")
                }
                style={{ width: `${nilUsagePct}%` }}
              />
            </div>
          </div>

          {shortlist.length === 0 ? (
            <p className="mt-4 text-xs text-[var(--text-secondary)]">
              No players shortlisted yet. Tap the star on any target card to add him to your NIL plan.
            </p>
          ) : (
            <div className="mt-3 grid grid-cols-1 gap-2.5 md:grid-cols-2 lg:grid-cols-3">
              {shortlist.map((item) => {
                const full = board.prospects.find((p) => p.prospectKey === item.prospectKey);
                const otherCoaches = (full?.memberSchoolsInRace ?? []).filter(
                  (m) => m.teamKey !== board.coach?.teamKey,
                );
                const estNil =
                  item.plannedNil ?? (item.desiredNil > 0 ? item.desiredNil : full?.expectedNil ?? 0);
                return (
                  <div
                    key={item.prospectKey}
                    className="flex items-start justify-between gap-2 rounded-xl border border-[var(--border-main)] bg-[var(--bg-elevated)] p-3"
                  >
                    <div>
                      <div className="text-xs font-extrabold text-[var(--text-primary)]">
                        {item.prospectName} · {item.position}
                      </div>
                      <div className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                        {displayStars(item.stars)}
                        {item.transferFrom ? ` · from ${item.transferFrom}` : ""}
                      </div>
                      <div className="mt-1 text-[11px] font-bold text-[var(--accent-primary)]">
                        Est. {estNil.toLocaleString()} NIL
                      </div>
                      {otherCoaches.length > 0 ? (
                        <div className="mt-1 text-[10px] font-bold text-amber-600 dark:text-amber-300">
                          Heads-up: {otherCoaches.map((c) => `${c.coachName} (${c.teamName})`).join(", ")} in top schools
                        </div>
                      ) : null}
                    </div>
                    {full ? (
                      <button
                        type="button"
                        onClick={() => toggleShortlist(full)}
                        className="rounded-lg border border-[var(--border-main)] bg-[var(--bg-card)] px-2 py-1 text-[11px] font-bold text-[var(--text-secondary)] hover:text-red-500"
                      >
                        Remove
                      </button>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      ) : null}

      {/* Curated Category Leaderboards */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {LEADERBOARD_TABS.map((tab) => {
          const active = (filters.leaderboard ?? "all") === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() =>
                setFilters((prev) => ({
                  ...prev,
                  leaderboard: tab.key,
                  sortBy:
                    tab.key === "top_value" && board.isMemberCoach
                      ? "value"
                      : tab.key === "instant_starters"
                        ? "overall"
                        : prev.sortBy,
                }))
              }
              className={
                "shrink-0 rounded-full border px-3.5 py-1.5 text-xs font-bold transition " +
                (active
                  ? "border-[var(--accent-stroke)] bg-[var(--accent-tint)] text-[var(--accent-primary)]"
                  : "border-[var(--border-main)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]")
              }
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Search, Archetype Fit Finder & Filters */}
      <section className="cd-card p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <input
            type="search"
            value={filters.query ?? ""}
            onChange={(e) => setFilters((prev) => ({ ...prev, query: e.target.value }))}
            placeholder="Search player, school, hometown..."
            className="min-h-[40px] rounded-xl border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] sm:col-span-2"
          />

          <select
            aria-label="Position filter"
            value={filters.position ?? "ALL"}
            onChange={(e) => setFilters((prev) => ({ ...prev, position: e.target.value }))}
            className="min-h-[40px] rounded-xl border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 text-xs font-semibold text-[var(--text-primary)]"
          >
            <option value="ALL">All Positions</option>
            {["QB", "HB", "WR", "TE", "OL", "EDGE", "DT", "LB", "CB", "S", "K", "P"].map((g) => (
              <option key={g} value={g}>
                {g} (Group)
              </option>
            ))}
            {board.filterOptions.positions.map((pos) => (
              <option key={pos} value={pos}>
                {pos}
              </option>
            ))}
          </select>

          <select
            aria-label="Archetype Fit Finder"
            value={filters.archetype ?? "ALL"}
            onChange={(e) => setFilters((prev) => ({ ...prev, archetype: e.target.value }))}
            className="min-h-[40px] rounded-xl border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 text-xs font-semibold text-[var(--text-primary)]"
          >
            <option value="ALL">Archetype Fit Finder (All)</option>
            {board.filterOptions.archetypes.map((arch) => (
              <option key={arch} value={arch}>
                {arch}
              </option>
            ))}
          </select>

          <select
            aria-label="Sort players"
            value={filters.sortBy ?? (board.isMemberCoach ? "value" : "stars")}
            onChange={(e) =>
              setFilters((prev) => ({
                ...prev,
                sortBy: e.target.value as PortalScoutFilters["sortBy"],
              }))
            }
            className="min-h-[40px] rounded-xl border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 text-xs font-semibold text-[var(--text-primary)]"
          >
            {board.isMemberCoach ? <option value="value">Sort: Value Score</option> : null}
            {board.isMemberCoach ? <option value="fit">Sort: Fit Score</option> : null}
            {board.isMemberCoach ? <option value="opportunity">Sort: Opportunity</option> : null}
            <option value="scout_score">Sort: ScoutScore</option>
            <option value="stars">Sort: Stars</option>
            <option value="overall">Sort: Overall (OVR)</option>
            <option value="desired_nil">Sort: Lowest NIL</option>
            <option value="national_rank">Sort: National Rank</option>
            <option value="name">Sort: Name</option>
          </select>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowMoreFilters((prev) => !prev)}
              className="min-h-[40px] flex-1 rounded-xl border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 text-xs font-bold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              {showMoreFilters ? "Less Filters" : "More Filters"}
            </button>
            <button
              type="button"
              onClick={resetFilters}
              className="min-h-[40px] rounded-xl border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 text-xs font-bold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              Reset
            </button>
          </div>
        </div>

        {showMoreFilters ? (
          <div className="mt-3 grid grid-cols-2 gap-2.5 border-t border-[var(--border-main)] pt-3 sm:grid-cols-3 lg:grid-cols-6">
            <select
              aria-label="Minimum stars"
              value={filters.minStars ?? 0}
              onChange={(e) => setFilters((prev) => ({ ...prev, minStars: Number(e.target.value) }))}
              className="min-h-[38px] rounded-xl border border-[var(--border-main)] bg-[var(--bg-elevated)] px-2.5 text-xs text-[var(--text-primary)]"
            >
              <option value={0}>Any Stars</option>
              <option value={5}>5 Stars</option>
              <option value={4}>4+ Stars</option>
              <option value={3}>3+ Stars</option>
            </select>

            <select
              aria-label="Minimum overall"
              value={filters.minOverall ?? 0}
              onChange={(e) => setFilters((prev) => ({ ...prev, minOverall: Number(e.target.value) }))}
              className="min-h-[38px] rounded-xl border border-[var(--border-main)] bg-[var(--bg-elevated)] px-2.5 text-xs text-[var(--text-primary)]"
            >
              <option value={0}>Any OVR</option>
              <option value={90}>90+ OVR</option>
              <option value={85}>85+ OVR</option>
              <option value={80}>80+ OVR</option>
              <option value={75}>75+ OVR</option>
            </select>

            <select
              aria-label="Class year"
              value={filters.classYear ?? "ALL"}
              onChange={(e) => setFilters((prev) => ({ ...prev, classYear: e.target.value }))}
              className="min-h-[38px] rounded-xl border border-[var(--border-main)] bg-[var(--bg-elevated)] px-2.5 text-xs text-[var(--text-primary)]"
            >
              <option value="ALL">All Class Years</option>
              <option value="FR">FR (4 yrs)</option>
              <option value="SO">SO (3 yrs)</option>
              <option value="JR">JR (2 yrs)</option>
              <option value="SR">SR (1 yr)</option>
              <option value="HS">HS (4 yrs)</option>
            </select>

            <select
              aria-label="Dev trait"
              value={filters.devTrait ?? "ALL"}
              onChange={(e) => setFilters((prev) => ({ ...prev, devTrait: e.target.value }))}
              className="min-h-[38px] rounded-xl border border-[var(--border-main)] bg-[var(--bg-elevated)] px-2.5 text-xs text-[var(--text-primary)]"
            >
              <option value="ALL">All Dev Traits</option>
              {["Elite", "Star", "Impact", "Normal"].map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>

            <select
              aria-label="Transfer from school"
              value={filters.transferFrom ?? "ALL"}
              onChange={(e) => setFilters((prev) => ({ ...prev, transferFrom: e.target.value }))}
              className="min-h-[38px] rounded-xl border border-[var(--border-main)] bg-[var(--bg-elevated)] px-2.5 text-xs text-[var(--text-primary)]"
            >
              <option value="ALL">All Previous Schools</option>
              {board.filterOptions.transferFromSchools.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>

            <select
              aria-label="Recruiting stage"
              value={filters.stage ?? "ALL"}
              onChange={(e) => setFilters((prev) => ({ ...prev, stage: e.target.value }))}
              className="min-h-[38px] rounded-xl border border-[var(--border-main)] bg-[var(--bg-elevated)] px-2.5 text-xs text-[var(--text-primary)]"
            >
              <option value="ALL">All Stages</option>
              {board.filterOptions.stages.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>

            <select
              aria-label="Home state"
              value={filters.state ?? "ALL"}
              onChange={(e) => setFilters((prev) => ({ ...prev, state: e.target.value }))}
              className="min-h-[38px] rounded-xl border border-[var(--border-main)] bg-[var(--bg-elevated)] px-2.5 text-xs text-[var(--text-primary)]"
            >
              <option value="ALL">All States</option>
              {board.filterOptions.states.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>

            <select
              aria-label="Member school in top schools"
              value={filters.memberInTopSchools ?? "all"}
              onChange={(e) =>
                setFilters((prev) => ({
                  ...prev,
                  memberInTopSchools: e.target.value as "all" | "yes" | "no",
                }))
              }
              className="min-h-[38px] rounded-xl border border-[var(--border-main)] bg-[var(--bg-elevated)] px-2.5 text-xs text-[var(--text-primary)]"
            >
              <option value="all">Member Interest: Any</option>
              <option value="yes">Member in Top Schools</option>
              <option value="no">No Member in Top Schools</option>
            </select>

            {board.isMemberCoach ? (
              <select
                aria-label="Compatibility filter"
                value={filters.compatibility ?? "all"}
                onChange={(e) =>
                  setFilters((prev) => ({
                    ...prev,
                    compatibility: e.target.value as "all" | CompatibilityTier,
                  }))
                }
                className="min-h-[38px] rounded-xl border border-[var(--border-main)] bg-[var(--bg-elevated)] px-2.5 text-xs text-[var(--text-primary)]"
              >
                <option value="all">Compatibility: All</option>
                <option value="great_fit">Great fit</option>
                <option value="solid_fit">Solid fit</option>
                <option value="risky">Risky</option>
                <option value="likely_lockout">Likely locks you out</option>
              </select>
            ) : null}

            {board.isMemberCoach ? (
              <label className="flex min-h-[38px] items-center gap-2 rounded-xl border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 text-xs font-semibold text-[var(--text-primary)]">
                <input
                  type="checkbox"
                  checked={filters.onlyShortlisted === true}
                  onChange={(e) =>
                    setFilters((prev) => ({ ...prev, onlyShortlisted: e.target.checked }))
                  }
                />
                Shortlisted only
              </label>
            ) : null}
          </div>
        ) : null}

        <div className="mt-3 flex items-center justify-between text-xs text-[var(--text-secondary)]">
          <span>
            Showing <strong className="text-[var(--text-primary)]">{filteredProspects.length}</strong>{" "}
            of {board.prospects.length} prospects
          </span>
          {compareKeys.length > 0 ? (
            <button
              type="button"
              onClick={() => setCompareOpen(true)}
              className="font-bold text-[var(--accent-primary)] hover:underline"
            >
              Compare selected ({compareKeys.length}/3)
            </button>
          ) : null}
        </div>
      </section>

      {/* Prospect Cards Grid */}
      {filteredProspects.length === 0 ? (
        <section className="cd-card p-8 text-center">
          <p className="text-sm font-bold text-[var(--text-primary)]">
            No prospects match these filters.
          </p>
          <button
            type="button"
            onClick={resetFilters}
            className="mt-3 rounded-xl border border-[var(--accent-stroke)] bg-[var(--accent-tint)] px-4 py-2 text-xs font-extrabold text-[var(--accent-primary)]"
          >
            Reset Filters
          </button>
        </section>
      ) : (
        <section className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {filteredProspects.slice(0, 90).map((prospect) => {
            const fit = liveFitByKey[String(prospect.prospectKey)];
            const scoutScore = fit?.scoutScore ?? computeScoutScore(prospect);
            const starred = shortlistedKeys.has(prospect.prospectKey);
            const comparing = compareKeys.includes(prospect.prospectKey);
            const otherMembers = prospect.memberSchoolsInRace.filter(
              (m) => m.teamKey !== board.coach?.teamKey,
            );
            const ratings = topRatingsList(prospect.ratings);

            return (
              <article
                key={prospect.prospectKey}
                className="cd-card flex flex-col justify-between gap-3 p-4 transition hover:border-[var(--accent-stroke)]"
              >
                <div>
                  {/* Top Row: Identity + OVR / Stars */}
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded-md bg-[var(--accent-tint)] px-2 py-0.5 text-[11px] font-black text-[var(--accent-primary)]">
                          {prospect.position}
                        </span>
                        <h3 className="text-base font-black text-[var(--text-primary)]">
                          {prospect.name}
                        </h3>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--text-secondary)]">
                        {simulatedReal && prospect.stars <= 0 ? null : (
                          <span className="font-semibold text-[var(--accent-primary)]">
                            {formatStars(prospect.stars)}
                          </span>
                        )}
                        {prospect.archetype ? <span>{prospect.archetype}</span> : null}
                        {simulatedReal && !prospect.classLabel ? null : <span>· {prospect.classLabel}</span>}
                        {prospect.height ? <span>· {formatHeight(prospect.height)}</span> : null}
                        {prospect.weight ? <span>{prospect.weight} lb</span> : null}
                      </div>
                    </div>

                    <div className="flex shrink-0 flex-col items-end">
                      {prospect.overall !== null ? (
                        <div className="rounded-xl border border-[var(--accent-stroke)] bg-[var(--accent-tint)] px-2.5 py-1 text-center">
                          <div className="text-[9px] font-extrabold uppercase tracking-wider text-[var(--text-muted)]">
                            OVR
                          </div>
                          <div className="text-lg font-black leading-none text-[var(--accent-primary)]">
                            {prospect.overall}
                          </div>
                        </div>
                      ) : (
                        <div className="rounded-xl border border-[var(--border-main)] bg-[var(--bg-elevated)] px-2.5 py-1 text-center">
                          <div className="text-[9px] font-extrabold uppercase tracking-wider text-[var(--text-muted)]">
                            SCOUT
                          </div>
                          <div className="text-lg font-black leading-none text-[var(--text-primary)]">
                            {scoutScore}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Origin, Stage, Dev Trait, Roster Reveal */}
                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                    {prospect.transferFrom ? (
                      <span className="rounded-full border border-[var(--border-main)] bg-[var(--bg-elevated)] px-2.5 py-0.5 font-semibold text-[var(--text-primary)]">
                        From {prospect.transferFrom}
                        {prospect.transferFromRank ? ` (#${prospect.transferFromRank})` : ""}
                      </span>
                    ) : null}
                    <span className="rounded-full border border-[var(--border-main)] bg-[var(--bg-elevated)] px-2.5 py-0.5 font-semibold text-[var(--text-secondary)]">
                      {prospect.stage}
                      {prospect.committedSchool ? ` · ${prospect.committedSchool}` : ""}
                    </span>
                    {prospect.devTrait ? (
                      <span
                        className={
                          "rounded-full border px-2.5 py-0.5 font-bold " +
                          (DEV_STYLE[prospect.devTrait] ?? DEV_STYLE.Normal)
                        }
                      >
                        {prospect.devTrait} Dev
                      </span>
                    ) : null}
                    {prospect.rosterMatched ? (
                      <span
                        title={prospect.rosterMatchSeasonNote ?? "Matched to dynasty roster archive"}
                        className="rounded-full border border-purple-500/35 bg-purple-500/10 px-2 py-0.5 font-bold text-purple-600 dark:text-purple-300"
                      >
                        Roster Reveal
                      </span>
                    ) : null}
                    {prospect.state ? (
                      <span className="text-[var(--text-muted)]">
                        {prospect.hometown ? `${prospect.hometown}, ` : ""}
                        {prospect.state}
                      </span>
                    ) : null}
                    {simulatedReal && !prospect.state && prospect.hometown ? (
                      <span className="text-[var(--text-muted)]">{prospect.hometown}</span>
                    ) : null}
                  </div>

                  {/* Value / Fit / Opportunity / ScoutScore Strip (Member Coaches) */}
                  {fit ? (
                    <div className="mt-3 grid grid-cols-4 gap-1.5 rounded-xl border border-[var(--border-main)] bg-[var(--bg-elevated)] p-2 text-center">
                      <div>
                        <div className="text-[9px] font-extrabold uppercase text-[var(--text-muted)]">
                          Value
                        </div>
                        <div className="text-sm font-black text-[var(--accent-primary)]">
                          {fit.valueScore}
                        </div>
                      </div>
                      <div>
                        <div className="text-[9px] font-extrabold uppercase text-[var(--text-muted)]">
                          Fit
                        </div>
                        <div className="text-sm font-black text-[var(--text-primary)]">
                          {fit.fitScore}
                        </div>
                      </div>
                      <div>
                        <div className="text-[9px] font-extrabold uppercase text-[var(--text-muted)]">
                          Opp
                        </div>
                        <div className="text-sm font-black text-[var(--text-primary)]">
                          {fit.opportunityScore}
                        </div>
                      </div>
                      <div>
                        <div className="text-[9px] font-extrabold uppercase text-[var(--text-muted)]">
                          Scout
                        </div>
                        <div className="text-sm font-black text-[var(--text-primary)]">
                          {fit.scoutScore}
                        </div>
                      </div>
                    </div>
                  ) : null}

                  {/* NIL Budget Fit */}
                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <div className="text-[var(--text-secondary)]">
                      Ask:{" "}
                      <strong className="text-[var(--text-primary)]">
                        {formatNilUnits(prospect.desiredNil)}
                      </strong>{" "}
                      <span className="text-[var(--text-muted)]">
                        (Exp. {prospect.expectedNil.toLocaleString()})
                      </span>
                    </div>
                    <span
                      className={
                        "rounded-full border px-2 py-0.5 text-[10px] font-bold " +
                        NIL_STYLE[prospect.nilBudgetFit]
                      }
                    >
                      {prospect.nilBudgetFitLabel}
                    </span>
                  </div>

                  {/* Key Ratings & Abilities when available */}
                  {ratings.length > 0 || prospect.abilities.length > 0 ? (
                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                      {ratings.map((r) => (
                        <span
                          key={r.key}
                          className="rounded-md border border-[var(--border-main)] bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--text-primary)]"
                        >
                          {prettyRatingKey(r.key)} {r.value}
                        </span>
                      ))}
                      {prospect.abilities.slice(0, 2).map((ab) => (
                        <span
                          key={ab.name}
                          className="rounded-md border border-[var(--accent-stroke)] bg-[var(--accent-tint)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--accent-primary)]"
                        >
                          {ab.tier === "Platinum" ? "★ " : ""}
                          {ab.name}
                        </span>
                      ))}
                    </div>
                  ) : null}

                  {/* Compatibility (Private Coach Context) */}
                  {fit ? (
                    <div className="mt-2.5 rounded-xl border border-[var(--border-main)] bg-[var(--bg-elevated)] p-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <span className="text-[10px] font-extrabold uppercase tracking-wider text-[var(--text-muted)]">
                          What he cares about most
                        </span>
                        <span
                          className={
                            "rounded-full border px-2 py-0.5 text-[10px] font-extrabold " +
                            COMPAT_STYLE[fit.compatibility.tier]
                          }
                        >
                          {fit.compatibility.badgeLabel}
                        </span>
                      </div>
                      <div className="mt-1 text-xs font-bold text-[var(--text-primary)]">
                        {fit.compatibility.plainLabel}
                        {fit.compatibility.schoolGrade ? (
                          <span className="ml-1.5 font-semibold text-[var(--text-secondary)]">
                            · Your school: {fit.compatibility.schoolGrade}
                            {fit.compatibility.schoolRank
                              ? ` (#${fit.compatibility.schoolRank})`
                              : ""}
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                        {fit.compatibility.explanation}
                      </p>
                    </div>
                  ) : prospect.dealbreaker ? (
                    <div className="mt-2 text-[11px] text-[var(--text-secondary)]">
                      Cares most about: <strong className="text-[var(--text-primary)]">{prospect.dealbreaker}</strong>
                    </div>
                  ) : null}

                  {/* Member Coach Heads-Up */}
                  {otherMembers.length > 0 ? (
                    <div className="mt-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                      Also in top schools:{" "}
                      {otherMembers
                        .map((m) => `${m.coachName} (${m.teamName})`)
                        .join(", ")}
                    </div>
                  ) : null}
                </div>

                {/* Card Actions */}
                <div className="flex items-center justify-between gap-2 border-t border-[var(--border-main)] pt-2.5">
                  <div className="flex items-center gap-1.5">
                    {fit ? (
                      <span className="text-[11px] font-semibold text-[var(--text-secondary)]">
                        {fit.needLabel} · {fit.archetypeFitLabel}
                      </span>
                    ) : (
                      <span className="text-[11px] text-[var(--text-muted)]">
                        {prospect.nationalRank ? `Natl #${prospect.nationalRank}` : simulatedReal ? "n/a" : "Unranked"}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => toggleCompare(prospect.prospectKey)}
                      className={
                        "min-h-[34px] rounded-lg border px-2.5 text-[11px] font-bold transition " +
                        (comparing
                          ? "border-[var(--accent-stroke)] bg-[var(--accent-tint)] text-[var(--accent-primary)]"
                          : "border-[var(--border-main)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]")
                      }
                    >
                      {comparing ? "Comparing" : "Compare"}
                    </button>

                    {board.isMemberCoach ? (
                      <button
                        type="button"
                        disabled={shortlistBusyKey === prospect.prospectKey}
                        onClick={() => toggleShortlist(prospect)}
                        className={
                          "min-h-[34px] rounded-lg border px-2.5 text-[11px] font-bold transition " +
                          (starred
                            ? "border-amber-500/50 bg-amber-500/15 text-amber-500"
                            : "border-[var(--border-main)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]")
                        }
                      >
                        {starred ? "★ Saved" : "☆ Star"}
                      </button>
                    ) : null}
                  </div>
                </div>
              </article>
            );
          })}
        </section>
      )}

      {/* Sticky Compare Bar */}
      {compareProspects.length > 0 ? (
        <div className="fixed bottom-4 left-1/2 z-40 flex w-[calc(100%-2rem)] max-w-2xl -translate-x-1/2 items-center justify-between gap-3 rounded-2xl border border-[var(--accent-stroke)] bg-[var(--bg-card)] px-4 py-3 shadow-2xl">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-black text-[var(--accent-primary)]">
              Compare ({compareProspects.length}/3):
            </span>
            {compareProspects.map((p) => (
              <span
                key={p.prospectKey}
                className="rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-2 py-0.5 font-semibold text-[var(--text-primary)]"
              >
                {p.name}
              </span>
            ))}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setCompareOpen(true)}
              className="rounded-xl border border-[var(--accent-stroke)] bg-[var(--accent-tint)] px-3.5 py-1.5 text-xs font-extrabold text-[var(--accent-primary)]"
            >
              Side by Side
            </button>
            <button
              type="button"
              onClick={() => {
                setCompareKeys([]);
                setCompareOpen(false);
              }}
              className="rounded-xl border border-[var(--border-main)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs font-bold text-[var(--text-secondary)]"
            >
              Clear
            </button>
          </div>
        </div>
      ) : null}

      {/* Side-by-Side Comparison Modal */}
      {compareOpen && compareProspects.length > 0 ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="Side-by-side player comparison"
        >
          <div className="cd-card max-h-[88vh] w-full max-w-4xl overflow-auto p-5">
            <div className="flex items-center justify-between gap-3 border-b border-[var(--border-main)] pb-3">
              <div>
                <h2 className="font-display text-2xl font-black uppercase text-[var(--text-primary)]">
                  Side-by-Side Comparison
                </h2>
                <p className="text-xs text-[var(--text-secondary)]">
                  Comparing {compareProspects.length} portal targets
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCompareOpen(false)}
                className="rounded-xl border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-bold text-[var(--text-primary)]"
              >
                Close
              </button>
            </div>

            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[540px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-main)]">
                    <th className="py-2 pr-3 font-bold text-[var(--text-muted)]">Metric</th>
                    {compareProspects.map((p) => (
                      <th key={p.prospectKey} className="px-3 py-2 font-black text-[var(--text-primary)]">
                        <div>{p.name}</div>
                        <div className="text-[11px] font-semibold text-[var(--text-secondary)]">
                          {p.position} · {p.archetype}
                        </div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-main)]">
                  <tr>
                    <td className="py-2 pr-3 font-semibold text-[var(--text-secondary)]">Stars / Class</td>
                    {compareProspects.map((p) => (
                      <td key={p.prospectKey} className="px-3 py-2 font-bold text-[var(--text-primary)]">
                        {displayStars(p.stars)} · {simulatedReal && !p.classLabel ? "n/a" : `${p.classLabel} (${p.yearsOfEligibility} yrs)`}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="py-2 pr-3 font-semibold text-[var(--text-secondary)]">OVR / Dev Trait</td>
                    {compareProspects.map((p) => (
                      <td key={p.prospectKey} className="px-3 py-2 font-bold text-[var(--text-primary)]">
                        {p.overall ?? "n/a"} OVR · {p.devTrait ?? "Unknown"}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="py-2 pr-3 font-semibold text-[var(--text-secondary)]">ScoutScore</td>
                    {compareProspects.map((p) => (
                      <td key={p.prospectKey} className="px-3 py-2 font-black text-[var(--accent-primary)]">
                        {liveFitByKey[String(p.prospectKey)]?.scoutScore ?? computeScoutScore(p)}
                      </td>
                    ))}
                  </tr>
                  {board.isMemberCoach ? (
                    <>
                      <tr>
                        <td className="py-2 pr-3 font-semibold text-[var(--text-secondary)]">
                          Value / Fit / Opp
                        </td>
                        {compareProspects.map((p) => {
                          const f = liveFitByKey[String(p.prospectKey)];
                          return (
                            <td key={p.prospectKey} className="px-3 py-2 font-bold text-[var(--text-primary)]">
                              {f ? `${f.valueScore} / ${f.fitScore} / ${f.opportunityScore}` : "n/a"}
                            </td>
                          );
                        })}
                      </tr>
                      <tr>
                        <td className="py-2 pr-3 font-semibold text-[var(--text-secondary)]">
                          Compatibility
                        </td>
                        {compareProspects.map((p) => {
                          const f = liveFitByKey[String(p.prospectKey)];
                          return (
                            <td key={p.prospectKey} className="px-3 py-2">
                              {f ? (
                                <div>
                                  <span className="font-bold text-[var(--text-primary)]">
                                    {f.compatibility.badgeLabel}
                                  </span>
                                  <div className="text-[11px] text-[var(--text-secondary)]">
                                    {f.compatibility.plainLabel}
                                    {f.compatibility.schoolGrade
                                      ? ` (${f.compatibility.schoolGrade})`
                                      : ""}
                                  </div>
                                </div>
                              ) : (
                                "n/a"
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    </>
                  ) : null}
                  <tr>
                    <td className="py-2 pr-3 font-semibold text-[var(--text-secondary)]">
                      Desired vs Expected NIL
                    </td>
                    {compareProspects.map((p) => (
                      <td key={p.prospectKey} className="px-3 py-2 text-[var(--text-primary)]">
                        <strong>{formatNilUnits(p.desiredNil)}</strong> vs {p.expectedNil.toLocaleString()} ({p.nilBudgetFitLabel})
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="py-2 pr-3 font-semibold text-[var(--text-secondary)]">From / Stage</td>
                    {compareProspects.map((p) => (
                      <td key={p.prospectKey} className="px-3 py-2 text-[var(--text-primary)]">
                        {p.transferFrom ?? "High School"} · {p.stage}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="py-2 pr-3 font-semibold text-[var(--text-secondary)]">Top Ratings</td>
                    {compareProspects.map((p) => {
                      const list = topRatingsList(p.ratings);
                      return (
                        <td key={p.prospectKey} className="px-3 py-2 text-[var(--text-primary)]">
                          {list.length > 0
                            ? list.map((r) => `${prettyRatingKey(r.key)} ${r.value}`).join(", ")
                            : "Not yet revealed"}
                        </td>
                      );
                    })}
                  </tr>
                  <tr>
                    <td className="py-2 pr-3 font-semibold text-[var(--text-secondary)]">Abilities</td>
                    {compareProspects.map((p) => (
                      <td key={p.prospectKey} className="px-3 py-2 text-[var(--text-primary)]">
                        {p.abilities.length > 0
                          ? p.abilities.map((a) => `${a.name} (${a.tier})`).join(", ")
                          : "None listed"}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="py-2 pr-3 font-semibold text-[var(--text-secondary)]">
                      Member Coaches in Race
                    </td>
                    {compareProspects.map((p) => (
                      <td key={p.prospectKey} className="px-3 py-2 text-[var(--text-primary)]">
                        {p.memberSchoolsInRace.length > 0
                          ? p.memberSchoolsInRace
                              .map((m) => `${m.coachName} (${m.teamName})`)
                              .join(", ")
                          : "None"}
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
