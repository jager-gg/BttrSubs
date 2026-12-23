/**
 * Subtitles timed by another subtitle's lines in place of the file's own track (KeptLines in
 * src/sync.ts): on a file whose track the voices show to be off them, and for a translation that
 * fits nothing in a track another translation fits. Built from the benchmark's made-up episodes
 * (test/synthetic.ts), every subtitle of a play against one stored file.
 */
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { FileAnchors } from "../src/sync.js";
import { episode, faithful, heard, indexFile, retimedByOthers, runOn, shifted, srt, srtStarts, stepped, unrelated, windowFile, without, type SubLine } from "./synthetic.js";

const CACHE = ".cache-keptlines-test";
const AIOSTREAMS = "https://aiostreams.invalid/stremio/u/p/manifest.json";
let sync: typeof import("../src/sync.js");

beforeAll(async () => {
  // Before anything loads src/config.ts, which reads CACHE_DIR once.
  process.env.CACHE_DIR = CACHE;
  sync = await import("../src/sync.js");
});

afterEach(async () => {
  await sync.settled();
  vi.restoreAllMocks();
});

afterAll(async () => {
  await rm(path.join(process.cwd(), CACHE), { recursive: true, force: true });
});

let files = 0;
/** A file stored as fileAnchors keeps it, with nothing more of it to read, and subtitles synced to it one by one. */
async function play(record: FileAnchors) {
  const filename = `Show.S01E${String(++files).padStart(2, "0")}.mkv`;
  const { cacheKey, cachePath } = await import("../src/cache.js");
  await mkdir(cachePath("anchors"), { recursive: true });
  await writeFile(path.join(cachePath("anchors"), `${cacheKey({ kind: "file-anchors", filename })}.json`), JSON.stringify({ ...record, filename }));
  await mkdir(cachePath("subs"), { recursive: true });
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
    throw new TypeError("offline");
  });
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  let subs = 0;
  /** A subtitle of this play: `run` syncs it (again, when asked again), `within` is the share of a served file's lines that near where they belong. */
  const subtitle = async (lines: SubLine[], lang: string) => {
    const sorted = [...lines].sort((a, b) => a.start - b.start);
    const file = path.join(cachePath("subs"), `${filename}.${++subs}.srt`);
    await writeFile(file, srt(sorted));
    const key = sync.syncKey(`ss${files}0${subs}`, 1, files, filename);
    /** `fresh`: under a key of its own, as a new sync version makes every result again (the file's kept lines stay). */
    const run = (fresh = "") => sync.syncCaptions(key + fresh, async () => ({ file }), AIOSTREAMS, `tt0000001:1:${files}`, "series", filename, lang);
    const within = async (served: string, ms: number) => {
      const starts = srtStarts(await readFile(served, "utf8"));
      return sorted.filter((l, i) => Math.abs(starts[i] - l.truth) <= ms).length / sorted.length;
    };
    return { run, within, key, name: path.basename(file) };
  };
  /** Lines kept for the file as an earlier run keeps them (KeptLines in src/sync.ts). */
  const keep = async (kind: "voiced" | "fitting", source: string, lines: SubLine[]) => {
    const anchors = path.join(cachePath("anchors"), `${cacheKey({ kind: "file-anchors", filename })}.${kind}`);
    await writeFile(anchors, JSON.stringify({ source, lines: lines.map((l) => ({ start: l.start, end: l.end })) }));
  };
  return { subtitle, keep };
}

/** Every order of a list. */
function orders<T>(items: T[]): T[][] {
  if (items.length <= 1) return [items];
  return items.flatMap((item, i) => orders([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [item, ...rest]));
}

/**
 * A play's subtitles in every order on a file of their own: each synced in that order, asked again
 * (the next play), then made again from scratch as a new sync version does, with what the file kept
 * from the first round, and asked again. A subtitle's timing then must not depend on the order, or on
 * being made again: the lines kept along the way (KeptLines) may change how it gets there, not where
 * it ends. Each answer after a second asking is held against the first order's, line by line: 90% of
 * its lines within 0.3 s of theirs, the reach that counts as synced. The ones that differ are returned.
 * Calibration (the plays below): a subtitle timed by one or the other of two translations that fit the
 * track, by which was kept first, lands 94.8% of its lines within 0.3 s of the other way; one timed by
 * lines that fit a track off its voices, 0%.
 */
async function differByOrder(record: () => FileAnchors, subs: Array<{ label: string; lines: SubLine[]; lang: string }>): Promise<string[]> {
  const settled = new Map<string, number[]>();
  const differ: string[] = [];
  for (const order of orders(subs)) {
    const p = await play(record());
    const handles = [];
    for (const s of order) handles.push({ label: s.label, ...(await p.subtitle(s.lines, s.lang)) });
    for (const round of ["", "-again"]) {
      for (const h of handles) await h.run(round);
      for (const h of handles) {
        const done = await h.run(round);
        const starts = srtStarts(await readFile(done!.file, "utf8"));
        const first = settled.get(h.label);
        if (!first) settled.set(h.label, starts);
        else {
          const same = starts.filter((t, i) => Math.abs(t - first[i]) <= 300).length / Math.max(1, first.length);
          if (starts.length !== first.length || same < 0.9) differ.push(`${h.label} in order ${order.map((s) => s.label).join(", ")}${round ? ", made again" : ""}: ${(same * 100).toFixed(1)}% of lines where the first order put them`);
        }
      }
    }
  }
  return differ;
}

describe("a file whose own track is off its voices", () => {
  const ep = episode(131, { minutes: 42 });
  /** The file's subtitles were taken from another cut: off its audio by another amount each minute, split and joined otherwise. */
  const offBy = [-3300, -5500, -4200, -7500, -3600, -6400, -4900, -6900];
  const track = retimedByOthers(faithful(ep.lines), 133, { merge: 0.3, split: 0.3 }).map((c) => {
    const by = offBy[Math.floor(c.start / 60_000) % offBy.length];
    return { start: c.start + by, end: c.end + by };
  });
  const record = () => indexFile(ep.duration, [track], heard(ep.lines, 132));
  /** A translation made for another cut of the title: later after each of two breaks. */
  const otherCut = () => stepped(retimedByOthers(faithful(ep.lines), 134, { jitter: 150 }), [14 * 60_000, 28 * 60_000], [-1300, -3800, -6400]);

  it("times the other subtitles by the one the voices show to be on them", async () => {
    const p = await play(record());
    const onVoices = await p.subtitle(faithful(ep.lines), "English");
    const first = await onVoices.run();
    expect(first?.overTrack).toBe(true);
    const translation = await p.subtitle(otherCut(), "Arabic");
    const timed = await translation.run();
    expect(timed?.reference).toBe("voiced");
    expect(timed?.bySpeech).toBeUndefined();
    expect(await translation.within(timed!.file, 300)).toBeGreaterThan(0.9);
    // The one on the voices stays as the voices timed it.
    expect((await onVoices.run())?.overTrack).toBe(true);
  });

  it("makes again a subtitle that was synced before that one was known", async () => {
    const p = await play(record());
    const translation = await p.subtitle(otherCut(), "Arabic");
    const before = await translation.run();
    expect(before?.reference).not.toBe("voiced");
    // How it sits on the track is known until the voices show the track to be off them.
    expect(before?.near).toBeGreaterThan(0);
    expect(await sync.knownNear(translation.key)).toBe(before?.near);
    expect((await (await p.subtitle(faithful(ep.lines), "English")).run())?.overTrack).toBe(true);
    expect(await sync.knownNear(translation.key)).toBeUndefined();
    const after = await translation.run();
    expect(after?.reference).toBe("voiced");
    expect(await translation.within(after!.file, 300)).toBeGreaterThan(0.9);
    // Once made by those lines it is finished: asked again, the same answer.
    expect(await translation.run()).toEqual(after);
  });

  it("still refuses another episode's subtitle", async () => {
    const p = await play(record());
    await (await p.subtitle(faithful(ep.lines), "English")).run();
    const wrong = await (await p.subtitle(unrelated(episode(135, { minutes: 42 }).lines), "Arabic")).run();
    expect(wrong?.anchors.length ?? 0).toBe(0);
  });

  it("times the one on the voices by its own kept lines when it is made again, not by lines that fit the track", async () => {
    const p = await play(record());
    // A translation split unlike the track (it fits nothing there), kept on the voices, and a copy
    // of its lines kept as fitting the track, timed as the track is.
    const lines = runOn(without(retimedByOthers(faithful(ep.lines), 136, { jitter: 150 }), 137, 0.5), 138, { merge: 0.6 });
    const onVoices = await p.subtitle(lines.map((l) => ({ ...l, start: l.start + 140, end: l.end + 140 })), "Arabic");
    await p.keep("voiced", onVoices.name, lines);
    await p.keep("fitting", "other.srt", lines.map((l) => {
      const by = offBy[Math.floor(l.start / 60_000) % offBy.length];
      return { ...l, start: l.start + by, end: l.end + by };
    }));
    const timed = await onVoices.run();
    expect(timed?.reference).toBe("voiced");
    expect(await onVoices.within(timed!.file, 300)).toBeGreaterThan(0.9);
  });

  it("times each subtitle the same whatever order they come in, and when made again", async () => {
    const byTrack = (lines: SubLine[]) => lines.map((l) => {
      const by = offBy[Math.floor(l.start / 60_000) % offBy.length];
      return { ...l, start: l.start + by, end: l.end + by };
    });
    const splitOtherwise = runOn(without(retimedByOthers(faithful(ep.lines), 136, { jitter: 150 }), 137, 0.5), 138, { merge: 0.6 });
    const differ = await differByOrder(record, [
      { label: "on the voices", lines: faithful(ep.lines), lang: "English" },
      { label: "another cut", lines: otherCut(), lang: "Arabic" },
      { label: "timed as the track", lines: byTrack(retimedByOthers(faithful(ep.lines), 139, { jitter: 100 })), lang: "Danish" },
      { label: "on the voices, split otherwise", lines: splitOtherwise, lang: "Dutch" }
    ]);
    expect(differ).toEqual([]);
  }, 120_000);
});

describe("a translation that fits nothing in the file's own track", () => {
  const ep = episode(151, { minutes: 44 });
  const cuts = [11 * 60_000, 23 * 60_000, 34 * 60_000];
  const shifts = [-4400, -3300, -5600, -6100];
  /** The file's track: its lines start a second or so from where the subtitles' do, joined and split otherwise. */
  const track = retimedByOthers(faithful(ep.lines), 153, { jitter: 1200, merge: 0.3, split: 0.3 });
  const record = () => indexFile(ep.duration, [track]);
  /** A translation the track times, and one with half the lines, most of them run together, that it can't. */
  const full = () => stepped(faithful(ep.lines), cuts, shifts);
  const condensed = () => stepped(runOn(without(retimedByOthers(faithful(ep.lines), 155, { jitter: 150 }), 154, 0.5), 156, { merge: 0.6 }), cuts, shifts);

  it("is refused on its own, and timed by a translation that fits once the file has one", async () => {
    const p = await play(record());
    const short = await p.subtitle(condensed(), "Danish");
    expect((await short.run())?.anchors.length ?? 0).toBe(0);
    const fits = await (await p.subtitle(full(), "English")).run();
    expect(fits?.anchors.length).toBeGreaterThan(0);
    expect(fits?.reference).not.toBe("subtitle");
    const timed = await short.run();
    expect(timed?.reference).toBe("subtitle");
    expect(await short.within(timed!.file, 1000)).toBeGreaterThan(0.95);
    expect(await short.within(timed!.file, 300)).toBeGreaterThan(0.8);
  });

  it("has how it sits on the file's own lines measured, and one kept without that measure is made again once", async () => {
    const p = await play(record());
    const short = await p.subtitle(condensed(), "Danish");
    await short.run();
    await (await p.subtitle(full(), "English")).run();
    const timed = await short.run();
    expect(timed?.reference).toBe("subtitle");
    expect(timed?.near).toBeGreaterThanOrEqual(0);
    expect(timed?.near).toBeLessThanOrEqual(1);
    // A result kept before the measure was taken: asked for again, it is made again with it, and then kept.
    const meta = timed!.file.replace(/\.[a-z]+$/, ".json");
    const kept = JSON.parse(readFileSync(meta, "utf8"));
    delete kept.near;
    writeFileSync(meta, JSON.stringify(kept));
    const again = await short.run();
    expect(again?.near).toBe(timed?.near);
    expect(JSON.parse(readFileSync(meta, "utf8")).near).toBe(timed?.near);
    expect((await short.run())?.near).toBe(timed?.near);
  });

  it("still refuses another episode's subtitle, and doesn't look at it twice", async () => {
    const p = await play(record());
    await (await p.subtitle(full(), "English")).run();
    const wrong = await p.subtitle(unrelated(episode(157, { minutes: 44 }).lines), "Danish");
    const refused = await wrong.run();
    expect(refused?.anchors.length ?? 0).toBe(0);
    expect(refused?.fittingTried).toBe(true);
  });

  it("times each subtitle the same whatever order they come in, and when made again", async () => {
    const differ = await differByOrder(record, [
      { label: "fits the track", lines: full(), lang: "English" },
      { label: "fits nothing there", lines: condensed(), lang: "Danish" },
      { label: "fits the track too", lines: stepped(retimedByOthers(faithful(ep.lines), 158, { jitter: 150 }), cuts, shifts), lang: "Arabic" }
    ]);
    expect(differ).toEqual([]);
  }, 120_000);
});

describe("a timing by another subtitle's lines that holds for part of the file only", () => {
  const seeded = (seed: number) => {
    let s = seed;
    return () => ((s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296);
  };
  /** A line every 2 to 6 s over 40 minutes. */
  const next = seeded(7);
  const kept: number[] = [];
  for (let t = 10_000; t < 40 * 60_000; t += 2000 + Math.round(next() * 4000)) kept.push(t);
  /** Seven in ten of those lines, each within 0.1 s of its line. */
  const jitter = seeded(8);
  const own = kept.filter(() => jitter() < 0.7).map((t) => t + Math.round((jitter() - 0.5) * 200));

  it("holds when every part meets the lines", () => {
    expect(sync.keptLinesMissed(own, kept)).toBeUndefined();
  });

  it("names the part where the lines are met no more often than chance", () => {
    // From minute 30 the subtitle is 11 s from where the timing puts it.
    const missed = sync.keptLinesMissed(own.map((t) => (t < 30 * 60_000 ? t : t - 11_000)), kept);
    expect(missed).toBeDefined();
    expect(missed!.from).toBeGreaterThan(24 * 60_000);
    expect(missed!.met).toBeLessThan(missed!.lines * 0.3);
  });

  it("doesn't judge a part with too few lines", () => {
    const sparse = [...own.filter((t) => t < 30 * 60_000), 35 * 60_000 + 700, 39 * 60_000 + 700];
    expect(sync.keptLinesMissed(sparse, kept)).toBeUndefined();
  });

  it("counts the parts judged and the ones at chance: a stretch timed wrong is one or two, another episode's most of them", () => {
    expect(sync.partsOnLines(own, kept)).toMatchObject({ judged: 8, missed: [] });
    // One stretch of five minutes, 11 s off.
    const stretch = sync.partsOnLines(own.map((t) => (t >= 20 * 60_000 && t < 25 * 60_000 ? t - 11_000 : t)), kept);
    expect(stretch.judged).toBe(8);
    expect(stretch.missed.length).toBeGreaterThanOrEqual(1);
    expect(stretch.missed.length).toBeLessThan(4);
    // Another episode: its opening and ending meet (the first and last three minutes), nothing between does.
    const other = seeded(9);
    const sibling = own.map((t) => (t < 3 * 60_000 || t > 37 * 60_000 ? t : t + 3000 + Math.round(other() * 5000)));
    const far = sync.partsOnLines(sibling, kept);
    expect(far.missed.length * 2).toBeGreaterThanOrEqual(far.judged);
  });
});

describe("a subtitle on the voices that fits nothing in a track off them", () => {
  const ep = episode(171, { minutes: 44 });
  const cuts = [11 * 60_000, 23 * 60_000, 34 * 60_000];
  const shifts = [-4400, -3300, -5600, -6100];
  /** The file's own track: another cut's, seconds off the voices in every stretch, its lines joined and split otherwise. */
  const track = stepped(retimedByOthers(faithful(ep.lines), 173, { jitter: 1200, merge: 0.3, split: 0.3 }), cuts, shifts);
  const record = () => ({ ...indexFile(ep.duration, [track]), audio: 1, bitrate: 1_000_000 });
  /** A translation on the voices that the track times, in stretches; and one on the voices too, with half the lines, most of them run together, that it can't. */
  const full = () => faithful(ep.lines);
  const condensed = () => runOn(without(retimedByOthers(faithful(ep.lines), 175, { jitter: 150 }), 174, 0.5), 176, { merge: 0.6 });
  /** What a check of the file's audio keeps: the voices in stretches of 30 s, enough of them for a subtitle this thin. */
  const heardSpots = () => {
    const voices = heard(ep.lines, 177);
    return [3, 6, 14, 17, 26, 29, 37].map((minute) => ({ from: minute * 60_000, to: minute * 60_000 + 30_000 })).map((s) => ({ ...s, speech: voices.filter((v) => v.start >= s.from && v.start < s.to) }));
  };
  const hear = async () => {
    const { cacheKey, cachePath } = await import("../src/cache.js");
    const filename = `Show.S01E${String(files).padStart(2, "0")}.mkv`;
    await writeFile(path.join(cachePath("anchors"), `${cacheKey({ kind: "file-anchors", filename })}.spots`), JSON.stringify(heardSpots()));
  };

  it("is moved onto the track by a subtitle that fits it while the file's audio is unheard, and goes out as it came once it has been", async () => {
    const p = await play(record());
    const short = await p.subtitle(condensed(), "Danish");
    await short.run();
    expect((await (await p.subtitle(full(), "English")).run())?.anchors.length).toBeGreaterThan(0);
    const moved = await short.run();
    expect(moved?.reference).toBe("subtitle");
    expect(await short.within(moved!.file, 1000)).toBeLessThan(0.2);
    await hear();
    const again = await short.run("-heard");
    expect(again?.asCame).toBe(true);
    expect(await short.within(again!.file, 300)).toBeGreaterThan(0.95);
  });

  it("goes out as it came on audio heard to time another subtitle by speech, with no check of the file's audio", async () => {
    // The file's readings hold the same stretches as windows heard for speech; nothing is kept for a check.
    const heardForSpeech = heardSpots().map((s) => ({ from: s.from, to: s.to, cues: [], speech: s.speech, heard: true }));
    const base = record();
    const p = await play({ ...base, windows: [...base.windows, ...heardForSpeech].sort((a, b) => a.from - b.from), speechBy: "silero" });
    const short = await p.subtitle(condensed(), "Danish");
    await short.run();
    // The translation the track would move by seconds is on the voices as it came: it goes out so, and its lines are kept in the track's place.
    const whole = await p.subtitle(full(), "English");
    const first = await whole.run();
    expect(first?.asCame).toBe(true);
    expect(await whole.within(first!.file, 300)).toBeGreaterThan(0.95);
    const again = await short.run("-again");
    expect(again?.reference).toBe("voiced");
    expect(await short.within(again!.file, 300)).toBeGreaterThan(0.9);
    // The file's release is remembered as one whose track was found off its voices.
    const { trackOffBefore, forgetOffTracks } = await import("../src/offtracks.js");
    forgetOffTracks();
    expect(await trackOffBefore(`Show.S01E99.mkv`)).toBe(true);
    expect(await trackOffBefore(`Other.Show.S01E99.mkv`)).toBe(false);
  });

  it("has its lines kept in the track's place when the audio lands, so one matched to the track is timed by them when next asked for", async () => {
    const p = await play(record());
    const short = await p.subtitle(condensed(), "Danish");
    await short.run();
    await (await p.subtitle(full(), "English")).run();
    // One made on the track's own cut: where the track has it, as it came, and off the voices with it.
    const matched = await p.subtitle(stepped(retimedByOthers(faithful(ep.lines), 178, { jitter: 100 }), cuts, shifts), "Arabic");
    const before = await matched.run();
    expect(await matched.within(before!.file, 1000)).toBeLessThan(0.2);
    await short.run();
    const filename = `Show.S01E${String(files).padStart(2, "0")}.mkv`;
    await sync.keepWhatIsOnTheVoices(filename, heardSpots());
    await hear();
    const after = await matched.run();
    expect(after?.reference).toBe("voiced");
    expect(await matched.within(after!.file, 300)).toBeGreaterThan(0.9);
  });

  it("has the file's audio asked for when it is the one a list names, and is marked as waiting for it", async () => {
    const { cachePath } = await import("../src/cache.js");
    const p = await play(record());
    const short = await p.subtitle(condensed(), "Danish");
    await short.run();
    await (await p.subtitle(full(), "English")).run();
    const file = path.join(cachePath("subs"), short.name);
    const filename = `Show.S01E${String(files).padStart(2, "0")}.mkv`;
    const ask = (key: string, opts: { listed?: boolean }) => sync.syncCaptions(key, async () => ({ file }), AIOSTREAMS, `tt0000001:1:${files}`, "series", filename, "Danish", opts);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect((await ask(short.key + "-other", {}))?.trackCheckPending).toBeUndefined();
    expect((await ask(short.key + "-listed", { listed: true }))?.trackCheckPending).toBe(true);
    // How it sits on a track under check says nothing yet: no closer subtitle is looked for meanwhile.
    expect(await sync.knownNear(short.key + "-listed")).toBeUndefined();
  });
});

describe("dub captions on a file read in windows", () => {
  const ep = episode(171);
  /** Five windows of a picture track whose lines the dub captions don't follow. */
  const record = (): FileAnchors => ({ ...windowFile(ep.duration, episode(172).lines), image: true });
  const dub = () => shifted(faithful(ep.lines), 2300);

  it("fit nothing in five windows of the track, and are timed by a subtitle that fits the file, over the whole of it", async () => {
    const alone = await play(record());
    expect((await (await alone.subtitle(dub(), undefined as unknown as string)).run())?.anchors.length ?? 0).toBe(0);
    const p = await play(record());
    await p.keep("fitting", "translation.srt", faithful(ep.lines));
    const timed = await (await p.subtitle(dub(), undefined as unknown as string)).run();
    expect(timed?.reference).toBe("subtitle");
    expect(timed!.anchors.length).toBeGreaterThan(10);
    const starts = srtStarts(await readFile(timed!.file, "utf8"));
    const sorted = [...dub()].sort((a, b) => a.start - b.start);
    expect(sorted.filter((l, i) => Math.abs(starts[i] - l.truth) <= 300).length / sorted.length).toBeGreaterThan(0.9);
  });

  it("still refuses another episode's dub captions by those lines", async () => {
    const p = await play(record());
    await p.keep("fitting", "translation.srt", faithful(ep.lines));
    const other = await p.subtitle(unrelated(episode(173).lines), undefined as unknown as string);
    expect((await other.run())?.anchors.length ?? 0).toBe(0);
  });

  it("aren't timed by kept lines on a file timed from its index, where the track is all of the file", async () => {
    const p = await play(indexFile(ep.duration, [episode(172).lines]));
    await p.keep("fitting", "translation.srt", faithful(ep.lines));
    const captions = await p.subtitle(dub(), undefined as unknown as string);
    expect((await captions.run())?.reference).not.toBe("subtitle");
  });
});

describe("kept lines in place of a track read in windows", () => {
  const ep = episode(174);
  it("are laid out minute by minute over the whole file, with the voices heard kept", () => {
    const read = { ...windowFile(ep.duration, ep.lines, ep.lines.map((c) => ({ start: c.start + 150, end: c.end }))) };
    const view = sync.linesView(read, ep.lines);
    const minutes = view.windows.filter((w) => !w.heard);
    expect(view.source).toBe("index");
    expect(minutes.length).toBe(Math.ceil(ep.duration / 60000));
    expect(minutes.reduce((n, w) => n + w.cues.length, 0)).toBe(ep.lines.length);
    expect(view.windows.filter((w) => w.heard).length).toBe(read.windows.length);
    // A file timed from its index keeps its own windows.
    const indexed = indexFile(ep.duration, [ep.lines]);
    expect(sync.linesView(indexed, ep.lines).windows.map((w) => w.from)).toEqual(indexed.windows.map((w) => w.from));
  });

  it("counts a picture track's window read as unheard until a window of it holds voices", () => {
    const pictures: FileAnchors = { ...windowFile(ep.duration, ep.lines), image: true, audio: 1, speechBy: "silero" };
    expect(sync.audioHeard(pictures)).toBe(false);
    expect(sync.audioHeard({ ...pictures, windows: [...pictures.windows, { from: 0, to: 40000, cues: [], speech: [], heard: true }] })).toBe(true);
    expect(sync.audioHeard({ ...pictures, image: false })).toBe(true);
    expect(sync.audioHeard({ ...pictures, speechBy: undefined })).toBe(false);
  });
});
