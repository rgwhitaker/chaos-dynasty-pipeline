import { headers } from "next/headers";
import { getWebSession } from "@/lib/auth/webSession";
import { actorFromViewer, SIGNED_OUT_ACTOR } from "./access";
import {
  buildLiveEmbedUrl,
  buildVodEmbedUrl,
  channelPageUrl,
  embedParents,
  PLATFORM_LABELS,
  type StreamPlatform,
} from "./channels";
import { detectionAvailability, type DetectionAvailability } from "./detection";
import { loadWatchLeague, type WatchCoach, type WatchGame, type WatchLeague } from "./league";
import { activeLiveRows, refreshDetectedLive, type ActiveLive } from "./live";
import { isLeagueMember, isPollLocked, pollLockReason, REACTIONS, type ReactionKey, type WatchActor } from "./rules";
import { getWatchPartyStore, type VodRow } from "./store";

export interface StreamLinkView {
  platform: StreamPlatform;
  platformLabel: string;
  handle: string;
  url: string;
  embedUrl: string | null;
  live: boolean;
  liveTitle: string | null;
}

export interface CoachStreamView {
  discordUserId: string | null;
  coachName: string;
  teamName: string;
  logoSlug: string;
  accent: string;
  streams: StreamLinkView[];
  live: boolean;
}

export interface PollView {
  homeVotes: number;
  awayVotes: number;
  total: number;
  myPick: "home" | "away" | null;
  locked: boolean;
  lockReason: "final" | "week_passed" | null;
  correctPick: "home" | "away" | "tie" | null;
}

export interface ReactionView {
  key: ReactionKey;
  count: number;
  mine: boolean;
}

export interface VodView {
  id: string;
  gameKey: number;
  platform: StreamPlatform;
  platformLabel: string;
  url: string;
  embedUrl: string | null;
  title: string | null;
  coachName: string | null;
  gameLabel: string | null;
  weekLabel: string | null;
  createdAt: string;
}

export interface GameCardView {
  gameKey: number;
  weekLabel: string;
  weekIndex: number;
  date: string;
  played: boolean;
  home: WatchGame["home"];
  away: WatchGame["away"];
  homeStreams: StreamLinkView[];
  awayStreams: StreamLinkView[];
  live: boolean;
  line: WatchGame["line"];
  preview: WatchGame["preview"];
  headToHead: WatchGame["headToHead"];
}

export interface ViewerView {
  signedIn: boolean;
  loginConfigured: boolean;
  isMember: boolean;
  isCoach: boolean;
  isCommissioner: boolean;
  discordUserId: string | null;
  displayName: string | null;
}

export interface WatchPageData {
  nav: WatchLeague["nav"];
  currentWeekIndex: number | null;
  slateLabel: string;
  slateIsCurrentWeek: boolean;
  liveNow: Array<CoachStreamView & { gameKey: number | null; gameLabel: string | null }>;
  slate: GameCardView[];
  upcoming: GameCardView[];
  recentResults: GameCardView[];
  vods: VodView[];
  coaches: CoachStreamView[];
  viewer: ViewerView;
  detection: DetectionAvailability;
  storageReady: boolean;
  apiAvailable: boolean;
}

export interface WatchRoomData {
  nav: WatchLeague["nav"];
  game: WatchGame;
  homeStreams: StreamLinkView[];
  awayStreams: StreamLinkView[];
  liveStreams: Array<StreamLinkView & { coachName: string; teamName: string }>;
  poll: PollView;
  reactions: ReactionView[];
  vods: VodView[];
  viewer: ViewerView;
  canAddVod: boolean;
  chatChannelHint: string;
}

export async function requestEmbedParents(): Promise<string[]> {
  try {
    const h = await headers();
    const host = h.get("x-forwarded-host") ?? h.get("host");
    return embedParents(host);
  } catch {
    return embedParents(null);
  }
}

async function viewerInfo(): Promise<{ viewer: ViewerView; actor: WatchActor }> {
  const session = await getWebSession().catch(() => null);
  if (!session) {
    return {
      viewer: {
        signedIn: false,
        loginConfigured: false,
        isMember: false,
        isCoach: false,
        isCommissioner: false,
        discordUserId: null,
        displayName: null,
      },
      actor: SIGNED_OUT_ACTOR,
    };
  }
  const actor = actorFromViewer(session);
  return {
    viewer: {
      signedIn: session.signedIn,
      loginConfigured: session.configured,
      isMember: isLeagueMember(actor),
      isCoach: actor.isLeagueCoach,
      isCommissioner: actor.isCommissioner,
      discordUserId: session.discordUserId,
      displayName: session.displayName,
    },
    actor,
  };
}

function gameLabel(game: WatchGame | undefined): string | null {
  if (!game) return null;
  return game.away.coach.coachName + " vs " + game.home.coach.coachName;
}

interface StreamContext {
  channelsByCoach: Map<string, StreamLinkView[]>;
  liveByCoach: Map<string, ActiveLive[]>;
}

function buildStreamContext(
  league: WatchLeague,
  channels: Awaited<ReturnType<NonNullable<ReturnType<typeof getWatchPartyStore>>["listChannels"]>>,
  live: ActiveLive[],
  parents: string[],
): StreamContext {
  const liveKeys = new Set(live.map((l) => l.discordUserId + ":" + l.platform));
  const liveTitle = new Map(live.map((l) => [l.discordUserId + ":" + l.platform, l.title]));
  const channelsByCoach = new Map<string, StreamLinkView[]>();
  for (const c of channels) {
    const key = c.discordUserId + ":" + c.platform;
    const view: StreamLinkView = {
      platform: c.platform,
      platformLabel: PLATFORM_LABELS[c.platform],
      handle: c.handle,
      url: c.url || channelPageUrl(c.platform, c.handle),
      embedUrl: buildLiveEmbedUrl({ platform: c.platform, handle: c.handle, youtubeChannelId: c.youtubeChannelId }, parents),
      live: liveKeys.has(key),
      liveTitle: liveTitle.get(key) ?? null,
    };
    const list = channelsByCoach.get(c.discordUserId) ?? [];
    list.push(view);
    channelsByCoach.set(c.discordUserId, list);
  }
  const liveByCoach = new Map<string, ActiveLive[]>();
  for (const l of live) {
    const list = liveByCoach.get(l.discordUserId) ?? [];
    list.push(l);
    liveByCoach.set(l.discordUserId, list);
  }
  void league;
  return { channelsByCoach, liveByCoach };
}

function streamsFor(coach: WatchCoach, ctx: StreamContext): StreamLinkView[] {
  if (!coach.discordUserId) return [];
  return ctx.channelsByCoach.get(coach.discordUserId) ?? [];
}

function coachIsLive(coach: WatchCoach, ctx: StreamContext): boolean {
  return Boolean(coach.discordUserId && (ctx.liveByCoach.get(coach.discordUserId)?.length ?? 0) > 0);
}

function toGameCard(game: WatchGame, ctx: StreamContext): GameCardView {
  return {
    gameKey: game.gameKey,
    weekLabel: game.weekLabel,
    weekIndex: game.weekIndex,
    date: game.date,
    played: game.played,
    home: game.home,
    away: game.away,
    homeStreams: streamsFor(game.home.coach, ctx),
    awayStreams: streamsFor(game.away.coach, ctx),
    live: coachIsLive(game.home.coach, ctx) || coachIsLive(game.away.coach, ctx),
    line: game.line,
    preview: game.preview,
    headToHead: game.headToHead,
  };
}

function toCoachView(coach: WatchCoach, ctx: StreamContext): CoachStreamView {
  return {
    discordUserId: coach.discordUserId,
    coachName: coach.coachName,
    teamName: coach.teamName,
    logoSlug: coach.logoSlug,
    accent: coach.accent,
    streams: streamsFor(coach, ctx),
    live: coachIsLive(coach, ctx),
  };
}

function vodViews(vods: VodRow[], league: WatchLeague, parents: string[]): VodView[] {
  return vods.map((v) => {
    const game = league.games.find((g) => g.gameKey === v.gameKey);
    const coach = league.coaches.find((c) => c.discordUserId === v.discordUserId);
    const kickChannel = v.platform === "kick" ? v.url.split("/")[3] : null;
    return {
      id: v.id,
      gameKey: v.gameKey,
      platform: v.platform,
      platformLabel: PLATFORM_LABELS[v.platform],
      url: v.url,
      embedUrl: buildVodEmbedUrl({ platform: v.platform, videoId: v.videoId, kickChannel }, parents),
      title: v.title,
      coachName: coach?.coachName ?? null,
      gameLabel: gameLabel(game),
      weekLabel: game?.weekLabel ?? null,
      createdAt: v.createdAt,
    };
  });
}

async function loadStreamState(league: WatchLeague) {
  const store = getWatchPartyStore();
  if (!store) return { store: null, channels: [], live: [] as ActiveLive[], vods: [] as VodRow[] };
  const games = league.games.map((g) => ({
    gameKey: g.gameKey,
    weekIndex: g.weekIndex,
    played: g.played,
    coachDiscordIds: [g.home.coach.discordUserId, g.away.coach.discordUserId].filter((x): x is string => Boolean(x)),
  }));
  await refreshDetectedLive(store, { games, currentWeekIndex: league.currentWeekIndex }).catch(() => undefined);
  const [channels, liveRows, vods] = await Promise.all([
    store.listChannels().catch(() => []),
    store.listLive().catch(() => []),
    store.listVods(24).catch(() => []),
  ]);
  return { store, channels, live: activeLiveRows(liveRows), vods };
}

export async function loadWatchPageData(): Promise<WatchPageData> {
  const [league, parents, viewerData] = await Promise.all([loadWatchLeague(), requestEmbedParents(), viewerInfo()]);
  const state = await loadStreamState(league);
  const ctx = buildStreamContext(league, state.channels, state.live, parents);

  const current = league.currentWeekIndex;
  const unplayed = league.games.filter((g) => !g.played);
  let slateWeek: number | null = null;
  if (current !== null && league.games.some((g) => g.weekIndex === current)) slateWeek = current;
  else if (unplayed.length > 0) slateWeek = unplayed[0].weekIndex;
  else if (league.games.length > 0) slateWeek = league.games[league.games.length - 1].weekIndex;

  const slateGames = slateWeek === null ? [] : league.games.filter((g) => g.weekIndex === slateWeek);
  const upcoming = slateWeek === null ? [] : unplayed.filter((g) => g.weekIndex > slateWeek).slice(0, 6);
  const recentResults = league.games.filter((g) => g.played).slice(-6).reverse();

  const liveNow = league.coaches
    .filter((c) => coachIsLive(c, ctx))
    .map((c) => {
      const lives = c.discordUserId ? (ctx.liveByCoach.get(c.discordUserId) ?? []) : [];
      const gameKey =
        lives.find((l) => l.gameKey)?.gameKey ??
        league.games.find(
          (g) => !g.played && (g.home.coach.discordUserId === c.discordUserId || g.away.coach.discordUserId === c.discordUserId),
        )?.gameKey ??
        null;
      const game = league.games.find((g) => g.gameKey === gameKey);
      return { ...toCoachView(c, ctx), gameKey, gameLabel: gameLabel(game) };
    });

  return {
    nav: league.nav,
    currentWeekIndex: current,
    slateLabel: slateGames[0]?.weekLabel ?? league.nav.weekLabel,
    slateIsCurrentWeek: slateWeek !== null && current !== null && slateWeek === current,
    liveNow,
    slate: slateGames.map((g) => toGameCard(g, ctx)),
    upcoming: upcoming.map((g) => toGameCard(g, ctx)),
    recentResults: recentResults.map((g) => toGameCard(g, ctx)),
    vods: vodViews(state.vods, league, parents),
    coaches: league.coaches.map((c) => toCoachView(c, ctx)),
    viewer: viewerData.viewer,
    detection: detectionAvailability(),
    storageReady: Boolean(state.store),
    apiAvailable: league.apiAvailable,
  };
}

export async function loadWatchRoomData(gameKey: number): Promise<WatchRoomData | null> {
  const [league, parents, viewerData] = await Promise.all([loadWatchLeague(), requestEmbedParents(), viewerInfo()]);
  const game = league.games.find((g) => g.gameKey === gameKey);
  if (!game) return null;
  const state = await loadStreamState(league);
  const ctx = buildStreamContext(league, state.channels, state.live, parents);

  const votes = state.store ? await state.store.listVotes(gameKey).catch(() => []) : [];
  const reactions = state.store ? await state.store.listReactions(gameKey).catch(() => []) : [];
  const lockInput = { played: game.played, gameWeekIndex: game.weekIndex, currentWeekIndex: league.currentWeekIndex };
  const me = viewerData.viewer.discordUserId;

  let correctPick: PollView["correctPick"] = null;
  if (game.played && game.home.score !== null && game.away.score !== null) {
    correctPick = game.home.score === game.away.score ? "tie" : game.home.score > game.away.score ? "home" : "away";
  }

  const homeStreams = streamsFor(game.home.coach, ctx);
  const awayStreams = streamsFor(game.away.coach, ctx);
  const liveStreams = [
    ...homeStreams.filter((s) => s.live).map((s) => ({ ...s, coachName: game.home.coach.coachName, teamName: game.home.coach.teamName })),
    ...awayStreams.filter((s) => s.live).map((s) => ({ ...s, coachName: game.away.coach.coachName, teamName: game.away.coach.teamName })),
  ];

  const coachIds = [game.home.coach.discordUserId, game.away.coach.discordUserId];
  const canAddVod =
    viewerData.viewer.isCommissioner ||
    Boolean(viewerData.actor.isLeagueCoach && me && coachIds.includes(me));

  return {
    nav: league.nav,
    game,
    homeStreams,
    awayStreams,
    liveStreams,
    poll: {
      homeVotes: votes.filter((v) => v.pick === "home").length,
      awayVotes: votes.filter((v) => v.pick === "away").length,
      total: votes.length,
      myPick: votes.find((v) => v.discordUserId === me)?.pick ?? null,
      locked: isPollLocked(lockInput),
      lockReason: pollLockReason(lockInput),
      correctPick,
    },
    reactions: REACTIONS.map((key) => ({
      key,
      count: reactions.filter((r) => r.reaction === key).length,
      mine: reactions.some((r) => r.reaction === key && r.discordUserId === me),
    })),
    vods: vodViews(state.vods.filter((v) => v.gameKey === gameKey), league, parents),
    viewer: viewerData.viewer,
    canAddVod,
    chatChannelHint: "lobby",
  };
}
