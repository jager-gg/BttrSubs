/**
 * The subtitle that sits closest on the playing file, among the ones ranked for a track.
 *
 * A list ranks a language's subtitles by their names and kind and lists the first. One that syncs
 * can still sit loosely on the file: a translation timed apart from the speech's own lines stays
 * that way under any shift, while another upload, further down, was made on those lines. Which is
 * which is known only once each is synced to the file (SyncResult.near), so where the listed one
 * sits loosely (LOOSE_NEAR) the ones ranked after it are tried, and the first in rank that sits on
 * the file's lines takes its place; failing one, the closest by a clear margin. The ones already
 * downloaded or synced are tried first, so a source is asked only when none of those will do.
 *
 * The search outlasts the list that started it: a list doesn't wait for it, and the download of
 * the listed subtitle asks here for what was found since. Each try is kept like any sync, so a
 * later list has the answer at once. Kept in memory, by configuration, title, track and
 * file, for as long as a player may hold the list.
 *
 * What sat on a file's lines is also remembered for the title's season (wonBefore), on disk: a
 * season's pack that did for one episode is tried first for the next, where it is one try among
 * the others, measured on the file playing like any of them.
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { cachePath } from "./cache.js";

/**
 * A subtitle sits on the file's lines from this share of its line starts up: nothing is looked for past it.
 * Calibration (the uploads of eight episodes of one series, each synced to its file): translations
 * timed apart from the file's lines sit at 0.47 to 0.79, the ones made on them at 0.91 to 0.98, and
 * subtitles in the track's own language at 0.85 to 0.96.
 */
export const CLOSE_NEAR = 0.9;
/** A listed subtitle sits loosely below this share: only then are the ones ranked after it tried. */
export const LOOSE_NEAR = 0.8;
/** How much closer another subtitle must sit to take the listed one's place. */
export const CLOSER_MARGIN = 0.1;
/** The subtitles ranked after the listed one that a search tries at most, and how many of them at a time. */
export const CLOSER_TRIES = 24;
export const CLOSER_AT_ONCE = 6;

/** How long a search's answer is kept: past the longest a player keeps one list for. */
const KEPT_MS = 6 * 60 * 60_000;
/** Searches remembered at most; the one started longest ago goes first. */
const MAX_KEPT = 2000;

export interface Closer {
  ref: string;
  season?: number;
  episode?: number;
  pick?: number;
  near: number;
}

interface Search {
  at: number;
  job: Promise<Closer | undefined>;
}

const searches = new Map<string, Search>();
/** One search a listed subtitle: a language's tracks each have their own. */
const keyOf = (configuration: string, videoId: string, language: string, file: string, listed: string) => [configuration, videoId, language, file, listed].join("\n");

/**
 * The search for a subtitle closer than the listed one, started once: `seek` runs when none is
 * under way or kept for that listed subtitle. Its answer is the closer subtitle, or undefined.
 */
export function closerSearch(configuration: string, videoId: string, language: string, file: string, listed: string, seek: () => Promise<Closer | undefined>): Promise<Closer | undefined> {
  const key = keyOf(configuration, videoId, language, file, listed);
  const kept = searches.get(key);
  if (kept && Date.now() - kept.at < KEPT_MS) return kept.job;
  const job = seek().catch(() => undefined);
  searches.delete(key);
  searches.set(key, { at: Date.now(), job });
  while (searches.size > MAX_KEPT) searches.delete(searches.keys().next().value!);
  return job;
}

/**
 * What a search found for the listed subtitle, waited on for at most `waitMs`: undefined when no
 * search was made for it, it found nothing closer, or it isn't done in time. `measuredAnewAt`: when
 * the file's lines, which every try is measured on, were last replaced by others (a track shown to be
 * off its voices gives way to a subtitle that is on them); a search begun before then measured
 * closeness to lines that are no measure any more, and is forgotten.
 */
export async function closerThan(
  configuration: string,
  videoId: string,
  language: string,
  file: string,
  listed: string,
  waitMs: number,
  measuredAnewAt?: () => Promise<number | undefined>
): Promise<Closer | undefined> {
  const key = keyOf(configuration, videoId, language, file, listed);
  const kept = searches.get(key);
  if (!kept || Date.now() - kept.at >= KEPT_MS) return undefined;
  const found = await Promise.race([kept.job, new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), Math.max(0, waitMs)).unref())]);
  const anew = found && measuredAnewAt ? await measuredAnewAt().catch(() => undefined) : undefined;
  if (anew !== undefined && kept.at < anew) {
    if (searches.get(key) === kept) searches.delete(key);
    return undefined;
  }
  return found;
}

/**
 * A closer subtitle found while the file's audio is being heard: the hearing may show the track every
 * try was measured on to be off its voices, so it is waited for (`ended`: whether it ended within the
 * wait) and the search is asked again (`again`, which drops one measured on such a track). A hearing
 * that outlasts the wait leaves the measure in doubt: nothing takes the listed subtitle's place.
 */
export async function closerOnceHeard(closer: Closer | undefined, hearing: boolean, ended: () => Promise<boolean>, again: () => Promise<Closer | undefined>): Promise<Closer | undefined> {
  if (!closer || !hearing) return closer;
  return (await ended()) ? again() : undefined;
}

/**
 * The pick among candidates tried in ranked order, each with how closely it sits (`near`): the
 * first that sits on the file's lines (CLOSE_NEAR), else the closest, when it is closer than the
 * listed one by CLOSER_MARGIN.
 */
export function closerOf<T extends { near: number }>(own: number, tried: T[]): T | undefined {
  const onLines = tried.find((t) => t.near >= CLOSE_NEAR);
  const best = onLines ?? tried.reduce<T | undefined>((b, t) => (!b || t.near > b.near ? t : b), undefined);
  return best && best.near >= own + CLOSER_MARGIN ? best : undefined;
}

// ---------- what sat on the file's lines before ----------

/** Subtitles remembered for one season and language at most, the latest first. */
const WON_KEPT = 4;
/** Seasons remembered at most; the one noted longest ago goes first. */
const MAX_WON = 5000;

interface Won {
  ref: string;
  /** The playing release it sat on, as releaseOf gives it. */
  release: string;
}

let won: Map<string, Won[]> | undefined;
let writing: Promise<void> = Promise.resolve();
const wonFile = () => path.join(cachePath("closer"), "won.json");
const seasonOf = (title: string, season: number | undefined, language: string) => [title, season ?? "", language.toLowerCase()].join("|");

/**
 * A playing file's release, the same for every episode of it: its name without its size, every
 * run of digits as one "#". An episode's own title in the name makes each episode its own
 * release; such a file starts with what is remembered for the season's other releases.
 */
export function releaseOf(file: string): string {
  return file.replace(/\/\d+$/, "").replace(/\d+/g, "#").toLowerCase();
}

async function loaded(): Promise<Map<string, Won[]>> {
  if (won) return won;
  try {
    won = new Map(Object.entries(JSON.parse(await readFile(wonFile(), "utf8")) as Record<string, Won[]>));
  } catch {
    won = new Map();
  }
  return won;
}

/**
 * The subtitles that sat on a file's lines for this title's season and language before, the ones
 * for the playing release first, then the latest. A first guess for a search, never its answer.
 */
export async function wonBefore(title: string, season: number | undefined, language: string, file: string): Promise<string[]> {
  const kept = (await loaded()).get(seasonOf(title, season, language)) ?? [];
  const release = releaseOf(file);
  return [...kept.filter((w) => w.release === release), ...kept.filter((w) => w.release !== release)].map((w) => w.ref);
}

/** Remembers a subtitle that sat on the playing file's lines (CLOSE_NEAR), for the season's next episodes. */
export async function noteWon(title: string, season: number | undefined, language: string, file: string, ref: string): Promise<void> {
  const all = await loaded();
  const key = seasonOf(title, season, language);
  const entry = { ref, release: releaseOf(file) };
  const kept = all.get(key) ?? [];
  if (kept[0]?.ref === ref && kept[0].release === entry.release) return;
  all.delete(key);
  all.set(key, [entry, ...kept.filter((w) => w.ref !== ref || w.release !== entry.release)].slice(0, WON_KEPT));
  while (all.size > MAX_WON) all.delete(all.keys().next().value!);
  // Written whole, one write after another: a reader never sees half of it.
  writing = writing
    .then(async () => {
      await mkdir(cachePath("closer"), { recursive: true });
      const part = `${wonFile()}.part`;
      await writeFile(part, JSON.stringify(Object.fromEntries(all)));
      await rename(part, wonFile());
    })
    .catch(() => undefined);
  await writing;
}

/** For tests: forget every search, and what is remembered in memory (the file stays). */
export function forgetCloser(): void {
  searches.clear();
  won = undefined;
}
