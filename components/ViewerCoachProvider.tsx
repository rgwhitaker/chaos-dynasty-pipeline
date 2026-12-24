"use client";

import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import type { ViewerCoach } from "@/lib/auth/webSession";

export const DEFAULT_VIEWER_COACH: ViewerCoach = {
  configured: false,
  signedIn: false,
  discordUserId: null,
  displayName: null,
  teamKey: null,
  teamName: null,
  teamSlug: null,
  logoSlug: null,
  isCommissioner: false,
};

type Listener = (viewer: ViewerCoach) => void;

let cachedViewer: ViewerCoach | null = null;
let inflightPromise: Promise<ViewerCoach> | null = null;
const listeners = new Set<Listener>();

function notifyAll(next: ViewerCoach) {
  cachedViewer = next;
  for (const listener of listeners) {
    listener(next);
  }
}

export async function fetchViewerCoach(force: boolean = false): Promise<ViewerCoach> {
  if (!force && cachedViewer) return cachedViewer;
  if (!force && inflightPromise) return inflightPromise;

  inflightPromise = fetch("/api/auth/discord/me", {
    method: "GET",
    cache: "no-store",
    credentials: "same-origin",
  })
    .then(async (res) => {
      if (!res.ok) return DEFAULT_VIEWER_COACH;
      const data = (await res.json()) as Partial<ViewerCoach>;
      return {
        configured: Boolean(data.configured),
        signedIn: Boolean(data.signedIn),
        discordUserId: typeof data.discordUserId === "string" ? data.discordUserId : null,
        displayName: typeof data.displayName === "string" ? data.displayName : null,
        teamKey: typeof data.teamKey === "number" ? data.teamKey : null,
        teamName: typeof data.teamName === "string" ? data.teamName : null,
        teamSlug: typeof data.teamSlug === "string" ? data.teamSlug : null,
        logoSlug: typeof data.logoSlug === "string" ? data.logoSlug : null,
        isCommissioner: Boolean(data.isCommissioner),
      } satisfies ViewerCoach;
    })
    .catch(() => DEFAULT_VIEWER_COACH)
    .then((viewer) => {
      inflightPromise = null;
      notifyAll(viewer);
      return viewer;
    });

  return inflightPromise;
}

export function resetViewerCoachCache(configured: boolean = true) {
  inflightPromise = null;
  notifyAll({
    ...DEFAULT_VIEWER_COACH,
    configured,
  });
}

const ViewerCoachContext = createContext<ViewerCoach | null>(null);

export function ViewerCoachProvider({ children }: { children: ReactNode }) {
  const [viewer, setViewer] = useState<ViewerCoach>(() => cachedViewer ?? DEFAULT_VIEWER_COACH);

  useEffect(() => {
    listeners.add(setViewer);
    void fetchViewerCoach();
    return () => {
      listeners.delete(setViewer);
    };
  }, []);

  return (
    <ViewerCoachContext.Provider value={viewer}>
      {children}
    </ViewerCoachContext.Provider>
  );
}

export function useViewerCoach(): ViewerCoach {
  const fromContext = useContext(ViewerCoachContext);
  const [localViewer, setLocalViewer] = useState<ViewerCoach>(
    () => fromContext ?? cachedViewer ?? DEFAULT_VIEWER_COACH,
  );

  useEffect(() => {
    if (fromContext !== null) return;
    listeners.add(setLocalViewer);
    void fetchViewerCoach();
    return () => {
      listeners.delete(setLocalViewer);
    };
  }, [fromContext]);

  return fromContext ?? localViewer;
}

export function isViewerTeam(
  viewer: ViewerCoach,
  target: { teamKey?: number | null; teamSlug?: string | null; teamName?: string | null },
): boolean {
  if (!viewer.signedIn) return false;
  if (
    viewer.teamKey !== null &&
    typeof target.teamKey === "number" &&
    viewer.teamKey === target.teamKey
  ) {
    return true;
  }
  if (
    viewer.teamSlug &&
    target.teamSlug &&
    viewer.teamSlug.toLowerCase() === target.teamSlug.toLowerCase()
  ) {
    return true;
  }
  if (
    viewer.teamName &&
    target.teamName &&
    viewer.teamName.toLowerCase() === target.teamName.toLowerCase()
  ) {
    return true;
  }
  return false;
}

export function YouBadge() {
  return (
    <span className="inline-flex items-center rounded-full border border-[var(--accent-stroke)] bg-[var(--accent-tint)] px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-[var(--accent-primary)]">
      You
    </span>
  );
}
