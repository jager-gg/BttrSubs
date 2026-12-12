/**
 * A text subtitle made from a file's picture subtitles, for a language no source has a subtitle that
 * syncs in. Read once per file and language, in the background, and kept: as a subtitle of the
 * title (kept.ts lists it for every release, ranked after anything a source has), with a note
 * beside it of what was read.
 *
 * The lines' times are the index's own (mkv.ts pictureLines); only their words are read
 * (pictureText.ts). A track is kept only when the recogniser is sure of it, so a track in a script
 * it can't read, or a font it reads badly, gives nothing rather than wrong words.
 */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { writeFileAtomic } from "./cache.js";
import { pictureFileName, picturesFolder } from "./kept.js";
import { languageCode, languageTitle } from "./langcodes.js";
import { forcedByLines, pictureLines } from "./mkv.js";
import { pictureTracks, readPictureLines, scriptOf, type PictureLine, type PictureTrack } from "./pictureText.js";
import { backgroundReadFits } from "./reads.js";
import { count } from "./stats.js";

/** The tag of a played file in the names of what was read off it (kept.ts). */
export const pictureTag = (filename: string) => `p${createHash("sha256").update(filename).digest("hex").slice(0, 12)}`;

/** What is asked for: a played file's picture subtitles in one language, as text. */
export interface PictureAsk {
  /** The played file, as its readings are kept under (name and size). */
  filename: string;
  imdbId: string;
  season?: number;
  episode?: number;
  /** The language wanted, as a configuration names it ("French"). */
  language: string;
  /** The file's address, asked for only when a read begins. */
  open: () => Promise<string>;
}

/** What a read came to, kept beside the subtitle (or alone, when none was kept). */
export interface PictureNote {
  filename: string;
  language: string;
  track?: number;
  /** Lines kept as text; unset when nothing was kept. */
  lines?: number;
  /** Why nothing was kept. */
  refused?: string;
  requests?: number;
  bytes?: number;
  ms?: number;
  /** The middle row's sureness, and the share of rows read surely enough (SURE_ROW). */
  sure?: number;
  sureShare?: number;
}

/**
 * A row read with at least this sureness counts as read, and a track is kept when SURE_SHARE of its
 * rows are. Calibration (a 58-minute episode's English track, 1,161 rows): the middle row 1.00, a
 * tenth of rows under 0.97, 5 lines of 775 under 0.9, 4 of those misread.
 */
const SURE_ROW = 0.9;
const SURE_SHARE = 0.9;
/** A track with fewer lines than this isn't a full subtitle (signs, a few forced lines). */
const MIN_LINES = 20;
/** The share of a track's lines its timing must tell from the blocks that clear them, for only those to be read. */
const TOLD_SHARE = 0.35;
/** A line read without that: it ends where the next block starts, this long at most, or after this when it is the last. */
const MAX_LINE_MS = 10_000;
const DEFAULT_LINE_MS = 2500;
/** What a block that shows a line takes to read, for the day's read limit. Calibration (three tracks of one episode): 9.2 to 11.3 MB for 548 to 775 lines. */
const BLOCK_BYTES = 20_000;
/**
 * A track with fewer than this share of the entries the file's dialogue tracks have (their middle one) isn't
 * the full subtitle: a few forced lines in a track not marked so. Calibration (an episode's 16 full
 * tracks): 1,096 to 1,553 entries each, the smallest 0.92 of the middle one.
 */
const FULL_SHARE = 0.5;
/** Tracks that aren't the dialogue, by their names. */
const NOT_DIALOGUE = /comment|sign|song|forced|karaoke/i;
/** Tracks for the hearing impaired, by their names: taken when a language has no other. */
const FOR_HEARING_IMPAIRED = /\bsdh\b|hearing|\bcc\b|\bhi\b/i;

const noteFile = (ask: Pick<PictureAsk, "filename" | "imdbId" | "language">) => path.join(picturesFolder(), ask.imdbId, `${pictureTag(ask.filename)}.${ask.language.toLowerCase().replace(/[^a-z]/g, "")}.json`);

/** What an earlier read of this file in this language came to, when there was one. */
export async function pictureNote(ask: Pick<PictureAsk, "filename" | "imdbId" | "language">): Promise<PictureNote | undefined> {
  try {
    return JSON.parse(await readFile(noteFile(ask), "utf8")) as PictureNote;
  } catch {
    return undefined;
  }
}

/**
 * The file's full picture track in a language: a plain one before one for the hearing impaired, the
 * longest of its kind. A forced flag is held to the track's lines (forcedByLines).
 */
export function trackFor(tracks: PictureTrack[], language: string): PictureTrack | undefined {
  const wanted = language.toLowerCase();
  const fullest = Math.max(0, ...tracks.map((t) => t.places.length));
  const dialogue = tracks.filter((t) => !forcedByLines(t.track.forced, t.places.length, fullest) && !NOT_DIALOGUE.test(t.track.name) && t.places.length >= MIN_LINES * 2);
  const sizes = dialogue.map((t) => t.places.length).sort((a, b) => a - b);
  const middle = sizes[sizes.length >> 1] ?? 0;
  const mine = dialogue.filter((t) => languageTitle(t.track.language).toLowerCase() === wanted && t.places.length >= middle * FULL_SHARE);
  const rank = (t: PictureTrack) => Number(FOR_HEARING_IMPAIRED.test(t.track.name));
  return mine.sort((a, b) => rank(a) - rank(b) || b.places.length - a.places.length)[0];
}

/**
 * A capital I that a sans-serif face draws as a bare stroke is read as a small L. In English a
 * small L doesn't stand alone, start a contraction, or start a word before a capital or a
 * consonant no English word has after it there; each of those is the pronoun or a capital I.
 */
export function englishStrokes(text: string): string {
  return text
    .replace(/(^|[^\p{L}])l(?=['’](?:m|ll|ve|d|s)\b)/gu, "$1I")
    .replace(/(^|[^\p{L}'’])l(?=[^\p{L}'’]|$)/gu, "$1I")
    .replace(/(^|[^\p{L}])l(?=[A-Z])/gu, "$1I")
    .replace(/(^|[.!?]\s+|^[-–—]\s*)l(?=[bcdfghjkmnpqrstvwxz])/gmu, "$1I");
}

const stamp = (ms: number) => {
  const t = Math.max(0, Math.round(ms));
  const pad = (n: number, width = 2) => String(n).padStart(width, "0");
  return `${pad(Math.floor(t / 3_600_000))}:${pad(Math.floor(t / 60_000) % 60)}:${pad(Math.floor(t / 1000) % 60)},${pad(t % 1000, 3)}`;
};

/** The lines read as a SubRip file: each with the end its index timing gives, a row of the picture a row of text. */
export function asSubRip(lines: PictureLine[], ends: Map<number, number>, language: string): string {
  const english = language.toLowerCase() === "english";
  const out: string[] = [];
  for (const line of lines) {
    const rows = line.rows.map((r) => (english ? englishStrokes(r.text) : r.text).replace(/\s+/g, " ").trim()).filter(Boolean);
    if (!rows.length) continue;
    out.push(`${out.length + 1}\n${stamp(line.start)} --> ${stamp(ends.get(line.start) ?? line.start + DEFAULT_LINE_MS)}\n${rows.join("\n")}\n`);
  }
  return out.join("\n");
}

const reading = new Map<string, Promise<PictureNote>>();

/** Whether this file's picture subtitles in this language are being read now. */
export const readingPictures = (ask: Pick<PictureAsk, "filename" | "language">) => reading.has(`${ask.filename}\n${ask.language}`);

/**
 * Reads a file's picture subtitles in a language as text, once: what an earlier read came to is
 * given back as it is, and a read under way is joined. A read that ends for a reason of the file
 * (no such track, a script with no recogniser, words not read surely) is noted and not tried again;
 * one that a refused or failed read of the file stopped leaves no note, and is tried again when
 * asked.
 */
export function readPictures(ask: PictureAsk): Promise<PictureNote> {
  const key = `${ask.filename}\n${ask.language}`;
  const running = reading.get(key);
  if (running) return running;
  const job = (async (): Promise<PictureNote> => {
    const before = await pictureNote(ask);
    if (before) return before;
    const started = Date.now();
    const note: PictureNote = { filename: ask.filename, language: ask.language };
    const keep = (result: PictureNote, text?: string) => {
      const dir = path.join(picturesFolder(), ask.imdbId);
      // The kept file's name carries the language's code whole, region and all (kept.ts reads it back).
      const code = languageCode(ask.language) ?? "";
      if (text !== undefined && code) writeFileAtomic(path.join(dir, pictureFileName(code, pictureTag(ask.filename), ask.season, ask.episode)), text);
      writeFileAtomic(noteFile(ask), JSON.stringify(result));
      return result;
    };
    const url = await ask.open();
    const tracks = await pictureTracks(url);
    if (!tracks) return keep({ ...note, refused: "the file has no index of its subtitle blocks" });
    const mine = trackFor(tracks, ask.language);
    if (!mine) return keep({ ...note, refused: "the file has no full picture subtitle in this language" });
    const script = scriptOf(mine.track.language);
    if (!script) return keep({ ...note, track: mine.track.number, refused: "no recogniser reads this language's script" });
    if (mine.track.packing === "other") return keep({ ...note, track: mine.track.number, refused: "the track's blocks are packed in a way not undone here" });
    // The blocks that show a line, by the track's timing, so those that clear the screen aren't fetched.
    // Where the timing tells too few apart, every block is read, and a line ends where the next block starts.
    const shown = pictureLines(mine.places);
    const told = shown.length >= (mine.places.length / 2) * TOLD_SHARE;
    const ends = told
      ? new Map(shown.map((l) => [l.start, l.end]))
      : new Map(mine.places.map((p, i) => [p.start, Math.min(p.start + MAX_LINE_MS, mine.places[i + 1]?.start ?? p.start + DEFAULT_LINE_MS)]));
    const places = mine.places.filter((p) => ends.has(p.start));
    // Nobody waits on this read: it keeps to the share of the day's read limit that background reads have.
    // Past it nothing is noted, so the read is asked for again another day.
    if (!backgroundReadFits(places.length * BLOCK_BYTES)) throw new Error("the day's read limit leaves no room for it");
    const spent = { requests: 0, bytes: 0 };
    const lines = await readPictureLines(url, mine.track, places, script, { spent });
    const rows = lines.flatMap((l) => l.rows.map((r) => r.sure)).sort((a, b) => a - b);
    const sureShare = rows.length ? rows.filter((s) => s >= SURE_ROW).length / rows.length : 0;
    const result: PictureNote = { ...note, track: mine.track.number, requests: spent.requests, bytes: spent.bytes, ms: Date.now() - started, sure: rows[rows.length >> 1] ?? 0, sureShare: Math.round(sureShare * 1000) / 1000 };
    count("pictures.read");
    count("pictures.bytes", spent.bytes);
    if (lines.length < MIN_LINES) return keep({ ...result, refused: `only ${lines.length} of its lines could be read` });
    if (sureShare < SURE_SHARE) return keep({ ...result, refused: `the recogniser is sure of ${Math.round(sureShare * 100)}% of its rows, under ${SURE_SHARE * 100}%` });
    const text = asSubRip(lines, ends, ask.language);
    count("pictures.kept");
    return keep({ ...result, lines: lines.length }, text);
  })();
  reading.set(key, job);
  const done = () => reading.delete(key);
  job.then(
    (note) => {
      done();
      console.log(`pictures: ${ask.filename}: ${ask.language} ${note.refused ? `not kept: ${note.refused}` : `${note.lines} lines kept as text`}${note.requests ? ` (track ${note.track}, ${note.requests} requests, ${Math.round((note.bytes ?? 0) / 1024)} KB, ${Math.round((note.ms ?? 0) / 1000)} s, sure of ${Math.round((note.sureShare ?? 0) * 100)}% of rows)` : ""}`);
    },
    (error: unknown) => {
      done();
      console.log(`pictures: ${ask.filename}: ${ask.language} not read: ${error instanceof Error ? error.message : String(error)}`);
    }
  );
  return job;
}

/** For tests: forgets the reads under way. */
export function forgetPictureReads(): void {
  reading.clear();
}
