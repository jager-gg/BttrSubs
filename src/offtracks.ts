/**
 * Releases whose own subtitle track was found off its voices (trackcheck.ts), remembered on disk.
 *
 * A track taken from another cut is how a release was made: the next episode of the same release
 * usually carries one too, and nothing in its subtitles says so (the subtitle named for the release
 * can be timed to that same track). So once the voices have shown one file's track to be off them,
 * the other files of its release have their track checked against the audio whenever it moves a
 * listed subtitle, whatever the configuration's own setting.
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { cachePath } from "./cache.js";

/** Releases remembered at most; the one noted longest ago goes first. */
const MAX_RELEASES = 2000;

let releases: Set<string> | undefined;
let writing: Promise<void> = Promise.resolve();
const file = () => path.join(cachePath("trackcheck"), "off.json");

/**
 * A playing file's release, the same for every episode of it however its name is spelled: the name
 * without its size and its video extension (given once, twice or not at all), every run of digits as
 * one "#", every run of separators as one ".".
 */
export function trackRelease(filename: string): string {
  return filename
    .replace(/\/\d+$/, "")
    .replace(/(\.(mkv|mp4|m4v|avi|mov|wmv|webm|ts))+$/i, "")
    .replace(/\d+/g, "#")
    .replace(/[\s._]+/g, ".")
    .toLowerCase();
}

async function loaded(): Promise<Set<string>> {
  if (releases) return releases;
  try {
    const kept = JSON.parse(await readFile(file(), "utf8")) as unknown;
    releases = new Set(Array.isArray(kept) ? kept.filter((r): r is string => typeof r === "string") : []);
  } catch {
    releases = new Set();
  }
  return releases;
}

/** Whether a file of this file's release had its track found off its voices before. */
export async function trackOffBefore(filename: string): Promise<boolean> {
  return (await loaded()).has(trackRelease(filename));
}

/** Remembers that this file's track was found off its voices, for the other files of its release. */
export async function noteTrackOff(filename: string): Promise<void> {
  const all = await loaded();
  const release = trackRelease(filename);
  if ([...all].at(-1) === release) return;
  all.delete(release);
  all.add(release);
  while (all.size > MAX_RELEASES) all.delete(all.values().next().value!);
  // Written whole, one write after another: a reader never sees half of it.
  writing = writing
    .then(async () => {
      await mkdir(cachePath("trackcheck"), { recursive: true });
      const part = `${file()}.part`;
      await writeFile(part, JSON.stringify([...all]));
      await rename(part, file());
    })
    .catch(() => undefined);
  await writing;
}

/** For tests: forget what is remembered in memory (the file stays). */
export function forgetOffTracks(): void {
  releases = undefined;
}
