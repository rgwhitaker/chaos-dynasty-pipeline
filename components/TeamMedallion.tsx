/* eslint-disable @next/next/no-img-element */
export interface TeamMedallionProps {
  slug?: string;
  teamName: string;
  size?: number;
  loading?: "lazy" | "eager";
  decoding?: "async" | "sync" | "auto";
}

function teamInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "CF";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

export function TeamMedallion({ slug, teamName, size = 38, loading, decoding }: TeamMedallionProps) {
  const inner = Math.max(18, size - 10);
  return (
    <div
      style={{ width: size, height: size }}
      className="flex shrink-0 items-center justify-center rounded-[9px] border border-[var(--medallion-border)] bg-[var(--medallion-bg)]"
    >
      {slug ? (
        <img
          src={`/api/team-logo/${slug}`}
          alt={teamName}
          loading={loading}
          decoding={decoding}
          width={inner}
          height={inner}
          className="object-contain"
          style={{ width: inner, height: inner }}
        />
      ) : (
        <span className="font-mono-tabular text-[11px] font-bold text-[var(--text-secondary)]">
          {teamInitials(teamName)}
        </span>
      )}
    </div>
  );
}
