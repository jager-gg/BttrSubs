/**
 * A file's picture subtitles read as text and kept: the track chosen, the read done once, what is
 * kept and what isn't, and the kept subtitle listed for the title after everything a source has.
 */
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keptSubtitles, pictureFileName, picturesFolder, resetKept } from "../src/kept.js";
import { compareRanked } from "../src/matching.js";
import { asSubRip, englishStrokes, forgetPictureReads, pictureNote, pictureTag, readPictures, trackFor } from "../src/pictureSubs.js";
import { readRowsWith, type PictureTrack } from "../src/pictureText.js";
import type { RankedSubtitle } from "../src/types.js";
import { release } from "./mkvfile.js";

const segment = (type: number, data: number[]) => [type, data.length >> 8, data.length & 0xff, ...data];
/** A display set that shows one solid block of `rows` by 40 pixels, and one that clears the screen. */
const shows = (rows: number) => {
  const line = [0, 0x80 | 40, 1, 0, 0];
  const data = Array.from({ length: rows }, () => line).flat();
  return Uint8Array.from([
    ...segment(0x16, [7, 128, 4, 56, 0x10, 0, 1, 0x80, 0, 0, 1, 0, 0, 0, 0, 0, 100, 3, 132]),
    ...segment(0x14, [0, 0, 1, 235, 128, 128, 255]),
    ...segment(0x15, [0, 0, 0, 0xc0, 0, 0, data.length + 4, 0, 40, 0, rows, ...data]),
    ...segment(0x80, [])
  ]);
};
const CLEARS = Uint8Array.from([...segment(0x16, [7, 128, 4, 56, 0x10, 0, 2, 0, 0, 0, 0]), ...segment(0x80, [])]);

/** A file with a picture track of `count` lines: each shown for 2 s, the next 3 s after it clears. */
function pictureFile(count: number, language = "fre", name = "French") {
  const lines = Array.from({ length: count }, (_, i) => [
    { start: 10_000 + i * 5000, duration: 0, text: `show ${i}` },
    { start: 12_000 + i * 5000, duration: 0, text: "clear" }
  ]).flat();
  return release({ codec: "S_HDMV/PGS", language, name, lines, encoding: { algo: 3, pack: (data) => (data.toString() === "clear" ? CLEARS : shows(20)) } });
}

function serve(file: Buffer): string[] {
  const asked: string[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const range = new Headers(init?.headers).get("range") ?? "";
    asked.push(`${String(input).split("/").pop()} ${range}`);
    const m = /bytes=(\d+)-(\d*)/.exec(range);
    const from = Number(m?.[1] ?? 0);
    const to = Math.min(m?.[2] ? Number(m[2]) : file.length - 1, file.length - 1);
    return new Response(new Uint8Array(file.subarray(from, to + 1)), { status: 206, headers: { "content-range": `bytes ${from}-${to}/${file.length}` } });
  });
  return asked;
}

const TITLE = "tt0000931";
const ask = (filename: string, language: string, url = "https://files.example/pictures.mkv") => ({ filename, imdbId: TITLE, season: 1, episode: 2, language, open: async () => url });

beforeEach(async () => {
  await rm(path.join(picturesFolder(), TITLE), { recursive: true, force: true });
  resetKept();
  forgetPictureReads();
});
afterEach(() => {
  vi.restoreAllMocks();
  readRowsWith();
});

describe("a file's picture subtitles read as text", () => {
  it("are read once, every shown line with its index timing, and kept as the title's subtitle", async () => {
    const asked = serve(pictureFile(24));
    readRowsWith(async (_script, rows) => rows.map((_, i) => ({ text: `Ligne ${i + 1}`, sure: 0.99 })));
    const filename = "Show.S01E02.1080p.BluRay.REMUX-TEAM.mkv/900";
    const note = await readPictures(ask(filename, "french"));
    expect(note).toMatchObject({ lines: 24, track: 9, sureShare: 1 });
    expect(note.refused).toBeUndefined();
    // No two blocks here come close enough for the timing to tell a line from its clearing: every block is read.
    expect(note.requests).toBe(48);
    const text = await readFile(path.join(picturesFolder(), TITLE, pictureFileName("fr", pictureTag(filename), 1, 2)), "utf8");
    expect(text.split("\n\n")).toHaveLength(24);
    expect(text.startsWith("1\n00:00:10,000 --> 00:00:12,000\nLigne 1\n")).toBe(true);
    expect(text).toContain("24\n00:02:05,000 --> 00:02:07,000\nLigne 1\n");
    // Asked again, nothing is read: the note says what the read came to.
    const reads = asked.length;
    forgetPictureReads();
    expect(await readPictures(ask(filename, "french"))).toMatchObject({ lines: 24 });
    expect(asked.length).toBe(reads);
    // Listed for the title like any kept subtitle, marked as read off pictures.
    const listed = await keptSubtitles({ type: "series", id: `${TITLE}:1:2`, imdbId: TITLE, season: 1, episode: 2 }, ["french"]);
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ source: "kept", language: "french", fromPictures: pictureTag(filename) });
    expect(await keptSubtitles({ type: "series", id: `${TITLE}:1:3`, imdbId: TITLE, season: 1, episode: 3 }, ["french"])).toEqual([]);
  }, 30000);

  it("are a film's subtitle when the file is a film's", async () => {
    serve(pictureFile(24));
    readRowsWith(async (_script, rows) => rows.map(() => ({ text: "Une ligne", sure: 0.99 })));
    const filename = "Film.2003.2160p.UHD.BluRay.REMUX-TEAM.mkv/904";
    const note = await readPictures({ filename, imdbId: TITLE, language: "french", open: async () => "https://files.example/film.mkv" });
    expect(note.lines).toBe(24);
    expect((await readdir(path.join(picturesFolder(), TITLE))).filter((f) => f.endsWith(".srt"))).toEqual([pictureFileName("fr", pictureTag(filename))]);
    expect(pictureFileName("fr", pictureTag(filename))).toMatch(/^film\.fr\.p[0-9a-f]{12}\.srt$/);
    const listed = await keptSubtitles({ type: "movie", id: TITLE, imdbId: TITLE }, ["french"]);
    expect(listed.map((s) => [s.language, s.fromPictures])).toEqual([["french", pictureTag(filename)]]);
    // Not an episode's.
    expect(await keptSubtitles({ type: "series", id: `${TITLE}:1:2`, imdbId: TITLE, season: 1, episode: 2 }, ["french"])).toEqual([]);
  }, 30000);

  it("keep nothing when the recogniser isn't sure of the words, and aren't read again", async () => {
    const asked = serve(pictureFile(24));
    readRowsWith(async (_script, rows) => rows.map(() => ({ text: "xx", sure: 0.6 })));
    const url = "https://files.example/unsure.mkv";
    const filename = "Show.S01E02.1080p.BluRay.REMUX-CREW.mkv/901";
    const note = await readPictures(ask(filename, "french", url));
    expect(note.refused).toMatch(/sure of 0% of its rows/);
    expect(note.lines).toBeUndefined();
    expect((await readdir(path.join(picturesFolder(), TITLE))).filter((f) => f.endsWith(".srt"))).toEqual([]);
    const reads = asked.length;
    forgetPictureReads();
    expect((await readPictures(ask(filename, "french", url))).refused).toBeDefined();
    expect(asked.length).toBe(reads);
  }, 30000);

  it("say why when the file has no such track or its script has no recogniser, without reading a line", async () => {
    const asked = serve(pictureFile(24, "ara", "Arabic"));
    readRowsWith(async () => {
      throw new Error("no row should be read");
    });
    const url = "https://files.example/arabic.mkv";
    expect((await readPictures(ask("Film.2001.REMUX-TEAM.mkv/902", "french", url))).refused).toMatch(/no full picture subtitle in this language/);
    expect((await readPictures(ask("Film.2001.REMUX-TEAM.mkv/902", "arabic", url))).refused).toMatch(/no recogniser reads this language's script/);
    // The header and the index only.
    expect(asked.length).toBeLessThanOrEqual(4);
  }, 30000);

  it("leave no note when a read of the file fails, so it is tried again", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("", { status: 503 }));
    const filename = "Film.2002.REMUX-TEAM.mkv/903";
    await expect(readPictures(ask(filename, "french", "https://files.example/failing.mkv"))).rejects.toThrow();
    expect(await pictureNote(ask(filename, "french"))).toBeUndefined();
  });
});

describe("the track read for a language", () => {
  const track = (number: number, language: string, name: string, entries: number, forced = false): PictureTrack => ({
    track: { number, index: number, type: "subtitle", codec: "S_HDMV/PGS", language, name, forced, default: false },
    places: Array.from({ length: entries }, (_, i) => ({ start: i * 1000, cluster: i, inCluster: 1 })),
    bytesRead: 0
  });
  it("is the plain full one in it: not one for the hearing impaired when there is another, never signs, commentary or forced lines", () => {
    const tracks = [track(3, "eng", "English (SDH)", 1500), track(4, "eng", "English", 1100), track(5, "eng", "English (Commentary)", 2400), track(6, "eng", "Signs", 300), track(7, "fre", "", 900, true), track(8, "ger", "German", 20)];
    expect(trackFor(tracks, "english")?.track.number).toBe(4);
    expect(trackFor(tracks.filter((t) => t.track.number !== 4), "English")?.track.number).toBe(3);
    expect(trackFor(tracks, "french")).toBeUndefined();
    // Too few lines to be a full subtitle.
    expect(trackFor(tracks, "german")).toBeUndefined();
    // A track not marked forced with a fraction of the lines the file's other tracks have isn't the full one.
    const few = [track(3, "eng", "English", 1100), track(4, "fre", "French", 1180), track(5, "ita", "", 90)];
    expect(trackFor(few, "italian")).toBeUndefined();
    expect(trackFor(few, "french")?.track.number).toBe(4);
    // A track flagged forced that holds a full track's lines is the full one; the thin one beside it isn't.
    const flagged = [track(3, "eng", "", 558, true), track(4, "eng", "", 66)];
    expect(trackFor(flagged, "english")?.track.number).toBe(3);
    // The file's only track has nothing to be measured against, and is taken.
    expect(trackFor([track(5, "ita", "", 90)], "italian")?.track.number).toBe(5);
  });
});

describe("a capital I read as a small L", () => {
  it("is put right where English has no small L: alone, before a contraction, before a capital, at a sentence's start before a consonant", () => {
    expect(englishStrokes("l'm sure l can. l'll go, l've said.")).toBe("I'm sure I can. I'll go, I've said.");
    expect(englishStrokes("- l think so.")).toBe("- I think so.");
    expect(englishStrokes("lT is here. lf not, lt's fine. No. lsn't it?")).toBe("IT is here. If not, lt's fine. No. Isn't it?");
    // Words that begin with a small L stay.
    expect(englishStrokes("a little later, let's leave. Hello, all.")).toBe("a little later, let's leave. Hello, all.");
  });

  it("is English's alone: another language's lines are kept as read", () => {
    const lines = [{ start: 1000, rows: [{ text: "l'homme  est là.", sure: 1 }, { text: " ", sure: 1 }] }];
    expect(asSubRip(lines, new Map([[1000, 3000]]), "french")).toBe("1\n00:00:01,000 --> 00:00:03,000\nl'homme est là.\n");
    expect(asSubRip([{ start: 1000, rows: [{ text: "l'm here.", sure: 1 }] }], new Map(), "English")).toBe("1\n00:00:01,000 --> 00:00:03,500\nI'm here.\n");
  });
});

describe("a subtitle read off pictures", () => {
  it("ranks after every subtitle a source has, whatever else is known of them", () => {
    const base = { subtitleId: 1, movieId: 1, language: "french", dubtitleScore: 0, episodeExact: true } as unknown as RankedSubtitle;
    const read = { ...base, fromPictures: "p0123456789ab", quality: 3, hashMatch: true } as RankedSubtitle;
    const made = { ...base, machine: true, quality: 1 } as RankedSubtitle;
    expect([read, made].sort(compareRanked)[0]).toBe(made);
  });

  it("is found in the pictures folder only under a tagged name", async () => {
    const dir = path.join(picturesFolder(), TITLE);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "S01E02.fr.srt"), "1\n00:00:01,000 --> 00:00:02,000\nx\n");
    // A language with a region keeps its whole code in the name, and is listed under that language alone.
    await writeFile(path.join(dir, "S01E02.pt-pt.p0123456789ab.srt"), "1\n00:00:01,000 --> 00:00:02,000\nx\n");
    await writeFile(path.join(dir, "S01E02.pt.p0123456789ab.srt"), "1\n00:00:01,000 --> 00:00:02,000\nx\n");
    const listed = await keptSubtitles({ type: "series", id: `${TITLE}:1:2`, imdbId: TITLE, season: 1, episode: 2 }, ["french", "portuguese"]);
    expect(listed.map((s) => [s.language, s.fromPictures])).toEqual([["portuguese", "p0123456789ab"]]);
  });
});
