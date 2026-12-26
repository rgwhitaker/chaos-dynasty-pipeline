/* eslint-disable @next/next/no-img-element */
export interface CoachAvatarProps {
  name: string;
  avatarUrl?: string | null;
  size?: number;
  ring?: boolean;
  className?: string;
}

export function coachInitials(name: string): string {
  const clean = name.trim();
  if (!clean) return "CD";
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase();
  }
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function CoachAvatar({
  name,
  avatarUrl,
  size = 56,
  ring = true,
  className = "",
}: CoachAvatarProps) {
  const fontSize = Math.max(12, Math.round(size * 0.34));
  const borderClass = ring
    ? "border-2 border-[var(--accent-stroke)] shadow-sm"
    : "border border-[var(--border-main)]";

  return (
    <div
      style={{ width: size, height: size }}
      className={`relative flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-[var(--bg-elevated)] ${borderClass} ${className}`}
    >
      {avatarUrl ? (
        <img
          src={avatarUrl}
          alt={`${name} coach avatar`}
          width={size}
          height={size}
          className="h-full w-full object-cover"
        />
      ) : (
        <span
          style={{ fontSize }}
          className="font-display font-black uppercase tracking-wider text-[var(--accent-primary)] select-none"
        >
          {coachInitials(name)}
        </span>
      )}
    </div>
  );
}
