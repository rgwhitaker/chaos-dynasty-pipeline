"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  DEPTH_CHART_SLOTS,
  EXCLUSIVE_TABS,
  getSlotsForTab,
  isPlayerEligibleForSlot,
  type DepthChartSlotDef,
} from "@/lib/depthChart/slots";
import type {
  DepthChartApiPlayer,
  DepthChartResponsePayload,
  DepthChartSlotId,
  DepthChartSlots,
  DepthChartStrategy,
  DepthChartTab,
} from "@/lib/depthChart/types";
import { DepthChartTabs } from "./DepthChartTabs";
import { SlotCard } from "./SlotCard";
import { StrategyBar } from "./StrategyBar";

export interface DepthChartClientProps {
  previewTeamKey?: number | null;
}

interface RateLimitBanner {
  retryAfterSeconds: number;
  message: string;
}

export function DepthChartClient({ previewTeamKey = null }: DepthChartClientProps) {
  const [data, setData] = useState<DepthChartResponsePayload | null>(null);
  const [draftSlots, setDraftSlots] = useState<DepthChartSlots | null>(null);
  const [selectedStrategy, setSelectedStrategy] = useState<DepthChartStrategy>("balanced");
  const [coachNote, setCoachNote] = useState("");
  const [activeTab, setActiveTab] = useState<DepthChartTab>("offense");
  const [isDirty, setIsDirty] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<"optimize" | "save" | "reset" | "revert" | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [conflictActive, setConflictActive] = useState(false);
  const [rateLimitBanner, setRateLimitBanner] = useState<RateLimitBanner | null>(null);

  const loadState = useCallback(async () => {
    setLoading(true);
    setErrorMessage(null);
    setConflictActive(false);
    setRateLimitBanner(null);
    try {
      const url = previewTeamKey
        ? `/api/depth-chart?team=${encodeURIComponent(String(previewTeamKey))}`
        : "/api/depth-chart";
      const res = await fetch(url, { credentials: "same-origin", cache: "no-store" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMessage(body.error ?? "Could not load depth chart.");
        setData(null);
        return;
      }
      const payload = body as DepthChartResponsePayload;
      setData(payload);
      setDraftSlots(payload.slots);
      setSelectedStrategy(payload.strategy);
      setIsDirty(false);
    } catch {
      setErrorMessage("Network error while loading depth chart.");
    } finally {
      setLoading(false);
    }
  }, [previewTeamKey]);

  useEffect(() => {
    void loadState();
  }, [loadState]);

  const playerMap = useMemo(() => {
    const map = new Map<number, DepthChartApiPlayer>();
    for (const p of data?.roster ?? []) {
      map.set(p.playerKey, p);
    }
    return map;
  }, [data]);

  const tabSlots = useMemo(() => getSlotsForTab(activeTab), [activeTab]);

  const assignedInExclusiveTab = useMemo(() => {
    const set = new Set<number>();
    if (!draftSlots || !EXCLUSIVE_TABS.has(activeTab)) return set;
    for (const slot of tabSlots) {
      for (const key of draftSlots[slot.id] ?? []) {
        set.add(key);
      }
    }
    return set;
  }, [activeTab, draftSlots, tabSlots]);

  function getEligibleBenchForSlot(slot: DepthChartSlotDef): DepthChartApiPlayer[] {
    if (!data || !draftSlots) return [];
    const currentSet = new Set(draftSlots[slot.id] ?? []);
    const exclusive = EXCLUSIVE_TABS.has(slot.tab);
    return data.roster
      .filter((p) => {
        if (currentSet.has(p.playerKey)) return false;
        if (exclusive && assignedInExclusiveTab.has(p.playerKey)) return false;
        return isPlayerEligibleForSlot(p, slot);
      })
      .sort((a, b) => {
        if (a.injured !== b.injured) return a.injured ? 1 : -1;
        if (b.overall !== a.overall) return b.overall - a.overall;
        return b.speed - a.speed;
      });
  }

  function handleMove(slotId: DepthChartSlotId, fromIndex: number, toIndex: number) {
    if (!draftSlots || data?.readOnly) return;
    const list = [...(draftSlots[slotId] ?? [])];
    if (toIndex < 0 || toIndex >= list.length) return;
    const [moved] = list.splice(fromIndex, 1);
    list.splice(toIndex, 0, moved);
    setDraftSlots({ ...draftSlots, [slotId]: list });
    setIsDirty(true);
    setStatusMessage(null);
  }

  function handleSwap(slotId: DepthChartSlotId, index: number, replacementKey: number) {
    if (!draftSlots || data?.readOnly) return;
    const list = [...(draftSlots[slotId] ?? [])];
    if (index < 0 || index >= list.length) return;
    list[index] = replacementKey;
    setDraftSlots({ ...draftSlots, [slotId]: list });
    setIsDirty(true);
    setStatusMessage(null);
  }

  async function handleSave() {
    if (!data || !draftSlots || data.readOnly) return;
    setBusyAction("save");
    setErrorMessage(null);
    setStatusMessage(null);
    setConflictActive(false);
    try {
      const res = await fetch("/api/depth-chart", {
        method: "PUT",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slots: draftSlots, version: data.version }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.status === 409) {
        setConflictActive(true);
        setErrorMessage("Your depth chart changed in another tab. Reload to see the latest.");
        return;
      }
      if (!res.ok) {
        setErrorMessage(body.error ?? "Could not save depth chart.");
        return;
      }
      const updated = body as DepthChartResponsePayload;
      setData(updated);
      setDraftSlots(updated.slots);
      setIsDirty(false);
      setStatusMessage("Depth chart saved.");
    } catch {
      setErrorMessage("Network error while saving depth chart.");
    } finally {
      setBusyAction(null);
    }
  }

  async function saveDraftIfDirty(): Promise<number | null> {
    if (!data || !draftSlots || data.readOnly) return null;
    if (!isDirty) return data.version;
    try {
      const res = await fetch("/api/depth-chart", {
        method: "PUT",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slots: draftSlots, version: data.version }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.status === 409) {
        setConflictActive(true);
        setErrorMessage("Your depth chart changed in another tab. Reload to see the latest.");
        return null;
      }
      if (!res.ok) {
        setErrorMessage(body.error ?? "Could not save depth chart.");
        return null;
      }
      const updated = body as DepthChartResponsePayload;
      setData(updated);
      setDraftSlots(updated.slots);
      setIsDirty(false);
      return updated.version;
    } catch {
      setErrorMessage("Network error while saving depth chart.");
      return null;
    }
  }

  async function handleOptimize(forceRegenerate: boolean, deterministicOnly = false) {
    if (!data || data.readOnly) return;
    setBusyAction("optimize");
    setErrorMessage(null);
    setStatusMessage(null);
    setConflictActive(false);
    setRateLimitBanner(null);
    try {
      const activeVersion = await saveDraftIfDirty();
      if (activeVersion === null) return;
      const res = await fetch("/api/depth-chart/optimize", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          strategy: selectedStrategy,
          forceRegenerate,
          coachNote,
          deterministicOnly,
          version: activeVersion,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.status === 409) {
        setConflictActive(true);
        setErrorMessage("Your depth chart changed in another tab. Reload to see the latest.");
        return;
      }
      if (res.status === 429) {
        const retryAfter = Number(body.retryAfterSeconds ?? 60);
        setRateLimitBanner({
          retryAfterSeconds: retryAfter,
          message:
            body.error ??
            `AI rate limit reached. Wait ${retryAfter}s or apply the rules based order.`,
        });
        if (body.rateLimit) {
          setData((prev) => (prev ? { ...prev, rateLimit: body.rateLimit } : prev));
        }
        return;
      }
      if (!res.ok) {
        setErrorMessage(body.error ?? "Could not optimize depth chart.");
        return;
      }

      setData((prev) =>
        prev
          ? {
              ...prev,
              slots: body.slots,
              aiSlots: body.aiSlots,
              strategy: body.strategy,
              rationale: body.rationale,
              summary: body.summary,
              aiSource: body.source === "grok" ? "grok" : body.source === "deterministic" ? "deterministic" : prev.aiSource,
              isCustomEdited: body.isCustomEdited,
              version: body.version,
              rosterHash: body.rosterHash,
              aiStale: body.aiStale,
              rateLimit: body.rateLimit,
              previousOrder: body.previousOrder ?? prev.previousOrder,
            }
          : prev,
      );
      setDraftSlots(body.slots);
      setIsDirty(false);
      const baseMsg = body.note
        ? String(body.note)
        : body.source === "cache"
          ? "Loaded cached AI depth chart."
          : body.source === "grok"
            ? "AI depth chart generated and saved."
            : "Rules based depth chart applied and saved.";
      const revertHint = body.previousOrder?.available
        ? " You can use Revert to Previous Order to go back."
        : "";
      setStatusMessage(`${baseMsg}${revertHint}`);
    } catch {
      setErrorMessage("Network error while optimizing depth chart.");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleReset() {
    if (!data || data.readOnly) return;
    setBusyAction("reset");
    setErrorMessage(null);
    setStatusMessage(null);
    setConflictActive(false);
    try {
      const activeVersion = await saveDraftIfDirty();
      if (activeVersion === null) return;
      const res = await fetch("/api/depth-chart/reset", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ version: activeVersion }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.status === 409) {
        setConflictActive(true);
        setErrorMessage("Your depth chart changed in another tab. Reload to see the latest.");
        return;
      }
      if (!res.ok) {
        setErrorMessage(body.error ?? "Could not reset depth chart.");
        return;
      }
      const updated = body as DepthChartResponsePayload;
      setData(updated);
      setDraftSlots(updated.slots);
      setIsDirty(false);
      const revertHint = updated.previousOrder?.available
        ? " You can use Revert to Previous Order to go back."
        : "";
      setStatusMessage(`Reset to recommended depth chart.${revertHint}`);
    } catch {
      setErrorMessage("Network error while resetting depth chart.");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRevert() {
    if (!data || data.readOnly) return;
    setBusyAction("revert");
    setErrorMessage(null);
    setStatusMessage(null);
    setConflictActive(false);
    const priorReason = data.previousOrder?.reason ?? null;
    try {
      const activeVersion = await saveDraftIfDirty();
      if (activeVersion === null) return;
      const res = await fetch("/api/depth-chart/revert", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ version: activeVersion }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.status === 409) {
        if (body.current) {
          setConflictActive(true);
        }
        setErrorMessage(body.error ?? "Could not revert depth chart.");
        return;
      }
      if (!res.ok) {
        setErrorMessage(body.error ?? "Could not revert depth chart.");
        return;
      }
      const updated = body as DepthChartResponsePayload & { revert?: { rosterAdjusted?: boolean } };
      setData(updated);
      setDraftSlots(updated.slots);
      setSelectedStrategy(updated.strategy);
      setIsDirty(false);
      const baseToast =
        priorReason === "revert"
          ? "Switched back to the other saved order."
          : priorReason === "reset"
            ? "Restored your previous order from before Reset to AI."
            : "Restored your previous order from before AI optimize.";
      const adjustedNote = updated.revert?.rosterAdjusted
        ? " Some players who left your roster were removed."
        : "";
      setStatusMessage(`${baseToast}${adjustedNote}`);
    } catch {
      setErrorMessage("Network error while reverting depth chart.");
    } finally {
      setBusyAction(null);
    }
  }

  if (loading) {
    return (
      <div className="cd-card p-8 text-center text-sm text-[var(--text-secondary)]">
        Loading your depth chart...
      </div>
    );
  }

  if (!data || !draftSlots) {
    return (
      <div className="cd-card flex flex-col items-center gap-3 p-8 text-center">
        <p className="text-sm font-semibold text-red-400">
          {errorMessage ?? "Could not load depth chart."}
        </p>
        <button
          type="button"
          onClick={() => void loadState()}
          className="min-h-[44px] rounded-xl border border-[var(--accent-stroke)] bg-[var(--accent-tint)] px-4 text-xs font-extrabold text-[var(--accent-primary)]"
        >
          Retry
        </button>
      </div>
    );
  }

  const unassignedPlayers = data.unassignedPlayerKeys
    .map((key) => playerMap.get(key))
    .filter((p): p is DepthChartApiPlayer => Boolean(p));

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-[var(--accent-primary)]">
            Season {data.seasonYear} · {data.team.coachDisplayName}
          </div>
          <h1 className="font-display mt-1 text-3xl font-black uppercase leading-none tracking-wide text-[var(--text-primary)] sm:text-4xl">
            {data.team.teamName} Depth Chart
          </h1>
        </div>
        <div className="text-xs font-semibold text-[var(--text-muted)]">
          {data.roster.length} players · {DEPTH_CHART_SLOTS.length} CFB 27 slots
        </div>
      </div>

      {data.readOnly ? (
        <div
          role="status"
          className="rounded-xl border border-[var(--accent-stroke)] bg-[var(--accent-tint)]/35 px-4 py-3 text-xs font-bold text-[var(--accent-primary)]"
        >
          Commissioner preview, read only
        </div>
      ) : null}

      {errorMessage ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-xs font-semibold text-red-300"
        >
          <span>{errorMessage}</span>
          {conflictActive ? (
            <button
              type="button"
              onClick={() => void loadState()}
              className="min-h-[44px] rounded-lg border border-red-400/60 bg-red-500/20 px-3 text-xs font-extrabold text-red-200"
            >
              Reload
            </button>
          ) : null}
        </div>
      ) : null}

      {rateLimitBanner ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs font-semibold text-amber-200"
        >
          <span>
            {rateLimitBanner.message} (wait {rateLimitBanner.retryAfterSeconds}s)
          </span>
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => void handleOptimize(false, true)}
            className="min-h-[44px] rounded-lg border border-amber-400/60 bg-amber-500/20 px-3 text-xs font-extrabold text-amber-100"
          >
            Use rules based order
          </button>
        </div>
      ) : null}

      {statusMessage ? (
        <div
          role="status"
          className="rounded-xl border border-[var(--accent-stroke)] bg-[var(--accent-tint)]/25 px-4 py-2.5 text-xs font-semibold text-[var(--text-primary)]"
        >
          {statusMessage}
        </div>
      ) : null}

      <StrategyBar
        selectedStrategy={selectedStrategy}
        coachNote={coachNote}
        isDirty={isDirty}
        isCustomEdited={data.isCustomEdited}
        aiStale={data.aiStale}
        readOnly={data.readOnly}
        busyAction={busyAction}
        rateLimit={data.rateLimit}
        previousOrder={data.previousOrder}
        onSelectStrategy={setSelectedStrategy}
        onCoachNoteChange={setCoachNote}
        onOptimize={(force) => void handleOptimize(force, false)}
        onReset={() => void handleReset()}
        onRevert={() => void handleRevert()}
        onSave={() => void handleSave()}
      />

      {data.summary ? (
        <section className="cd-card border-l-[4px] border-l-[var(--accent-stroke)] px-4 py-3">
          <div className="text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-[var(--accent-primary)]">
            {data.aiSource === "grok" ? "AI Identity Summary" : "Rules Based Summary"}
          </div>
          <p className="mt-1 text-sm text-[var(--text-primary)]">{data.summary}</p>
        </section>
      ) : null}

      <DepthChartTabs activeTab={activeTab} onSelectTab={setActiveTab} />

      <div
        id={`depth-panel-${activeTab}`}
        role="tabpanel"
        aria-labelledby={`depth-tab-${activeTab}`}
        className="grid grid-cols-1 gap-4 lg:grid-cols-2"
      >
        {tabSlots.map((slot) => (
          <SlotCard
            key={slot.id}
            slot={slot}
            assignedKeys={draftSlots[slot.id] ?? []}
            playerMap={playerMap}
            eligibleBench={getEligibleBenchForSlot(slot)}
            rationaleItems={data.rationale.filter((item) => item.slot === slot.id)}
            readOnly={data.readOnly}
            onMove={(from, to) => handleMove(slot.id, from, to)}
            onSwap={(idx, replacement) => handleSwap(slot.id, idx, replacement)}
          />
        ))}
      </div>

      {unassignedPlayers.length > 0 ? (
        <section className="cd-card p-4">
          <h2 className="font-display text-lg font-black uppercase tracking-wide text-[var(--text-primary)]">
            Unassigned Bench &amp; Reserves ({unassignedPlayers.length})
          </h2>
          <div className="mt-3 flex flex-wrap gap-2">
            {unassignedPlayers.map((p) => (
              <span
                key={p.playerKey}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs text-[var(--text-secondary)]"
              >
                <span className="font-mono-tabular text-[var(--text-muted)]">#{p.jersey}</span>
                <span className="font-bold text-[var(--text-primary)]">{p.name}</span>
                <span>{p.position}</span>
                <span className="font-mono-tabular font-semibold">{p.overall} OVR</span>
                {p.injured ? <span className="text-red-400 font-bold">Injured</span> : null}
              </span>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
