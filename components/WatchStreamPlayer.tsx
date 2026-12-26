"use client";

export interface WatchStreamPlayerProps {
  embedUrl: string | null;
  title: string;
  fallbackUrl: string;
  platformLabel: string;
}

export function WatchStreamPlayer({ embedUrl, title, fallbackUrl, platformLabel }: WatchStreamPlayerProps) {
  if (!embedUrl) {
    return (
      <div className="flex aspect-video w-full flex-col items-center justify-center gap-2 rounded-xl border border-[var(--border-main)] bg-[var(--bg-elevated)] p-4 text-center">
        <p className="text-sm text-[var(--text-secondary)]">This {platformLabel} channel cannot be embedded here.</p>
        <a
          href={fallbackUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="rounded-lg bg-[var(--accent-primary)] px-3 py-1.5 text-sm font-bold text-white"
        >
          Open on {platformLabel}
        </a>
      </div>
    );
  }
  return (
    <div className="aspect-video w-full overflow-hidden rounded-xl border border-[var(--border-main)] bg-black">
      <iframe
        src={embedUrl}
        title={title}
        className="h-full w-full"
        allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
        allowFullScreen
        referrerPolicy="strict-origin-when-cross-origin"
      />
    </div>
  );
}

export function LiveBadge({ label = "Live" }: { label?: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-red-600 px-2 py-0.5 text-[10.5px] font-extrabold uppercase tracking-wider text-white">
      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" />
      {label}
    </span>
  );
}
