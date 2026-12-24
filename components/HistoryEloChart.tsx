"use client";

import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { STARTING_LINE_CALLOUT, type EloSeries } from "@/lib/website/historyHelpers";

/*
 * Zero dependency SVG line chart of coach Elo across seasons.
 * Each coach gets a theme token stroke plus its own dash pattern and marker
 * shape so lines stay distinguishable without relying on color alone.
 */
const COACH_STYLES: { stroke: string; dash?: string; marker: "circle" | "square" | "diamond" | "triangle" | "triDown" | "cross" | "plus" }[] = [
  { stroke: "var(--accent-primary)", marker: "circle" },
  { stroke: "var(--accent-secondary)", dash: "6 3", marker: "square" },
  { stroke: "var(--status-ready)", dash: "2 3", marker: "diamond" },
  { stroke: "var(--status-discord)", dash: "10 3 2 3", marker: "triangle" },
  { stroke: "var(--status-not)", dash: "4 2", marker: "triDown" },
  { stroke: "var(--text-primary)", dash: "1 4", marker: "cross" },
  { stroke: "var(--text-secondary)", dash: "8 2 2 2 2 2", marker: "plus" },
];

const W = 900;
const H = 380;
const PAD = { top: 28, right: 24, bottom: 56, left: 56 };

function Marker({ shape, x, y, color, size = 4.5 }: { shape: string; x: number; y: number; color: string; size?: number }) {
  const s = size;
  const common = { fill: "var(--bg-surface)", stroke: color, strokeWidth: 2 };
  switch (shape) {
    case "square":
      return <rect x={x - s} y={y - s} width={s * 2} height={s * 2} {...common} />;
    case "diamond":
      return <polygon points={x + "," + (y - s - 1) + " " + (x + s + 1) + "," + y + " " + x + "," + (y + s + 1) + " " + (x - s - 1) + "," + y} {...common} />;
    case "triangle":
      return <polygon points={x + "," + (y - s - 1) + " " + (x + s + 1) + "," + (y + s) + " " + (x - s - 1) + "," + (y + s)} {...common} />;
    case "triDown":
      return <polygon points={x + "," + (y + s + 1) + " " + (x + s + 1) + "," + (y - s) + " " + (x - s - 1) + "," + (y - s)} {...common} />;
    case "cross":
      return (
        <g stroke={color} strokeWidth={2.2}>
          <line x1={x - s} y1={y - s} x2={x + s} y2={y + s} />
          <line x1={x - s} y1={y + s} x2={x + s} y2={y - s} />
        </g>
      );
    case "plus":
      return (
        <g stroke={color} strokeWidth={2.2}>
          <line x1={x - s - 1} y1={y} x2={x + s + 1} y2={y} />
          <line x1={x} y1={y - s - 1} x2={x} y2={y + s + 1} />
        </g>
      );
    default:
      return <circle cx={x} cy={y} r={s} {...common} />;
  }
}

export function HistoryEloChart({ series, compact = false }: { series: EloSeries; compact?: boolean }) {
  const [hidden, setHidden] = useState<Set<number>>(new Set());
  const [active, setActive] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const points = series.points;
  const n = points.length;
  const visibleCoaches = series.coaches.filter((c) => !hidden.has(c.memberUserId));

  const { yMin, yMax } = useMemo(() => {
    let min = series.baseline;
    let max = series.baseline;
    for (const p of points) {
      for (const c of series.coaches) {
        const v = p.values[String(c.memberUserId)] ?? series.baseline;
        min = Math.min(min, v);
        max = Math.max(max, v);
      }
    }
    if (max - min < 80) {
      const mid = (max + min) / 2;
      min = mid - 40;
      max = mid + 40;
    } else {
      min -= 20;
      max += 20;
    }
    return { yMin: Math.floor(min / 10) * 10, yMax: Math.ceil(max / 10) * 10 };
  }, [points, series]);

  const innerW = W - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;
  const xAt = (i: number) => (n <= 1 ? PAD.left + innerW / 2 : PAD.left + (i * innerW) / (n - 1));
  const yAt = (v: number) => PAD.top + innerH - ((v - yMin) / (yMax - yMin)) * innerH;

  const yTicks: number[] = [];
  const step = yMax - yMin > 300 ? 50 : 20;
  for (let v = Math.ceil(yMin / step) * step; v <= yMax; v += step) yTicks.push(v);
  if (!yTicks.includes(series.baseline) && series.baseline >= yMin && series.baseline <= yMax) yTicks.push(series.baseline);
  yTicks.sort((a, b) => a - b);

  const labelEvery = n > 16 ? 4 : n > 9 ? 2 : 1;
  const jitter = (idx: number) => (!series.hasGames && series.coaches.length > 1 ? (idx - (series.coaches.length - 1) / 2) * 7 : 0);

  const nearest = (clientX: number) => {
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * W;
    let best = 0;
    let bestDist = Infinity;
    for (let i = 0; i < n; i += 1) {
      const d = Math.abs(xAt(i) - x);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    }
    setActive(best);
  };

  const onPointer = (e: PointerEvent<SVGSVGElement>) => nearest(e.clientX);

  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    if (e.key === "ArrowRight") {
      e.preventDefault();
      setActive((a) => Math.min(n - 1, (a ?? -1) + 1));
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      setActive((a) => Math.max(0, (a ?? n) - 1));
    } else if (e.key === "Home") {
      e.preventDefault();
      setActive(0);
    } else if (e.key === "End") {
      e.preventDefault();
      setActive(n - 1);
    } else if (e.key === "Escape") {
      setActive(null);
    }
  };

  const activePoint = active !== null ? points[active] : undefined;
  const readout = activePoint
    ? "Season " + activePoint.seasonNumber + " (" + activePoint.season + "), " + activePoint.label + ". " +
      visibleCoaches.map((c) => c.coachName + " " + (activePoint.values[String(c.memberUserId)] ?? series.baseline)).join(", ")
    : "Use left and right arrow keys to inspect Elo by week.";

  const toggle = (id: number) =>
    setHidden((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Toggle coaches">
        {series.coaches.map((c, idx) => {
          const style = COACH_STYLES[idx % COACH_STYLES.length];
          const on = !hidden.has(c.memberUserId);
          return (
            <button
              key={c.memberUserId}
              type="button"
              aria-pressed={on}
              onClick={() => toggle(c.memberUserId)}
              className={
                "inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-bold transition " +
                (on
                  ? "border-[var(--accent-stroke)] bg-[var(--bg-elevated)] text-[var(--text-primary)]"
                  : "border-[var(--border-main)] bg-[var(--bg-surface)] text-[var(--text-muted)] opacity-60")
              }
            >
              <svg width="18" height="12" viewBox="0 0 18 12" aria-hidden="true">
                <line x1="0" y1="6" x2="18" y2="6" stroke={style.stroke} strokeWidth="2" strokeDasharray={style.dash} />
                <Marker shape={style.marker} x={9} y={6} color={style.stroke} size={3} />
              </svg>
              {c.coachName}
            </button>
          );
        })}
      </div>

      <div className="relative w-full overflow-hidden rounded-xl border border-[var(--border-main)] bg-[var(--bg-surface)]">
        <svg
          ref={svgRef}
          viewBox={"0 0 " + W + " " + H}
          width="100%"
          role="img"
          aria-label="Multi-season Elo trends chart"
          tabIndex={0}
          onKeyDown={onKey}
          onPointerMove={onPointer}
          onPointerDown={onPointer}
          onPointerLeave={() => setActive(null)}
          className="block h-auto w-full outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
          style={{ minHeight: compact ? 220 : 280 }}
        >
          {yTicks.map((v) => {
            const base = v === series.baseline;
            return (
              <g key={v}>
                <line
                  x1={PAD.left}
                  x2={W - PAD.right}
                  y1={yAt(v)}
                  y2={yAt(v)}
                  stroke={base ? "var(--accent-primary)" : "var(--border-main)"}
                  strokeWidth={base ? 1.6 : 1}
                  strokeDasharray={base ? undefined : "3 4"}
                />
                <text x={PAD.left - 8} y={yAt(v) + 4} textAnchor="end" fontSize="12" fill="var(--text-muted)" className="font-mono-tabular">
                  {v}
                </text>
              </g>
            );
          })}

          {points.map((p, i) =>
            p.seasonBoundary ? (
              <g key={"b" + p.key}>
                <line x1={xAt(i)} x2={xAt(i)} y1={PAD.top} y2={PAD.top + innerH} stroke="var(--accent-secondary)" strokeWidth="1.2" strokeDasharray="4 4" />
                <text x={xAt(i) + 4} y={PAD.top + 12} fontSize="12" fill="var(--accent-secondary)" fontWeight="700">
                  {"Season " + p.seasonNumber}
                </text>
              </g>
            ) : null,
          )}

          {points.map((p, i) =>
            i % labelEvery === 0 || p.isBaseline || p.seasonBoundary ? (
              <text
                key={"x" + p.key}
                x={xAt(i)}
                y={H - PAD.bottom + 22}
                textAnchor={n <= 1 ? "middle" : i === 0 ? "start" : i === n - 1 ? "end" : "middle"}
                fontSize="12"
                fill="var(--text-secondary)"
              >
                {p.label}
              </text>
            ) : null,
          )}

          {series.coaches.map((c, idx) => {
            if (hidden.has(c.memberUserId)) return null;
            const style = COACH_STYLES[idx % COACH_STYLES.length];
            const coords = points.map((p, i) => ({
              x: xAt(i) + jitter(idx),
              y: yAt(p.values[String(c.memberUserId)] ?? series.baseline),
            }));
            return (
              <g key={c.memberUserId}>
                {coords.length > 1 ? (
                  <polyline
                    points={coords.map((q) => q.x + "," + q.y).join(" ")}
                    fill="none"
                    stroke={style.stroke}
                    strokeWidth="2.2"
                    strokeDasharray={style.dash}
                    strokeLinejoin="round"
                  />
                ) : null}
                {coords.map((q, i) => (
                  <Marker key={i} shape={style.marker} x={q.x} y={q.y} color={style.stroke} />
                ))}
              </g>
            );
          })}

          {!series.hasGames ? (
            <g>
              <rect
                x={W / 2 - 190}
                y={yAt(series.baseline) - 52}
                width="380"
                height="28"
                rx="8"
                fill="var(--accent-tint)"
                stroke="var(--accent-stroke)"
              />
              <text x={W / 2} y={yAt(series.baseline) - 33} textAnchor="middle" fontSize="14" fontWeight="700" fill="var(--accent-primary)">
                {STARTING_LINE_CALLOUT}
              </text>
            </g>
          ) : null}

          {active !== null ? (
            <line x1={xAt(active)} x2={xAt(active)} y1={PAD.top} y2={PAD.top + innerH} stroke="var(--text-muted)" strokeWidth="1" />
          ) : null}
        </svg>

        {activePoint ? (
          <div
            className="pointer-events-none absolute top-2 rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 py-2 text-xs shadow-[var(--card-shadow)]"
            style={{ left: Math.min(70, Math.max(2, (xAt(active ?? 0) / W) * 100)) + "%" }}
          >
            <div className="font-bold text-[var(--text-primary)]">
              Season {activePoint.seasonNumber} ({activePoint.season}) · {activePoint.label}
            </div>
            {visibleCoaches.map((c) => {
              const idx = series.coaches.findIndex((x) => x.memberUserId === c.memberUserId);
              return (
                <div key={c.memberUserId} className="flex items-center justify-between gap-3">
                  <span className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
                    <span className="inline-block h-2 w-2 rounded-full" style={{ background: COACH_STYLES[idx % COACH_STYLES.length].stroke }} />
                    {c.coachName}
                  </span>
                  <span className="font-mono-tabular font-bold text-[var(--text-primary)]">
                    {activePoint.values[String(c.memberUserId)] ?? series.baseline}
                  </span>
                </div>
              );
            })}
          </div>
        ) : null}
      </div>

      <p aria-live="polite" className="sr-only">
        {readout}
      </p>

      <table className="sr-only">
        <caption>Elo by coach and week</caption>
        <thead>
          <tr>
            <th scope="col">Period</th>
            {series.coaches.map((c) => (
              <th key={c.memberUserId} scope="col">{c.coachName}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {points.map((p) => (
            <tr key={p.key}>
              <th scope="row">Season {p.seasonNumber} {p.label}</th>
              {series.coaches.map((c) => (
                <td key={c.memberUserId}>{p.values[String(c.memberUserId)] ?? series.baseline}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
