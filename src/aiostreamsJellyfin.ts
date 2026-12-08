/**
 * A title's versions as AIOStreams' own Jellyfin server holds them. A player signed in to that
 * server has no install URL: it is shown the versions the server resolved for the title, kept under
 * the account and the title for a few minutes (its stream cache), whichever of the account's devices
 * asks. Asked with a sign-in of the account (aiostreamsAccount.ts), the server answers those same
 * versions, each with its file name, size and link, so the file such a player is playing is found
 * the way a listed stream is.
 *
 * The title is named by the server's own packed item id, which needs nothing stored: a mark, the
 * kind and id type, the media type, the id's number, the season and the episode. IMDb ids and Kitsu
 * ids are packed here, the two a subtitle request carries; a title under another id is left to the
 * install URLs.
 *
 * The server keeps a title's versions under the item id it was asked with, so the id has to be the
 * one the player's app used. An app files a title under one of two media types, so both are asked,
 * the likelier first.
 *
 * An episode whose show a catalog lists by one id while the episode itself carries another (an IMDb
 * show whose episodes have Kitsu ids) can't be packed: the server gives it a hashed id, a mark and
 * the SHA-256 of the episode's media type, show id, season, episode and own id. That id is rebuilt
 * here from the episode's two ids (jellyfinHashedEpisodeIds). The server knows a hashed id only once
 * it has given it out, so one it never made is answered as not found, with no search.
 *
 * An episode whose id can't be rebuilt (the catalog numbers its seasons another way, or lists the
 * show under an id not known here) is found once it plays: the account's session list names the item
 * each app is playing and the show it belongs to, and a show's id packs (jellyfinSeriesIds).
 */
import { createHash } from "node:crypto";

export interface JellyfinVersion {
  url: string;
  filename: string;
  size?: number;
}

const MARK_PACKED = 0xa1;
const MARK_HASHED = 0xb2;
/** The server's names for the media types an episode can be filed as: its own, then anime. */
const EPISODE_TYPE_NAMES = ["series", "anime"];
const KIND_MOVIE = 1;
const KIND_SERIES = 2;
const KIND_EPISODE = 4;
const ID_TYPE_IMDB = 1;
const ID_TYPE_KITSU = 4;
/** The server's media types a film or an episode can be filed as: its own, then anime. */
const MEDIA_TYPES: Record<string, number[]> = { movie: [1, 3], series: [2, 3] };
/** For a title known by its Kitsu id: anime first, then its own. */
const KITSU_MEDIA_TYPES: Record<string, number[]> = { movie: [3, 1], series: [3, 2] };
/** A Kitsu id names an episode by its number alone; the server files every such episode under season 1. */
const KITSU_SEASON = 1;
const NONE16 = 0xffff;

function packed(kindEpisode: boolean, idType: number, mediaType: number, id: number, season: number, episode: number): string {
  const buf = Buffer.alloc(16);
  buf[0] = MARK_PACKED;
  buf[1] = ((kindEpisode ? KIND_EPISODE : KIND_MOVIE) << 4) | idType;
  buf[2] = mediaType;
  buf.writeUIntBE(id, 3, 6);
  buf.writeUInt16BE(season, 9);
  buf.writeUInt16BE(episode, 11);
  return buf.toString("hex");
}

/** The item ids the server may know this title by, likeliest first; none for a title it can't be packed for. */
export function jellyfinItemIds(videoId: string, type: string): string[] {
  if (!MEDIA_TYPES[type]) return [];
  const imdb = /^tt(\d{1,14})(?::(\d{1,4}):(\d{1,4}))?$/.exec(videoId);
  if (imdb) {
    const episode = imdb[2] !== undefined;
    if (episode !== (type === "series")) return [];
    return MEDIA_TYPES[type].map((mediaType) => packed(episode, ID_TYPE_IMDB, mediaType, Number(imdb[1]), episode ? Number(imdb[2]) : NONE16, episode ? Number(imdb[3]) : NONE16));
  }
  const kitsu = /^kitsu:(\d{1,9})(?::(\d{1,4}))?$/.exec(videoId);
  if (kitsu) {
    const episode = kitsu[2] !== undefined;
    if (episode !== (type === "series")) return [];
    return KITSU_MEDIA_TYPES[type].map((mediaType) => packed(episode, ID_TYPE_KITSU, mediaType, Number(kitsu[1]), episode ? KITSU_SEASON : NONE16, episode ? Number(kitsu[2]) : NONE16));
  }
  return [];
}

/** The id types the server packs, by the prefix a show id is written with ("mal:1000"). */
const SHOW_ID_TYPES: Record<string, number> = { tmdb: 2, tvdb: 3, kitsu: ID_TYPE_KITSU, mal: 5, anilist: 6, anidb: 7, simkl: 8 };
/** The kinds of id that name one entry of an anime, whose episodes the server files as season 1 under their own numbers. */
const ENTRY_ID_KINDS = new Set(["mal", "anilist", "anidb"]);

/**
 * The packed ids the server may know an episode's show by: from the episode's own id, and from each
 * of `shows`, the other ids the title is known by ("mal:1000", "tvdb:2000"). None for a film.
 */
export function jellyfinSeriesIds(videoId: string, type: string, shows: string[] = []): string[] {
  if (type !== "series") return [];
  const pack = (idType: number, id: number, mediaTypes: number[]) =>
    mediaTypes.map((mediaType) => {
      const buf = Buffer.alloc(16);
      buf[0] = MARK_PACKED;
      buf[1] = (KIND_SERIES << 4) | idType;
      buf[2] = mediaType;
      buf.writeUIntBE(id, 3, 6);
      buf.writeUInt16BE(NONE16, 9);
      buf.writeUInt16BE(NONE16, 11);
      return buf.toString("hex");
    });
  const imdb = /^tt(\d{1,14})(?::\d{1,4}:\d{1,4})?$/.exec(videoId);
  const out = imdb ? pack(ID_TYPE_IMDB, Number(imdb[1]), MEDIA_TYPES.series) : [];
  for (const show of imdb ? shows : [videoId.split(":").slice(0, 2).join(":"), ...shows]) {
    const named = /^([a-z]+):(\d{1,14})$/.exec(show);
    if (named && SHOW_ID_TYPES[named[1]]) out.push(...pack(SHOW_ID_TYPES[named[1]], Number(named[2]), KITSU_MEDIA_TYPES.series));
    const listed = /^tt(\d{1,14})$/.exec(show);
    if (listed) out.push(...pack(ID_TYPE_IMDB, Number(listed[1]), MEDIA_TYPES.series));
  }
  return [...new Set(out)];
}

/**
 * The hashed item ids of an episode a catalog lists under one id of its show while the episode
 * carries its own Kitsu id ("kitsu:1000:37"): under the IMDb show, at each place of it `shows` gives
 * ("tt1:3:12", where the anime lists put it) and at its IMDb place ("tt1:2:12", the request's id or
 * its other one), and under each of `shows` that names one entry of the anime ("mal:1000"), where the
 * server files it as season 1 under the episode's own number. The episode's own media type comes
 * first for every show, then anime. None without a Kitsu id, or for a film.
 */
export function jellyfinHashedEpisodeIds(videoId: string, otherId: string | undefined, type: string, shows: string[] = []): string[] {
  if (type !== "series") return [];
  const ids = [videoId, ...(otherId ? [otherId] : [])];
  const place = ids.map((id) => /^(tt\d+):(\d{1,4}):(\d{1,4})$/.exec(id)).find(Boolean);
  const own = ids.map((id) => /^kitsu:\d{1,9}:(\d{1,4})$/.exec(id)).find(Boolean);
  if (!own) return [];
  const filed = [
    ...shows.map((show) => /^(tt\d+):(\d{1,4}):(\d{1,4})$/.exec(show)).flatMap((at) => (at ? [`${at[1]}|${Number(at[2])}|${Number(at[3])}`] : [])),
    ...(place ? [`${place[1]}|${Number(place[2])}|${Number(place[3])}`] : []),
    ...shows.filter((show) => ENTRY_ID_KINDS.has(show.split(":")[0])).map((show) => `${show}|1|${Number(own[1])}`),
  ];
  return EPISODE_TYPE_NAMES.flatMap((mediaType) =>
    [...new Set(filed)].map((at) => {
      const buf = Buffer.alloc(16);
      buf[0] = MARK_HASHED;
      createHash("sha256").update(`episode|${mediaType}|${at}|${own[0]}`).digest().copy(buf, 1, 0, 15);
      return buf.toString("hex");
    }),
  );
}

/** What a request to the server carries: the sign-in's token, and this addon named as the client. */
export function jellyfinHeaders(token: string, viewer?: string): Record<string, string> {
  return {
    Authorization: `MediaBrowser Client="BttrSubs", Device="BttrSubs", DeviceId="bttrsubs", Version="1", Token="${token.replace(/["\\\s]/g, "")}"`,
    "Content-Type": "application/json",
    ...(viewer ? { "X-AIOStreams-User-IP": viewer } : {}),
  };
}

/** An app of the account playing something on the server: its name, device and version as it gave them, and the item it plays. */
export interface JellyfinPlaying {
  app: string;
  device?: string;
  version?: string;
  /** The playing item's id, as jellyfinItemIds writes one. */
  itemId: string;
  /** For an episode, its show's id, as jellyfinSeriesIds writes one. */
  seriesId?: string;
}

/**
 * What the account's apps are playing now, as the server's session list has it for this sign-in, or
 * undefined when it doesn't answer. This addon's own entry (it is a signed-in client too) plays nothing.
 */
export async function jellyfinPlaying(aiostreamsUrl: string, token: string, timeoutMs: number): Promise<JellyfinPlaying[] | undefined> {
  const response = await fetch(`${jellyfinBase(aiostreamsUrl)}/Sessions`, { headers: jellyfinHeaders(token), signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) return undefined;
  const body = (await response.json()) as unknown;
  const out: JellyfinPlaying[] = [];
  for (const session of Array.isArray(body) ? (body as Array<{ Client?: unknown; DeviceName?: unknown; ApplicationVersion?: unknown; NowPlayingItem?: { Id?: unknown; SeriesId?: unknown } }>) : []) {
    const id = session?.NowPlayingItem?.Id;
    if (typeof id !== "string" || typeof session.Client !== "string" || !session.Client) continue;
    out.push({
      app: session.Client.slice(0, 60),
      ...(typeof session.DeviceName === "string" && session.DeviceName ? { device: session.DeviceName.slice(0, 60) } : {}),
      ...(typeof session.ApplicationVersion === "string" && session.ApplicationVersion ? { version: session.ApplicationVersion.slice(0, 40) } : {}),
      itemId: id.replace(/-/g, "").toLowerCase(),
      ...(typeof session.NowPlayingItem?.SeriesId === "string" && session.NowPlayingItem.SeriesId ? { seriesId: session.NowPlayingItem.SeriesId.replace(/-/g, "").toLowerCase() } : {}),
    });
  }
  return out;
}

/** How long a read of what the account's apps are playing is reused: a play's downloads come within seconds of each other. */
const PLAYING_KEPT_MS = 30_000;
const PLAYING_TIMEOUT_MS = 3000;
/** Accounts with a read remembered at most. */
const MAX_PLAYING = 1000;
const playingReads = new Map<string, { at: number; apps: Promise<JellyfinPlaying[] | undefined> }>();

/**
 * The app of the account that is playing one of these videos on the server, when one is: for the
 * dashboard's activity. `token`: the account's sign-in, asked for only when a read is due.
 * `otherShows`: the other ids the title's show is known by (animelists.ts, showIdsOfKitsu).
 */
export async function appPlaying(aiostreamsUrl: string, videoIds: string[], type: string, token: () => Promise<string | undefined>, otherShows: string[] = []): Promise<JellyfinPlaying | undefined> {
  const ids = [...jellyfinHashedEpisodeIds(videoIds[0] ?? "", videoIds[1], type, otherShows), ...videoIds.flatMap((videoId) => jellyfinItemIds(videoId, type))];
  if (!ids.length) return undefined;
  let read = playingReads.get(aiostreamsUrl);
  if (!read || Date.now() - read.at >= PLAYING_KEPT_MS) {
    read = { at: Date.now(), apps: token().then((signedIn) => (signedIn ? jellyfinPlaying(aiostreamsUrl, signedIn, PLAYING_TIMEOUT_MS) : undefined)).catch(() => undefined) };
    playingReads.delete(aiostreamsUrl);
    playingReads.set(aiostreamsUrl, read);
    while (playingReads.size > MAX_PLAYING) playingReads.delete(playingReads.keys().next().value!);
  }
  // The app playing this very item; failing that, one playing an episode of its show (an episode filed under an id not rebuilt here).
  const shows = videoIds.flatMap((videoId) => jellyfinSeriesIds(videoId, type, otherShows));
  const apps = await read.apps;
  return apps?.find((app) => ids.includes(app.itemId)) ?? apps?.find((app) => app.seriesId !== undefined && shows.includes(app.seriesId));
}

/** For tests: forget every read of what is playing. */
export function forgetPlaying(): void {
  playingReads.clear();
}

/** Where the account's Jellyfin server is, from its install URL. */
export function jellyfinBase(aiostreamsUrl: string): string {
  return `${new URL(aiostreamsUrl).origin}/jellyfin`;
}

/**
 * The versions the server holds for one item id, or undefined when it doesn't answer. Subtitles are
 * left out of the answer: asking for them would have the server ask this addon. Only the versions it
 * lists are asked for, since asking for every version can make it resolve the title again.
 */
export async function jellyfinVersions(aiostreamsUrl: string, token: string, itemId: string, timeoutMs: number, viewer?: string): Promise<JellyfinVersion[] | undefined> {
  const response = await fetch(`${jellyfinBase(aiostreamsUrl)}/Items/${itemId}/PlaybackInfo`, {
    method: "POST",
    headers: jellyfinHeaders(token, viewer),
    body: JSON.stringify({ SkipSubtitles: true }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) return undefined;
  const body = (await response.json()) as { MediaSources?: Array<{ Path?: unknown; Size?: unknown; Protocol?: unknown; aiostreams?: { filename?: unknown } }> };
  const versions: JellyfinVersion[] = [];
  for (const source of body.MediaSources ?? []) {
    const filename = source.aiostreams?.filename;
    if (typeof source.Path !== "string" || !/^https?:\/\//.test(source.Path) || typeof filename !== "string" || !filename) continue;
    versions.push({ url: source.Path, filename, size: typeof source.Size === "number" && source.Size > 0 ? source.Size : undefined });
  }
  return versions;
}
