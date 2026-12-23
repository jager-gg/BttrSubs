/**
 * The whole-file test every timing must pass (accountsForFile in src/sync.ts): a subtitle of the file
 * starts within it, has lines in nearly every window of it with dialogue, and a timing by fits per
 * window rests on most of those windows. The made-up plays are test/synthetic.ts's.
 */
import { describe, expect, it } from "vitest";
import { accountsForFile, betweenWindows, judge, songSpans, unreadOf, vouchedBy, wholeFile, type Anchor, type Cue, type FileAnchors } from "../src/sync.js";
import { dialogue, episode, faithful, indexFile, shifted, unrelated, without, windowFile, type SubLine } from "./synthetic.js";

const cues = (sub: SubLine[]): Cue[] => [...sub].sort((a, b) => a.start - b.start).map((l) => ({ start: l.start, end: l.end }));
const at = (shift: number) => () => shift;
/** An anchor on every window of the file, at one shift. */
const everyWindow = (found: FileAnchors, offset: number): Anchor[] => found.windows.filter((w) => !w.heard).map((w) => ({ from: w.from, to: w.to, offset, score: 0.8 }));

/** A 24-minute episode, timed from its index. */
const ep = episode(101);
const file = indexFile(ep.duration, [ep.lines]);

describe("how a timing sits on the whole file", () => {
  it("counts the lines inside the file, the windows with dialogue that hold one, and those the timing rests on", () => {
    const sub = cues(faithful(ep.lines));
    const talking = (windows: FileAnchors["windows"]) => windows.filter((x) => x.cues.length >= 6).length;
    expect(wholeFile(file, sub, at(0), everyWindow(file, 0).slice(0, 5))).toEqual({ inside: 1, windows: talking(file.windows), covered: talking(file.windows), anchored: talking(file.windows.slice(0, 5)) });
    // Moved three minutes late, the last lines fall past the end and the first minutes hold none.
    const late = wholeFile(file, sub, at(180000));
    expect(late.inside).toBeLessThan(1);
    expect(late.covered).toBeLessThan(late.windows);
  });

  it("passes the file's own subtitle, shifted, with a stray line far past the end", () => {
    const sub = [...cues(shifted(faithful(ep.lines), 2300)), { start: 2 * 3600000, end: 2 * 3600000 + 2000 }];
    expect(accountsForFile(file, sub, at(-2300), everyWindow(file, -2300))).toBeUndefined();
  });

  it("refuses a subtitle most of whose lines start past the file's end", () => {
    const film = episode(404, { minutes: 95, opening: false, breaks: 0 });
    expect(accountsForFile(file, cues(unrelated(film.lines)), at(0))).toMatch(/of its lines start within the file/);
  });

  it("refuses one that has lines in only a stretch of the file", () => {
    const trailer = dialogue(156, 2000, 150000);
    expect(accountsForFile(file, trailer, at(0))).toMatch(/has lines in only \d+ of the file's \d+ windows/);
  });

  it("refuses a timing by window fits that rests on too few of the file's windows, or on fewer than three", () => {
    const sub = cues(faithful(ep.lines));
    const all = everyWindow(file, 0);
    expect(accountsForFile(file, sub, at(0), all)).toBeUndefined();
    expect(accountsForFile(file, sub, at(0), all.slice(0, Math.floor(all.length / 2)))).toMatch(/rests on only/);
    const three = windowFile(ep.duration, ep.lines);
    const anchors = everyWindow(three, 0);
    expect(accountsForFile(three, sub, at(0), anchors)).toBeUndefined();
    expect(accountsForFile({ ...three, windows: three.windows.slice(0, 2) }, sub, at(0), anchors.slice(0, 2))).toMatch(/rests on only 2/);
  });

  it("counts only windows with dialogue: an index minute of a few lines, a bridge and heard speech don't count", () => {
    const sparse: FileAnchors = {
      ...file,
      windows: [
        ...file.windows.map((w) => (w.from < 600000 ? w : { ...w, cues: w.cues.slice(0, 3) })),
        { from: 0, to: 60000, cues: ep.lines.slice(0, 40), bridge: true },
        { from: 0, to: 40000, cues: [], speech: ep.lines.slice(0, 20), heard: true }
      ]
    };
    const early = cues(faithful(ep.lines.filter((c) => c.start < 600000)));
    const w = wholeFile(sparse, early, at(0));
    expect(w.windows).toBe(file.windows.filter((x) => x.from < 600000 && x.cues.length >= 6).length);
    expect(w.covered).toBe(w.windows);
  });
});

describe("the verdict, with the whole-file test", () => {
  it("still syncs this file's own subtitle, from another release", () => {
    expect(judge(file, cues(shifted(faithful(ep.lines), 2300))).verdict).toBe("synced");
  });

  it("refuses what the windows measured alone let through: too few of them to judge", () => {
    // A trailer's 30 lines meet one or two of the file's windows: the tests of measured windows
    // judge nothing below three, so the whole-file check is what refuses them.
    expect(judge(file, dialogue(156, 2000, 150000)).verdict).not.toBe("synced");
    // A sparse film's subtitle: few windows overlap it well enough to be measured.
    const film = without(unrelated(episode(2031, { minutes: 95, opening: false, breaks: 0 }).lines), 2031, 0.5);
    expect(judge(file, cues(film)).verdict).not.toBe("synced");
  });
});

describe("a file read in windows", () => {
  const read = windowFile(ep.duration, ep.lines);
  const other = cues(unrelated(episode(202).lines));

  it("vouches for its own subtitle by the line starts it meets, and not for another episode's", () => {
    const own = vouchedBy(read, cues(shifted(faithful(ep.lines), 2300)), at(-2300));
    expect(own.vouched).toBe(true);
    expect(own.lines.met).toBeGreaterThan(own.lines.chance * 3);
    expect(vouchedBy(read, other, at(0)).vouched).toBe(false);
  });

  it("refuses a timing every window carries when its lines meet the file's no more than chance", () => {
    expect(accountsForFile(read, other, at(0), everyWindow(read, 0))).toMatch(/read in 5 windows, and its line starts meet \d+ of their \d+ lines where chance gives/);
    expect(accountsForFile(read, cues(faithful(ep.lines)), at(0), everyWindow(read, 0))).toBeUndefined();
  });

  it("asks that only of a window read: a file timed from its index, or a timing speech gave, is left to the other tests", () => {
    expect(accountsForFile(file, other, at(0), everyWindow(file, 0))).toBeUndefined();
    expect(accountsForFile(read, other, at(0), undefined, true)).toBeUndefined();
  });

  it("vouches by the voices heard in the windows where the lines are another timing's", () => {
    // Voices a beat after each line of the subtitle, on a track whose lines are another episode's.
    const sub = cues(faithful(ep.lines));
    const voices = sub.map((c) => ({ start: c.start + 150, end: c.end }));
    const dubbed = windowFile(ep.duration, episode(202).lines, voices);
    const met = vouchedBy(dubbed, sub, at(0));
    expect(met.vouched).toBe(true);
    expect(met.voices.met).toBeGreaterThan(met.lines.met);
    // By the voices only: a timing that was fitted to the voices is held to the lines alone (a speech timing at another frame rate).
    expect(met.byLines).toBe(false);
    expect(vouchedBy(read, cues(faithful(ep.lines)), at(0)).byLines).toBe(true);
    expect(vouchedBy(dubbed, other.map((c) => ({ start: c.start + 700, end: c.end + 700 })), at(0)).vouched).toBe(false);
  });

  it("reads more before its first window and between each two, clear of what is read", () => {
    const starts = betweenWindows(read);
    expect(starts.length).toBe(5);
    for (const start of starts) for (const w of read.windows) expect(Math.abs(w.from - start)).toBeGreaterThanOrEqual(30000);
    expect(starts[0]).toBe(Math.round(ep.duration * 0.05));
  });
});

describe("where a file read in windows is read for its songs", () => {
  const read = windowFile(ep.duration, ep.lines);
  const first = read.windows[0];

  it("is what of a song's stretch no window holds, from the file's start to its end", () => {
    expect(unreadOf(read, [{ from: -20000, to: 120000 }])).toEqual([{ from: 0, to: 120000 }]);
    // A window in the middle of the stretch is left out of it.
    expect(unreadOf(read, [{ from: first.from - 30000, to: first.to + 30000 }])).toEqual([
      { from: first.from - 30000, to: first.from },
      { from: first.to, to: first.to + 30000 }
    ]);
    expect(unreadOf(read, [{ from: first.from, to: first.to }])).toEqual([]);
    expect(unreadOf(read, [{ from: ep.duration - 60000, to: ep.duration + 60000 }])).toEqual([{ from: ep.duration - 60000, to: ep.duration }]);
  });

  it("is read no longer than three minutes at a time, and two stretches that touch as one", () => {
    expect(unreadOf(read, [{ from: 0, to: 60000 }, { from: 50000, to: 90000 }])).toEqual([{ from: 0, to: 90000 }]);
    const [long] = unreadOf({ duration: 3_600_000, windows: [] }, [{ from: 0, to: 600000 }]);
    expect(long.to - long.from).toBe(180000);
  });

  it("names the stretch of each run long enough to be a song, as timed, with the reach either side", () => {
    const line = (start: number, style: string) => `Dialogue: 0,${stamp(start)},${stamp(start + 2000)},${style},,0,0,0,,x`;
    const stamp = (ms: number) => `${Math.floor(ms / 3600000)}:${String(Math.floor(ms / 60000) % 60).padStart(2, "0")}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}.${String(Math.floor(ms / 10) % 100).padStart(2, "0")}`;
    const song = Array.from({ length: 12 }, (_, i) => line(10000 + i * 5000, "Song"));
    // Two signs, and a style of signs used through the episode: longer than any song.
    const signs = [line(300000, "Sign"), line(400000, "Sign"), ...Array.from({ length: 12 }, (_, i) => line(200000 + i * 100000, "Place"))];
    const ass = ["[Events]", "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text", ...song, ...signs].join("\n");
    expect(songSpans(ass, [], () => 12000)).toEqual([{ from: 10000 + 12000 - 30000, to: 10000 + 11 * 5000 + 2000 + 12000 + 30000 }]);
  });
});
