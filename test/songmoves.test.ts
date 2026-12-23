/**
 * A song the file's own lines place elsewhere than the spoken lines around it (songMoves): found by
 * its own lines where they sit on the file's at one shift only, and left alone otherwise.
 */
import { describe, expect, it } from "vitest";
import { captionCues, songMoves } from "../src/sync.js";

const at = (ms: number) => {
  const cs = Math.round(ms / 10);
  const pad = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${Math.floor(cs / 360000)}:${pad(Math.floor(cs / 6000) % 60)}:${pad(Math.floor(cs / 100) % 60)}.${pad(cs % 100)}`;
};
const event = (style: string, start: number, end: number, text = "words") => `Dialogue: 0,${at(start)},${at(end)},${style},,0,0,0,,${text}`;
const script = (events: string[]) =>
  ["[Script Info]", "ScriptType: v4.00+", "", "[V4+ Styles]", "Format: Name, Fontname, Fontsize", "Style: Default,Arial,40", "", "[Events]", "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text", ...events].join("\n");

/** An opening's lines: twelve of them, unevenly apart, from one second in. */
const SONG = [1000, 5200, 8900, 14100, 17300, 22800, 27500, 31200, 36900, 41000, 47700, 52300];
/** The spoken lines: from two minutes in, every four seconds or so. */
const SPOKEN = Array.from({ length: 30 }, (_, i) => 120_000 + i * 4000 + (i % 3) * 350);
const opening = (style = "OP - TL") => SONG.map((s) => event(style, s, s + 3000));
const talk = () => SPOKEN.map((s) => event("Default", s, s + 2500));
/** The file: its song 900 ms later than written, its spoken lines 11.6 s later. */
const fileStarts = (song = 900, spoken = 11_600) => [...SONG.map((s) => s + song), ...SPOKEN.map((s) => s + spoken)];
const moves = (text: string, file: number[], planned = 11_600) => songMoves(text, captionCues(text, ".ass"), () => planned, file);

describe("a song the file's own lines place elsewhere than the spoken lines around it", () => {
  it("moves by what its own lines say, the karaoke over it too, and a sign after it stays", () => {
    const karaoke = SONG.flatMap((s) => [event("OP - Romaji", s - 400, s + 300, "{\\pos(10,10)}la"), event("OP - Romaji", s + 300, s + 3200, "{\\pos(40,10)}la")]);
    const text = script([...opening(), ...karaoke, event("Title", 85_000, 90_000, "{\\pos(100,100)}Episode"), ...talk()]);
    const found = moves(text, fileStarts());
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ met: 12, lines: 12 });
    expect(Math.abs(found[0].by - (900 - 11_600))).toBeLessThanOrEqual(300);
    // From the first syllable to the last, and no further: the title card keeps the spoken lines' timing.
    expect(found[0].from).toBe(600);
    expect(found[0].to).toBe(55_500);
  });

  it("stays where the timing around it already puts it on the file's lines", () => {
    expect(moves(script([...opening(), ...talk()]), fileStarts(11_600))).toEqual([]);
  });

  it("stays when the file's lines hold it at two places, or at none", () => {
    const text = script([...opening(), ...talk()]);
    const twice = [...fileStarts(), ...SONG.map((s) => s + 20_900)];
    expect(moves(text, twice)).toEqual([]);
    expect(moves(text, SPOKEN.map((s) => s + 11_600))).toEqual([]);
  });

  it("stays when it has too few lines to tell a place from chance, or most of them miss the file's", () => {
    const few = script([...opening().slice(0, 9), ...talk()]);
    expect(moves(few, fileStarts())).toEqual([]);
    const text = script([...opening(), ...talk()]);
    const half = [...SONG.filter((_, i) => i % 2 === 0).map((s) => s + 900), ...SPOKEN.map((s) => s + 11_600)];
    expect(moves(text, half)).toEqual([]);
  });

  it("is two runs where a spoken line falls among its lines, each judged by its own lines", () => {
    const text = script([...opening(), event("Default", 30_000, 31_000), ...talk()]);
    expect(moves(text, fileStarts())).toEqual([]);
  });
});

describe("a signs track's song, its lines cut where another release cut them", () => {
  /** The release's spoken lines, in the track beside the signs. */
  const beside = captionCues(script(talk()), ".ass");
  /** A longer opening: twenty-two lines, unevenly apart. */
  const LONG = Array.from({ length: 22 }, (_, i) => 1000 + i * 3700 + ((i * 7) % 5) * 310);
  const lyrics = (lines = LONG) => lines.map((s) => event("OP - TL", s, s + 3000));
  const karaoke = LONG.flatMap((s) => [event("OP - Romaji", s - 400, s + 300, "{\\pos(10,10)}la"), event("OP - Romaji", s + 300, s + 3200, "{\\pos(40,10)}la")]);
  const signs = script([...lyrics(), ...karaoke, event("Title", 95_000, 99_000, "{\\pos(100,100)}Episode")]);
  const spokenInFile = SPOKEN.map((s) => s + 11_600);
  /** The file holds nineteen of the song's twenty-two lines, 900 ms later than written. */
  const file = [...LONG.filter((_, i) => i % 8 !== 3).map((s) => s + 900), ...spokenInFile];

  it("moves from the looser share up, the karaoke over it too", () => {
    expect(songMoves(signs, beside, () => 11_600, file)).toEqual([]);
    const found = songMoves(signs, beside, () => 11_600, file, 0.8);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ met: 19, lines: 22, from: 600 });
    expect(Math.abs(found[0].by - (900 - 11_600))).toBeLessThanOrEqual(300);
  });

  it("stays when the file's lines hold it at two places", () => {
    expect(songMoves(signs, beside, () => 11_600, [...file, ...LONG.map((s) => s + 20_900)], 0.8)).toEqual([]);
  });

  it("stays with fewer lines than tell the looser share from chance", () => {
    const short = script(lyrics(LONG.slice(0, 15)));
    const held = [...LONG.slice(0, 15).filter((_, i) => i % 8 !== 3).map((s) => s + 900), ...spokenInFile];
    expect(songMoves(short, beside, () => 11_600, held, 0.8)).toEqual([]);
  });

  it("stays among a file's lines that are mostly not its own", () => {
    const crowded = [...file, ...Array.from({ length: 60 }, (_, i) => 2500 + i * 1450)];
    expect(songMoves(signs, beside, () => 11_600, crowded, 0.8)).toEqual([]);
  });
});

describe("karaoke written a syllable an event", () => {
  // Thirteen syllables of one sung line inside 1.7 s, and far from them three lines of the file that start within 1.3 s.
  const syllables = Array.from({ length: 13 }, (_, i) => 60_000 + i * 140);
  const sung = syllables.map((s) => event("ED - Romaji Green", s, s + 120, "{\\pos(10,10)}la"));
  const three = [89_500, 90_040, 90_830];

  it("isn't placed by two or three lines of the file that cover all its starts at once", () => {
    const text = script([...sung, ...talk()]);
    expect(moves(text, [...three, ...SPOKEN.map((s) => s + 11_600)])).toEqual([]);
  });

  it("still moves a song a line an event with its karaoke over it", () => {
    const karaoke = SONG.flatMap((s) => Array.from({ length: 8 }, (_, i) => event("OP - Romaji", s + i * 150, s + i * 150 + 140, "{\\pos(10,10)}la")));
    const text = script([...opening(), ...karaoke, ...talk()]);
    const found = moves(text, fileStarts());
    expect(found).toHaveLength(1);
    expect(found[0].by).toBe(900 - 11_600);
    expect(found[0].lines).toBe(SONG.length);
  });
});
