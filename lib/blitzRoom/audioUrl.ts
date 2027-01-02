import { getSiteBaseUrl } from "@/lib/website/siteLinks";

export function blitzAudioDisplayUrl(
  episode: {
    id: string;
    episodeRevision?: number | null;
    audioUrl?: string | null;
    status?: string;
    isDryRun?: boolean;
  },
  options?: { absolute?: boolean; appUrl?: string | null },
): string | null {
  if (!episode.audioUrl) return null;
  if ((episode.status !== undefined && episode.status !== "delivered") || episode.isDryRun) {
    return episode.audioUrl;
  }
  const path =
    "/api/blitz-audio/" +
    encodeURIComponent(episode.id) +
    "?v=" +
    encodeURIComponent(String(episode.episodeRevision ?? 0));
  if (options?.absolute) {
    const base = (options.appUrl?.trim() || getSiteBaseUrl()).replace(/\/+$/, "");
    return base + path;
  }
  return path;
}
