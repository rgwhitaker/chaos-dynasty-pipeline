import { NextRequest, NextResponse } from "next/server";
import { getLeagueConfig } from "@/bot/config";
import { getSeasonContextService } from "@/bot/seasonContext";
import { getBlitzRoomStore } from "@/bot/store/blitzRoomStore";
import {
  buildPodcastRssXml,
  isFeedUnlisted,
  isRssTokenValid,
} from "@/lib/blitzRoom/rss";
import { hasSupabaseServiceCredentials } from "@/lib/supabase/service";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  if (process.env.PODCAST_FEED_ENABLED === "false") {
    return new NextResponse("Podcast feed disabled.", {
      status: 404,
      headers: { "Cache-Control": "no-store" },
    });
  }

  const accessConfig = {
    token: process.env.PODCAST_RSS_TOKEN ?? null,
    isPublic: process.env.PODCAST_RSS_PUBLIC === "true",
  };
  const unlisted = isFeedUnlisted(accessConfig);
  const providedToken = request.nextUrl.searchParams.get("token");

  if (!isRssTokenValid(providedToken, accessConfig)) {
    return new NextResponse("", {
      status: 401,
      headers: { "Cache-Control": "no-store" },
    });
  }

  const appUrl = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (!appUrl) {
    return new NextResponse("NEXT_PUBLIC_APP_URL is required to generate absolute podcast feed URLs.", {
      status: 503,
      headers: { "Cache-Control": "no-store" },
    });
  }

  const [episodes, seasons] = hasSupabaseServiceCredentials()
    ? await Promise.all([
        getBlitzRoomStore().listDeliveredEpisodeSummaries({ limit: 300 }).catch(() => []),
        getSeasonContextService().listSeasons(getLeagueConfig().dynastyId).catch(() => []),
      ])
    : [[], []];

  const seasonNumbersByYear =
    seasons.length > 0
      ? new Map<number, number>(seasons.map((s) => [s.seasonYear, s.seasonNumber]))
      : undefined;

  const xml = buildPodcastRssXml({
    appUrl,
    episodes,
    author: process.env.PODCAST_AUTHOR ?? "Chaos Dynasty",
    ownerEmail: process.env.PODCAST_OWNER_EMAIL ?? null,
    unlisted,
    seasonNumbersByYear,
  });

  return new NextResponse(xml, {
    status: 200,
    headers: {
      "Content-Type": "application/rss+xml; charset=utf-8",
      "Cache-Control": unlisted ? "no-store" : "public, max-age=900",
    },
  });
}
