/**
 * What Cinemeta (Stremio's catalog) says about a title: its name, year, TVDB id, genres and country.
 * Fetched once a day per title and shared by the sources that need it.
 */
import { cacheKey, readJsonCache, writeJsonCache } from "./cache.js";

export interface TitleMeta {
  name: string;
  year?: number;
  tvdbId?: number;
  genres: string[];
  /** "Japan", "United States, Canada": the first is where it comes from. */
  country: string;
  /** How long it (a film) or an episode (a series) runs, as Cinemeta gives it ("24 min", "1h 49min"). */
  runtimeMs?: number;
}

/** "24 min", "1h 49min", "149 min" in ms; undefined for anything else. */
export function runtimeOf(text: unknown): number | undefined {
  const value = String(text ?? "");
  const hours = Number(/(\d+)\s*h/i.exec(value)?.[1] ?? 0);
  const minutes = Number(/(\d+)\s*m/i.exec(value)?.[1] ?? 0);
  const ms = (hours * 60 + minutes) * 60000;
  return ms > 0 ? ms : undefined;
}

const DAY = 24 * 60 * 60;

/**
 * The name Cinemeta gives a record IMDb has merged into another: an id that stands for no title any
 * more. Nothing is listed under it and it has no name to search by, so it is no title here either.
 */
const DUPLICATE_NAME = /^#DUPE#$/i;

/** What Cinemeta says about a title; undefined for one it doesn't know, and for a merged duplicate's id (isDuplicateTitle). */
export async function metaOf(type: string, imdbId: string): Promise<TitleMeta | undefined> {
  const meta = await recordOf(type, imdbId);
  return meta && !DUPLICATE_NAME.test(meta.name) ? meta : undefined;
}

/** Whether Cinemeta holds this id as a duplicate merged into another record: false when it can't be asked. */
export async function isDuplicateTitle(type: string, imdbId: string): Promise<boolean> {
  const meta = await recordOf(type, imdbId);
  return Boolean(meta && DUPLICATE_NAME.test(meta.name));
}

/** Cinemeta's record of an id as it stands, a duplicate's too. */
function recordOf(type: string, imdbId: string): Promise<TitleMeta | undefined> {
  const kind = type === "movie" ? "movie" : "series";
  const under = askingMeta.get(`${kind}:${imdbId}`);
  if (under) return under;
  const work = lookUpMeta(kind, imdbId).finally(() => askingMeta.delete(`${kind}:${imdbId}`));
  askingMeta.set(`${kind}:${imdbId}`, work);
  return work;
}

/** Titles being asked about right now: one list asks about its title from several places at once, and it is asked once. */
const askingMeta = new Map<string, Promise<TitleMeta | undefined>>();

async function lookUpMeta(kind: "movie" | "series", imdbId: string): Promise<TitleMeta | undefined> {
  const key = cacheKey({ kind: "cinemeta-meta", type: kind, imdbId, with: "runtime" });
  const cached = await readJsonCache<TitleMeta | { none: true }>("results", key);
  if (cached) return "none" in cached ? undefined : cached;
  try {
    const response = await fetch(`https://v3-cinemeta.strem.io/meta/${kind}/${imdbId}.json`, { signal: AbortSignal.timeout(5000) });
    if (!response.ok) return undefined;
    const meta = ((await response.json()) as { meta?: { name?: string; year?: string; releaseInfo?: string; tvdb_id?: number | string; genres?: string[]; country?: string; runtime?: string } }).meta;
    if (!meta?.name) {
      await writeJsonCache("results", key, { none: true }, DAY);
      return undefined;
    }
    const year = Number(/\d{4}/.exec(String(meta.year ?? meta.releaseInfo ?? ""))?.[0]);
    const tvdbId = Number(meta.tvdb_id);
    const found: TitleMeta = {
      name: String(meta.name).trim(),
      ...(year ? { year } : {}),
      ...(Number.isInteger(tvdbId) && tvdbId > 0 ? { tvdbId } : {}),
      genres: Array.isArray(meta.genres) ? meta.genres.map(String) : [],
      country: String(meta.country ?? ""),
      ...(runtimeOf(meta.runtime) ? { runtimeMs: runtimeOf(meta.runtime) } : {})
    };
    await writeJsonCache("results", key, found, DAY);
    return found;
  } catch {
    return undefined;
  }
}

/** Countries whose animation is anime or its neighbours (donghua, aeni), as Cinemeta names them. */
const ANIME_COUNTRIES = new Set(["japan", "china", "south korea", "korea", "taiwan", "hong kong"]);

/** Whether Cinemeta files the title as animation from the countries anime comes from. */
export function isAnime(meta: TitleMeta | undefined): boolean {
  if (!meta) return false;
  const from = meta.country.split(",")[0].trim().toLowerCase();
  return meta.genres.some((g) => /^animation$|^anime$/i.test(g)) && ANIME_COUNTRIES.has(from);
}
