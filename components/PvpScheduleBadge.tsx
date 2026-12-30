"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { DEFAULT_TIME_ZONE, formatTimeInZone, isValidTimeZone } from "@/lib/pvpScheduler/time";
import type { PvpStatus } from "@/lib/pvpScheduler/store";

export interface PvpScheduleBadgeProps {
  status: PvpStatus;
  scheduledAt: string | null;
  backupAt: string | null;
  viewerTimeZone?: string | null;
  availabilityHref?: string | null;
  closedReason?: string | null;
  played?: boolean;
}

export function PvpScheduleBadge({
  status,
  scheduledAt,
  backupAt,
  viewerTimeZone,
  availabilityHref,
  played,
}: PvpScheduleBadgeProps) {
  const [zone, setZone] = useState(isValidTimeZone(viewerTimeZone) ? viewerTimeZone : DEFAULT_TIME_ZONE);

  useEffect(() => {
    if (isValidTimeZone(viewerTimeZone)) {
      setZone(viewerTimeZone);
      return;
    }
    try {
      const browser = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (isValidTimeZone(browser)) setZone(browser);
    } catch {
      /* Keep the display fallback. */
    }
  }, [viewerTimeZone]);

  let content = null;
  if (scheduledAt && (status === "scheduled" || status === "closed")) {
    content = (
      <>
        <span className="font-semibold text-[var(--text-primary)]">Scheduled: {formatTimeInZone(scheduledAt, zone)}</span>
        {backupAt ? <span>Backup: {formatTimeInZone(backupAt, zone)}</span> : null}
      </>
    );
  } else if (status === "requested") {
    content = <span>Scheduling in progress</span>;
  } else if (status === "no_overlap") {
    content = <span>No shared time yet</span>;
  }
  if (!content) return null;

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--text-secondary)]">
      {content}
      {availabilityHref && !played ? (
        <Link href={availabilityHref} className="font-bold underline text-[var(--accent-primary)]">
          {status === "scheduled" ? "Update availability" : "Set availability"}
        </Link>
      ) : null}
    </div>
  );
}
