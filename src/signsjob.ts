/**
 * Signs for a playing file, found and timed once and kept (cache/signs): the episode's signs sources
 * on Anime Tosho (animeToshoSigns) tried in order until one's dialogue track syncs well to the file,
 * as any subtitle does; its signs track is then moved line by line as that dialogue moved. A list
 * starts this for the file it is for (startSigns); English Dub's download takes the result
 * (readySigns) and merges it with the dub's lines (signs.ts). Signs taken from among a full track's
 * lines are given at once, and the look goes on for a signs track, which replaces them once one times
 * well: its makers typeset each sign, where a full track's signs are told from its dialogue by style.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { cacheKey, cachePath, writeFileAtomic } from "./cache.js";
import { entryOfEpisode } from "./animelists.js";
import { animeToshoSigns, releaseSigns, type SignsSource, type Tier } from "./animetosho.js";
import { tsukihimeSigns } from "./tsukihime.js";
import { LOOSE_NEAR } from "./closer.js";
import { getCachedSubtitleFile } from "./downloads.js";
import { eventCount, ownStyleOf, parseScript, signsOfFull, writeScript, type OwnStyle, type Script } from "./signs.js";
import { laidOutForPlayers } from "./respace.js";
import { fontsNamed, packFonts, type FontsPack } from "./songfonts.js";
import { stamp } from "./srt.js";
import { count, noteError } from "./stats.js";
import { captionCues, fileName, fileSubtitleTracks, readingsRef, retime, songLineStarts, songMoves, songSpans, syncCaptions, syncKey } from "./sync.js";
import { decodeSubtitle } from "./text.js";
import type { SeasonMap, StremioSubtitleRequest } from "./types.js";

/** Kept when none is found: half a day, as a release may be mirrored meanwhile. Found signs are kept as long as the file's readings. */
const NONE_KEPT_MS = 12 * 3600_000;
/** Sources whose dialogue is synced per file at most: each costs a sync. */
const TRIES = 3;
/**
 * Sources looked at per file at most, those that can't be fetched included (a track too big to be a
 * subtitle, or one in another language). Calibration (an episode whose first three sources all carried
 * one fan group's 54.8 MB full track, over the cap): the fourth timed to the file at 0 ms.
 */
const SOURCES = 8;
/** The fonts of a signs track's songs are read for this long at most. */
const FONTS_WAIT_MS = 20_000;
/** How fonts are looked for: 2 reads them from TsukiHime's list too, and tells a look that wasn't answered from fonts that aren't there. None found by an earlier version are looked for again. */
const FONTS_LOOKED = 2;
/** Neighbouring lines whose moves differ by no more than this moved alike: a sign between them is moved in proportion. */
const ALIKE_MS = 100;
/** Moves are smoothed over this many lines, so one line snapped onto the file's own line doesn't carry a sign with it. */
const SMOOTHING = 7;

interface Kept {
  found: boolean;
  at: number;
  release?: string;
  signsName?: string;
  signs?: string;
  partner?: string;
  events?: number;
  /** The signs, moved onto the file, as an ASS script. */
  script?: string;
  /** No better signs are looked for: these are a signs track's, or the look for one is over. */
  settled?: boolean;
  /** Taken from a full track by this version of what is taken (FULL_KEPT). */
  version?: number;
  /** Moved onto the file by this version of how signs are timed (TIMED_KEPT). */
  timed?: number;
  /** The release file the signs track is from (songfonts.ts). */
  pack?: FontsPack;
  /**
   * The signs as sent with their songs' own fonts (Settings.songFonts): the script, the styles whose
   * font is sent left as the release set them, and the [Fonts] section's lines. False once looked for
   * and not there; not set until a configuration asks.
   */
  fonted?: { script: string; fonts: string[]; names: string[] } | false;
  /** The fonts were looked for by this version of the look (FONTS_LOOKED). */
  fontsLooked?: number;
}

/** Signs taken from among a full track's lines: its signs and its dialogue are the same track. */
const fromFull = (kept: Kept) => kept.found && Boolean(kept.partner) && kept.signs === kept.partner;
/** What a full track gives: 2 adds the runs that may be a song's lyrics (signsOfFull). Signs taken by an earlier version are taken again. */
const FULL_KEPT = 2;
/** How a signs track is timed: 4 places a song by the file's own lines, its starts counted where one line of the file can't vouch for several (songMoves), on a file read in windows too, read where the songs can be (songLineStarts). Signs timed by an earlier version are timed again. */
const TIMED_KEPT = 4;

const jobs = new Map<string, Promise<Kept>>();
/** The look for a file's signs with their songs' fonts, under way: what it leaves kept, or undefined when it kept nothing new. */
const fontJobs = new Map<string, Promise<Kept | undefined>>();
// Signs are timed to the file that is read: kept under the release a link serves in a failed one's place.
const keyOf = (videoId: string, filename: string) => cacheKey({ kind: "signs", videoId, filename: readingsRef(filename) });
const keptFile = (key: string) => path.join(cachePath("signs"), `${key}.json`);

async function keptFor(key: string): Promise<Kept | undefined> {
  try {
    const kept = JSON.parse(await readFile(keptFile(key), "utf8")) as Kept;
    if (fromFull(kept) && kept.version !== FULL_KEPT) return undefined;
    if (kept.found && !fromFull(kept) && kept.timed !== TIMED_KEPT) return undefined;
    if (kept.found || Date.now() - kept.at < NONE_KEPT_MS) return kept;
  } catch {}
  return undefined;
}

/** Each event's start, in the order written: an ASS script's Dialogue lines, or an SRT's or VTT's cues. A retimed copy keeps that order. */
export function startsInOrder(text: string): number[] {
  if (/^\[Script Info\]|^Dialogue:/m.test(text)) return [...text.matchAll(/^Dialogue:[^,]*,(\d+:\d{2}:\d{2}\.\d{2}),/gm)].map((m) => stamp(m[1]));
  return [...text.matchAll(/^\s*((?:\d{1,2}:)?\d{2}:\d{2}[,.]\d{3})\s*-->/gm)].map((m) => stamp(m[1]));
}

/**
 * How far a line starting at t, in the release's time, moves onto the playing file: from the dialogue
 * track's lines before and after their sync (the same lines, in the same order), each line's move the
 * median of its SMOOTHING neighbours'. Between two lines that moved alike, in proportion (a subtitle
 * made for another frame rate moves more as it goes); across a step, as the nearer line moved.
 */
export function movesBy(before: number[], after: number[]): ((t: number) => number) | undefined {
  if (!before.length || before.length !== after.length) return undefined;
  const sorted = before.map((b, i) => ({ t: b, d: after[i] - b })).sort((x, y) => x.t - y.t);
  const pairs = sorted.map((p, i) => {
    // Centred on the line, narrower near the ends: a steady drift keeps its own value there.
    const half = Math.min(SMOOTHING >> 1, i, sorted.length - 1 - i);
    const near = sorted.slice(i - half, i + half + 1).map((q) => q.d).sort((a, b) => a - b);
    return { t: p.t, d: near[near.length >> 1] };
  });
  return (t) => {
    if (t <= pairs[0].t) return pairs[0].d;
    const last = pairs[pairs.length - 1];
    if (t >= last.t) return last.d;
    let lo = 0;
    let hi = pairs.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (pairs[mid].t <= t) lo = mid;
      else hi = mid;
    }
    const [a, b] = [pairs[lo], pairs[hi]];
    if (Math.abs(a.d - b.d) <= ALIKE_MS && b.t > a.t) return Math.round(a.d + ((b.d - a.d) * (t - a.t)) / (b.t - a.t));
    return t - a.t <= b.t - t ? a.d : b.d;
  };
}

interface For {
  request: StremioSubtitleRequest;
  show?: string;
  map?: SeasonMap;
  tvdbId?: number;
  aiostreamsUrl: string;
  videoId: string;
  type: string;
  filename: string;
  /** A file a player asked about ahead of playing it: the whole look goes behind everything else. */
  ahead?: boolean;
  /** Whether TsukiHime is among the configuration's sources: its list of the episode is searched first. */
  tsukihime?: boolean;
  /** The configuration sends songs in their own fonts (Settings.songFonts). */
  fonts?: boolean;
}

/**
 * The release whose signs track timed to a file of the show before, kept by the show's entry (or the
 * request's show id where the lists don't place it): a season's episodes are in one release, so the
 * next episode's signs are in it too, and are tried before anything is searched for.
 */
const wonFile = (show: string) => path.join(cachePath("signs"), `won-${cacheKey({ kind: "signs-won", show })}.json`);
const showOf = (input: For, entry: number | undefined) => (entry ? `anidb:${entry}` : input.request.id.replace(/:\d+$/, ""));
async function wonBefore(show: string): Promise<number | undefined> {
  try {
    const kept = JSON.parse(await readFile(wonFile(show), "utf8")) as { release?: number };
    return typeof kept.release === "number" ? kept.release : undefined;
  } catch {
    return undefined;
  }
}
/** Notes the release a signs track that timed came from, where it is one of Anime Tosho's. */
async function noteWon(input: For, kept: Kept): Promise<void> {
  if (!kept.pack || !("release" in kept.pack)) return;
  const entry = await entryOfEpisode(input.request).catch(() => undefined);
  writeFileAtomic(wonFile(showOf(input, entry)), JSON.stringify({ release: kept.pack.release }));
}

/**
 * The episode's signs sources, each once: the release that gave an earlier episode its signs, then
 * TsukiHime's where it is a source (its list of the episode answers in about a second and holds Anime
 * Tosho's archive), then Anime Tosho's own search, which also finds releases no episode lists (a whole
 * show's batch).
 */
async function* sourcesFor(input: For, lane: { tier: Tier }): AsyncGenerator<SignsSource> {
  const given = new Set<string>();
  const once = (source: SignsSource) => {
    // A track is the same track whichever service it is fetched from: "at" and "tht" name one archive's.
    const id = (ref: string) => (/^at[0-9a-f]+$/.test(ref) ? String(parseInt(ref.slice(2), 16)) : ref.replace(/^tht/, ""));
    const key = `${id(source.signs)}|${id(source.partner)}`;
    return given.has(key) ? false : (given.add(key), true);
  };
  const entry = await entryOfEpisode(input.request).catch(() => undefined);
  // The release that gave an earlier episode its signs, first: nothing is searched for while its track times.
  const won = await wonBefore(showOf(input, entry));
  if (won) for (const source of await releaseSigns(won, input.request, input.map, lane.tier).catch(() => [])) if (!source.full && once(source)) yield source;
  // Another entry's release found by name: after everything Anime Tosho's search gives.
  const last: SignsSource[] = [];
  if (input.tsukihime) {
    for await (const source of tsukihimeSigns(input.request, input.show, fileName(input.filename), input.map)) {
      if (source.elsewhere) last.push(source);
      else if (once(source)) yield source;
    }
  }
  for await (const source of animeToshoSigns(input.request, input.show, input.map, { tvdbId: input.tvdbId, filename: fileName(input.filename), entry, lane })) if (once(source)) yield source;
  for (const source of last) if (once(source)) yield source;
}

/**
 * One source's signs moved onto the file, or why not (its dialogue doesn't sync well to the file, its
 * lines don't pair, it has no signs). Throws when a track can't be fetched.
 */
async function timed(source: SignsSource, { request, aiostreamsUrl, videoId, type, filename }: For, raw?: { script?: string }): Promise<Kept | string> {
  const { season, episode } = request;
  // The signs track is fetched while its dialogue is fetched and synced. A signs track has too few
  // words to be checked for its language: the dialogue track beside it is.
  const signsFile = source.full ? undefined : getCachedSubtitleFile(source.signs, season, episode, {});
  signsFile?.catch(() => undefined);
  const partner = await getCachedSubtitleFile(source.partner, season, episode, {}, undefined, "english");
  const result = await syncCaptions(syncKey(source.partner, season, episode, filename), async () => partner, aiostreamsUrl, videoId, type, filename, "English");
  // Timed by the file's own lines, or by speech on a file that has none: a speech guess where lines exist isn't enough to place signs.
  if (!result || !result.anchors.length || result.noFit || result.speechPending || (result.bySpeech && !result.speechOnly)) return "its dialogue doesn't sync well to the file";
  const original = decodeSubtitle(await readFile(partner.file), "english");
  const move = movesBy(startsInOrder(original), startsInOrder(decodeSubtitle(await readFile(result.file), "english")));
  if (!move) return "its dialogue's lines don't pair before and after the sync";
  const text = signsFile ? decodeSubtitle(await readFile((await signsFile).file), "english") : original;
  // A song the file has elsewhere than the dialogue around it says (songMoves): the signs track's
  // lyrics are placed by the file's own lines as a subtitle's are, the release's spoken lines telling
  // its runs apart.
  const spoken = captionCues(original, path.extname(partner.file).toLowerCase() || ".ass");
  // A file read in windows has its lines read where the songs can be (songLineStarts).
  const fileStarts = signsFile && !result.bySpeech ? await songLineStarts(filename, songSpans(text, spoken, move), aiostreamsUrl, videoId, type) : undefined;
  const songs = fileStarts ? songMoves(text, spoken, move, fileStarts, LOOSE_NEAR) : [];
  for (const song of songs) {
    count("signs.songMoved");
    console.log(`signs: ${filename}: a song (${Math.round(song.from / 1000)}s to ${Math.round(song.to / 1000)}s as written) sits ${song.by >= 0 ? "+" : ""}${song.by}ms from the dialogue's timing around it: ${song.met} of its ${song.lines} lines start on the file's lines there`);
  }
  const placed = songs.length ? (start: number) => move(start) + (songs.find((s) => start >= s.from && start <= s.to)?.by ?? 0) : move;
  const parsed = parseScript(retime(text, ".ass", placed));
  // Fonts a track carries are megabytes against what a download may weigh: left out.
  if (parsed) delete parsed.fonts;
  const script: Script | undefined = parsed && (source.full ? signsOfFull(parsed) : parsed);
  if (!script || !eventCount(script)) return "no signs in it";
  const written = writeScript(script);
  if (raw) raw.script = written;
  return {
    found: true,
    at: Date.now(),
    ...(source.full ? { version: FULL_KEPT } : { timed: TIMED_KEPT }),
    release: source.release,
    signsName: source.signsName,
    signs: source.signs,
    partner: source.partner,
    events: eventCount(script),
    // Songs laid out for players' fonts now, so English Dub's download sends the merge as it is.
    script: laidOutForPlayers(written, ".ass"),
    ...(source.pack && !source.full ? { pack: source.pack } : {}),
    settled: !source.full
  };
}

/**
 * Times the episode's signs sources to the file in turn, from `before` (signs from a full track, kept):
 * `give` gets the first that times well; one from a full track is kept, and a signs track that times
 * well later replaces it.
 */
async function look(input: For, key: string, before: Kept | undefined, give: (kept: Kept) => void, instead?: Kept): Promise<Kept | undefined> {
  let best = before;
  // Each source is timed as soon as the search gives it. One that can't be fetched doesn't use up a try.
  let tried = 0;
  let looked = 0;
  // Once there are signs, the look for better ones waits behind everything else, as does a file asked about ahead.
  const lane: { tier: Tier } = { tier: best || input.ahead ? "later" : "signs" };
  for await (const source of sourcesFor(input, lane)) {
    // With signs in, only a signs track can do better.
    if (best && source.full) continue;
    if (looked++ >= SOURCES || tried >= TRIES) break;
    const raw: { script?: string } = {};
    let done = await timed(source, input, raw).catch((error: unknown) => `not fetched: ${error instanceof Error ? error.message : String(error)}`);
    if (typeof done === "string") {
      if (!done.startsWith("not fetched")) tried++;
      console.log(`signs: ${input.filename}: "${source.signsName}" of ${source.release}: ${done}`);
      continue;
    }
    tried++;
    writeFileAtomic(keptFile(key), JSON.stringify(done));
    if (best) {
      count("signs.better");
      console.log(`signs: ${input.filename}: ${done.events} from "${done.signsName}" of ${done.release}, in place of ${best.events} from "${best.signsName}" of ${best.release}`);
      jobs.set(key, Promise.resolve(done));
    } else {
      count("signs.found");
      console.log(`signs: ${input.filename}: ${done.events} from "${done.signsName}" of ${done.release}${done.settled ? "" : "; looking on for a signs track"}`);
      give(done);
    }
    if (!source.full) void noteWon(input, done).catch(() => undefined);
    // A signs track's songs in their own fonts, for a configuration that sends them: looked for with the signs given already.
    if (input.fonts && !source.full) {
      const fonted = await withFonts(input.filename, done, raw.script);
      if (fonted !== done) {
        done = fonted;
        writeFileAtomic(keptFile(key), JSON.stringify(done));
        jobs.set(key, Promise.resolve(done));
      }
    }
    best = done;
    lane.tier = "later";
    if (done.settled) return done;
  }
  if (best) {
    // The full track's signs stay, and the look isn't made again.
    const kept: Kept = { ...best, settled: true };
    writeFileAtomic(keptFile(key), JSON.stringify(kept));
    jobs.set(key, Promise.resolve(kept));
    console.log(`signs: ${input.filename}: no signs track that times to it (${looked} looked at, ${tried} synced); "${best.signsName}" of ${best.release} kept`);
    return kept;
  }
  // Signs kept before stay when the look made for their fonts finds nothing this time.
  if (instead) return undefined;
  const none: Kept = { found: false, at: Date.now() };
  writeFileAtomic(keptFile(key), JSON.stringify(none));
  count("signs.none");
  console.log(`signs: ${input.filename}: none that time to it (${looked} looked at, ${tried} synced)`);
  give(none);
  return none;
}

/**
 * Signs with their songs' own fonts beside them: the fonts the script names, read from where the
 * release file's fonts are, and the script with only the other styles laid out again. Looked for once;
 * a look that couldn't be made (nothing answered in time) leaves the signs as they are, for another time.
 */
async function withFonts(filename: string, kept: Kept, raw: string | undefined): Promise<Kept> {
  const wanted = raw ? fontsNamed(raw) : [];
  const got = kept.pack && raw ? await Promise.race([packFonts(kept.pack, wanted), new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), FONTS_WAIT_MS).unref())]) : { lines: [], names: [] };
  if (!got) {
    count("signs.fontsUnanswered");
    console.log(`signs: ${filename}: its fonts couldn't be read this time`);
    return kept;
  }
  if (!raw || !got.names.length) {
    if (wanted.length) console.log(`signs: ${filename}: none of its ${wanted.length} fonts to send${kept.pack ? "" : " (nowhere to read them from)"}`);
    return { ...kept, fonted: false, fontsLooked: FONTS_LOOKED };
  }
  count("signs.fonts");
  console.log(`signs: ${filename}: ${got.names.length} of its ${wanted.length} fonts sent with it (${got.names.join(", ")})`);
  return { ...kept, fontsLooked: FONTS_LOOKED, fonted: { script: laidOutForPlayers(raw, ".ass", new Set(got.names.map((name) => name.toLowerCase()))), fonts: got.lines, names: got.names } };
}

/**
 * Finds and times the signs for the file a list is for, unless kept or under way; signs kept from a
 * full track are given at once while the look for a signs track goes on, unless it was made already.
 */
export function startSigns(input: For): void {
  const key = keyOf(input.videoId, input.filename);
  if (jobs.has(key)) return;
  let give!: (kept: Kept) => void;
  jobs.set(key, new Promise<Kept>((resolve) => (give = resolve)));
  let fonts!: (kept: Kept | undefined) => void;
  if (input.fonts) fontJobs.set(key, new Promise<Kept | undefined>((resolve) => (fonts = resolve)));
  (async () => {
    const before = await keptFor(key);
    // Signs kept before a configuration asked for their fonts: sent as they are while the look is made again for the fonts.
    const refont = Boolean(input.fonts && before?.found && !fromFull(before) && (before.fonted === undefined || (before.fonted === false && before.fontsLooked !== FONTS_LOOKED)));
    if (before) give(before);
    // Signs kept for this episode say where the show's next ones are, too.
    if (before?.found && !fromFull(before)) void noteWon(input, before).catch(() => undefined);
    if (before && !refont && !(fromFull(before) && !before.settled)) return before;
    const left = await look(input, key, refont ? undefined : before, give, refont ? before : undefined);
    if (left?.found) jobs.set(key, Promise.resolve(left));
    return left;
  })()
    .then((left) => fonts?.(left))
    .catch((error: unknown) => {
      noteError("signs", error);
      // Given already, this changes nothing.
      give({ found: false, at: Date.now() });
      fonts?.(undefined);
    })
    .finally(() =>
      setTimeout(() => {
        jobs.delete(key);
        fontJobs.delete(key);
      }, 60_000).unref()
    );
}

/**
 * The signs kept for the file, or the ones under way within waitMs: "pending" when they are still
 * being found or timed by then, undefined when there are none. `settled` is false while a signs
 * track that would replace them may still be found. With `fonts`, the signs with their songs' own
 * fonts where those are kept or come within the wait; `fontsPending` when they are still being read.
 */
export async function readySigns(
  videoId: string,
  filename: string,
  waitMs: number,
  fonts = false
): Promise<{ script: Script; release: string; signsName: string; settled: boolean; fonts?: string[]; fontsPending?: boolean } | "pending" | undefined> {
  const key = keyOf(videoId, filename);
  const until = Date.now() + Math.max(0, waitMs);
  const within = <T>(job: Promise<T>) => Promise.race([job, new Promise<"pending">((resolve) => setTimeout(() => resolve("pending"), Math.max(0, until - Date.now())).unref())]);
  const running = jobs.get(key);
  let done = running ? await within(running) : await keptFor(key);
  if (done === "pending") return done;
  // Nothing under way and nothing kept, neither signs nor that there are none (a server that started
  // again while they were looked for): not known yet, as while they are being found.
  if (!done) return "pending";
  // The songs' own fonts, where the configuration sends them: the look for them is waited on as the signs are.
  const looking = fonts ? fontJobs.get(key) : undefined;
  let fontsPending = false;
  if (looking) {
    const left = await within(looking);
    if (left === "pending") fontsPending = true;
    else if (left?.found) done = left;
  }
  if (!done?.found || !done.script) return undefined;
  const sent = fonts && done.fonted ? done.fonted : undefined;
  const script = parseScript(sent ? sent.script : done.script);
  if (script && sent) script.fonts = sent.fonts;
  return script ? { script, release: done.release ?? "", signsName: done.signsName ?? "", settled: !fromFull(done) || Boolean(done.settled), ...(sent ? { fonts: sent.names } : {}), ...(fontsPending ? { fontsPending } : {}) } : undefined;
}

/** The signs job under way for the file, if any: done once it has given its first signs, or none. */
export function signsUnderWay(videoId: string, filename: string): Promise<unknown> | undefined {
  return jobs.get(keyOf(videoId, filename));
}

/** What's kept about a file's signs, for diagnostics, the script left out: found or none, from where, how many, settled or still looked for. */
export async function signsKept(videoId: string, filename: string): Promise<Omit<Kept, "script"> | undefined> {
  try {
    const { script: _script, fonted: _fonted, ...rest } = JSON.parse(await readFile(keptFile(keyOf(videoId, filename)), "utf8")) as Kept;
    return rest;
  } catch {
    return undefined;
  }
}

/** The playing file's own dialogue style (signs.ts ownStyleOf), from its header's subtitle tracks; read once, within waitMs. */
export async function fileOwnStyle(aiostreamsUrl: string, videoId: string, type: string, filename: string, waitMs: number): Promise<OwnStyle | undefined> {
  const tracks = await Promise.race([fileSubtitleTracks(aiostreamsUrl, videoId, type, filename), new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), Math.max(0, waitMs)).unref())]);
  return tracks ? ownStyleOf(tracks) : undefined;
}
