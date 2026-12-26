import type { CoachEloPoint } from "@/lib/coaches/types";

export interface CoachEloSparkChartProps {
  points: readonly CoachEloPoint[];
  coachName: string;
}

export function CoachEloSparkChart({ points, coachName }: CoachEloSparkChartProps) {
  if (points.length === 0) {
    return (
      <div className="cd-elevated rounded-xl px-4 py-8 text-center text-sm text-[var(--text-muted)]">
        No rated Elo games recorded for {coachName} yet. Ratings will populate as games are played.
      </div>
    );
  }

  const width = 680;
  const height = 220;
  const padLeft = 48;
  const padRight = 20;
  const padTop = 20;
  const padBottom = 34;

  const ratings = points.map((p) => p.rating);
  const rawMin = Math.min(...ratings, 1480);
  const rawMax = Math.max(...ratings, 1520);
  const minVal = Math.floor((rawMin - 15) / 10) * 10;
  const maxVal = Math.ceil((rawMax + 15) / 10) * 10;
  const span = Math.max(20, maxVal - minVal);

  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const xFor = (idx: number) =>
    points.length === 1 ? padLeft + plotW / 2 : padLeft + (idx / (points.length - 1)) * plotW;
  const yFor = (val: number) => padTop + (1 - (val - minVal) / span) * plotH;

  const pathD = points
    .map((pt, idx) => `${idx === 0 ? "M" : "L"} ${xFor(idx).toFixed(1)} ${yFor(pt.rating).toFixed(1)}`)
    .join(" ");

  const baselineY = yFor(1500);
  const ticks = [minVal, Math.round((minVal + maxVal) / 2), maxVal];

  return (
    <div className="w-full overflow-x-auto">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`${coachName} Elo rating chart`}
        className="h-auto w-full min-w-[320px]"
      >
        {ticks.map((tick) => {
          const y = yFor(tick);
          return (
            <g key={tick}>
              <line
                x1={padLeft}
                y1={y}
                x2={width - padRight}
                y2={y}
                stroke="var(--border-main)"
                strokeWidth="1"
              />
              <text
                x={padLeft - 8}
                y={y + 4}
                textAnchor="end"
                fontSize="10"
                fill="var(--text-muted)"
                className="font-mono-tabular"
              >
                {tick}
              </text>
            </g>
          );
        })}

        {1500 >= minVal && 1500 <= maxVal ? (
          <line
            x1={padLeft}
            y1={baselineY}
            x2={width - padRight}
            y2={baselineY}
            stroke="var(--accent-stroke)"
            strokeWidth="1"
            strokeDasharray="4 4"
          />
        ) : null}

        {points.length > 1 ? (
          <path
            d={pathD}
            fill="none"
            stroke="var(--accent-primary)"
            strokeWidth="2.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ) : null}

        {points.map((pt, idx) => {
          const cx = xFor(idx);
          const cy = yFor(pt.rating);
          const showLabel =
            points.length <= 8 || idx === 0 || idx === points.length - 1 || idx % Math.ceil(points.length / 6) === 0;
          return (
            <g key={`${pt.sequence}-${pt.weekLabel}`}>
              <circle
                cx={cx}
                cy={cy}
                r={idx === points.length - 1 ? 5 : 3.5}
                fill="var(--accent-primary)"
                stroke="var(--bg-card)"
                strokeWidth="1.5"
              >
                <title>{`${pt.weekLabel}: ${pt.rating} Elo`}</title>
              </circle>
              {showLabel ? (
                <text
                  x={cx}
                  y={height - 10}
                  textAnchor="middle"
                  fontSize="10"
                  fill="var(--text-muted)"
                >
                  {pt.weekLabel.length > 12 ? pt.weekLabel.slice(0, 12) : pt.weekLabel}
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
