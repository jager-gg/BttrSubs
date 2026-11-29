/**
 * Timing by words (src/words.ts): a subtitle of another release timed by the words it shares with one
 * already timed to the file, in stretches; another episode's words, a recap of one, and a phrase said
 * again and again time nothing. Then the same through syncCaptions, with the subtitle kept as fitting
 * the file. Made-up dialogue: every word is a made-up token, so nothing here is anyone's text.
 */
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { measureByWords, timingByWords, wordsOf, type SaidLine } from "../src/words.js";

/** A seeded random number source. */
function random(seed: number) {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** An episode's dialogue: sentences of made-up words, each said at a time, a pause between. */
function dialogue(seed: number, minutes = 40): Array<{ at: number; words: string[] }> {
  const next = random(seed);
  const out: Array<{ at: number; words: string[] }> = [];
  for (let at = 20000; at < minutes * 60000 - 10000; ) {
    const words = Array.from({ length: 4 + Math.floor(next() * 9) }, () => `w${Math.floor(next() * 3000)}`);
    out.push({ at, words });
    at += words.length * 300 + 400 + Math.floor(next() * 2500);
  }
  return out;
}

/** The dialogue as one subtitle writes it: a line per sentence (or split in two), each at `shift(at)`. */
function written(said: Array<{ at: number; words: string[] }>, shift: (at: number) => number, split = 0, seed = 1): SaidLine[] {
  const next = random(seed);
  return said.flatMap(({ at, words }) => {
    const start = at + shift(at);
    const end = start + words.length * 300;
    if (next() >= split || words.length < 8) return [{ start, end, text: words.join(" ") }];
    const half = Math.floor(words.length / 2);
    const mid = start + half * 300;
    return [
      { start, end: mid, text: words.slice(0, half).join(" ") },
      { start: mid, end, text: words.slice(half).join(" ") }
    ];
  });
}

describe("timing by words", () => {
  const said = dialogue(11);
  // The file's release: 140 s more at the start, 28 s more after a break 10 minutes in.
  const onFile = (at: number) => 140000 + (at > 600000 ? 28000 : 0);
  const reference = written(said, onFile, 0.3, 2);

  it("times another release's subtitle by the stretches its words show", () => {
    const captions = written(said, () => 0, 0.1, 3);
    const timed = timingByWords(captions, reference);
    expect(timed?.stretches).toHaveLength(2);
    // Every line within a fifth of a second of where its words are said on the file.
    const off = captions.filter((c) => Math.abs(c.start + timed!.shifts.get(c.start)! - (c.start + onFile(c.start))) > 200);
    expect(off.length).toBeLessThan(captions.length * 0.02);
  });

  it("times nothing by another episode's words", () => {
    expect(timingByWords(written(dialogue(12), () => 0), reference)).toBeUndefined();
  });

  it("times nothing by another episode that opens with a recap of this one", () => {
    const other = dialogue(13);
    const recap = said.slice(0, 25).map((s, i) => ({ at: 20000 + i * 4000, words: s.words }));
    const captions = written([...recap, ...other.map((s) => ({ ...s, at: s.at + 110000 }))], () => 0);
    const measured = measureByWords(captions, reference);
    expect(measured?.placed ?? 0).toBeLessThan(0.15);
    expect(timingByWords(captions, reference)).toBeUndefined();
  });

  it("pairs no phrase said again and again", () => {
    const chorus = "wa wb wc wd we";
    const many = (shift: number): SaidLine[] => Array.from({ length: 300 }, (_, i) => ({ start: i * 5000 + shift, end: i * 5000 + shift + 1500, text: chorus }));
    expect(measureByWords(many(0), many(60000))).toBeUndefined();
  });

  it("reads the words a line says, not its tags, sound descriptions or speaker's name", () => {
    expect(wordsOf("NARRATOR: These <i>twelve</i> [music playing] people (laughs) ♪ arrived")).toEqual(["these", "twelve", "people", "arrived"]);
    expect(wordsOf("{\\an8}Don't go")).toEqual(["don't", "go"]);
  });
});

describe("timing by words in the sync", () => {
  const CACHE = ".cache-words-test";
  let sync: typeof import("../src/sync.js");
  let cache: typeof import("../src/cache.js");
  beforeAll(async () => {
    process.env.CACHE_DIR = CACHE;
    sync = await import("../src/sync.js");
    cache = await import("../src/cache.js");
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await sync.settled();
    await rm(path.join(process.cwd(), CACHE), { recursive: true, force: true });
  });
  const stamp = (ms: number) => `${String(Math.floor(ms / 3600000)).padStart(2, "0")}:${String(Math.floor(ms / 60000) % 60).padStart(2, "0")}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")},${String(ms % 1000).padStart(3, "0")}`;
  const srt = (lines: SaidLine[]) => lines.map((l, i) => `${i + 1}\n${stamp(l.start)} --> ${stamp(l.end)}\n${l.text}\n`).join("\n");

  it("times a subtitle no shift fits by the words of the subtitle kept as fitting the file", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("offline"));
    const said = dialogue(21);
    const onFile = (at: number) => 150000 + (at > 900000 ? 31000 : 0);
    // The file's own track: its lines one after another with no gap, as a broadcast's captions are.
    const track = written(said, onFile, 0.4, 4).map((l, i, all) => ({ ...l, end: all[i + 1]?.start ?? l.end }));
    const filename = "Show.S01E01.WEB.mkv";
    const duration = 45 * 60000;
    const windows = [];
    for (let from = 0; from < duration; from += 60000) windows.push({ from, to: from + 60000, cues: track.filter((c) => c.start >= from && c.start < from + 60000).map(({ start, end }) => ({ start, end })) });
    const anchors = path.join(cache.cachePath("anchors"), `${cache.cacheKey({ kind: "file-anchors", filename })}.json`);
    await mkdir(path.dirname(anchors), { recursive: true });
    await writeFile(anchors, JSON.stringify({ filename, duration, windows, track: 2, source: "index", rounds: 2, subtitleLangs: [], pictureLangs: true }));
    // A subtitle made from that track, timed by it and kept as fitting.
    await mkdir(cache.cachePath("subtitles"), { recursive: true });
    await writeFile(path.join(cache.cachePath("subtitles"), "osen-1-1-1.srt"), srt(track));
    await writeFile(anchors.replace(/\.json$/, ".fitting"), JSON.stringify({ source: "osen-1-1-1.srt", lines: track.map(({ start, end }) => ({ start, end })) }));
    // Another release's subtitle: the same words, lines of its own, 150 s and then 181 s earlier.
    const theirs = written(said, () => 0, 0.1, 5);
    const file = path.join(cache.cachePath("subtitles"), "sd2-2-1-1.srt");
    await writeFile(file, srt(theirs));
    const result = await sync.syncCaptions(sync.syncKey("sd2-2", 1, 1, filename), async () => ({ file }), "https://aiostreams.invalid/stremio/u/p/manifest.json", "tt0000001:1:1", "series", filename, "English");
    expect(result?.byWords).toBe(true);
    expect(result?.anchors.length).toBeGreaterThan(30);
    const offsets = result!.anchors.map((a) => a.offset);
    expect(Math.min(...offsets)).toBeGreaterThan(149000);
    expect(Math.max(...offsets)).toBeLessThan(182000);
    // Another episode's subtitle on the same file is not timed so.
    const otherFile = path.join(cache.cachePath("subtitles"), "sd3-3-1-1.srt");
    await writeFile(otherFile, srt(written(dialogue(22), () => 0)));
    const other = await sync.syncCaptions(sync.syncKey("sd3-3", 1, 1, filename), async () => ({ file: otherFile }), "https://aiostreams.invalid/stremio/u/p/manifest.json", "tt0000001:1:1", "series", filename, "English");
    expect(other?.byWords).toBeUndefined();
    expect(other?.anchors ?? []).toHaveLength(0);
  }, 30000);
});
