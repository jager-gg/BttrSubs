/**
 * Timing by speech on a file with no subtitle track (bySpeech in src/sync.ts): a step timed per
 * stretch, a step too few windows show, how much speech a fit needs, the lead each kind of subtitle
 * keeps before its voice, and five more spots of the audio heard in the background when the first
 * five don't say clearly (hearMoreSpeech), then the spots a step speech hints at calls for
 * (stepSpots). Built from the benchmark's made-up episodes.
 */
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Cue, FileAnchors } from "../src/sync.js";
import { drowned, episode, faithful, heard, retimedByOthers, shifted, speechOnlyFile, srt, srtStarts, stepped, unrelated, type SubLine } from "./synthetic.js";

const CACHE = ".cache-speech-test";
let sync: typeof import("../src/sync.js");
let config: typeof import("../src/config.js").config;

beforeAll(async () => {
  // Before anything loads src/config.ts, which reads CACHE_DIR once.
  process.env.CACHE_DIR = CACHE;
  sync = await import("../src/sync.js");
  ({ config } = await import("../src/config.js"));
});

/** Lets out the fetches held by stalled(): they fail, as offline. */
let release: () => void = () => {};

afterEach(async () => {
  release();
  await sync.settled();
  vi.restoreAllMocks();
});

afterAll(async () => {
  await rm(path.join(process.cwd(), CACHE), { recursive: true, force: true });
});

/** AIOStreams doesn't answer until the test is over: a sync waiting on the read would never end. */
function stalled() {
  const gate = new Promise<void>((resolve) => (release = resolve));
  return vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
    await gate;
    throw new TypeError("offline");
  });
}

const cues = (sub: SubLine[]): Cue[] => sub.map(({ start, end }) => ({ start, end })).sort((a, b) => a.start - b.start);
/** The share of lines a timing puts within `ms` of where they belong. */
const within = (sub: SubLine[], shift: (start: number) => number, ms: number) => sub.filter((l) => Math.abs(l.start + shift(l.start) - l.truth) <= ms).length / sub.length;

describe("timing by speech", () => {
  it("leaves a subtitle as it came when speech puts it within the hearing's own scatter", () => {
    const at = (offset: number) => ({ from: 0, to: 40000, offset, score: 0.8 });
    // Windows a frame or two either side of 0: the subtitle is where it belongs.
    expect(sync.withinHearing([200, 80, 200, 80, -120, 80, -120].map(at))).toBe(true);
    // A median of 0.12 s, or one window 0.4 s off, is a shift to make.
    expect(sync.withinHearing([120, 120, 160].map(at))).toBe(false);
    expect(sync.withinHearing([0, 40, 400].map(at))).toBe(false);
    expect(sync.withinHearing([])).toBe(false);
  });

  const ep = episode(701);
  const voices = heard(ep.lines, 702);
  const translation = retimedByOthers(faithful(ep.lines), 703, { jitter: 250 });

  it("times a subtitle made for another frame rate, rescaled, when speech doesn't time it as written", () => {
    // Made for 25 fps, played at 23.976: every time is short by that much, so it drifts across the file.
    const fast = translation.map((l) => ({ ...l, start: Math.round(l.start * (23.976 / 25)), end: Math.round(l.end * (23.976 / 25)) }));
    const file = speechOnlyFile(ep.duration, voices, { more: true });
    const rated = sync.bySpeechRescaled(file, cues(fast), sync.SPEECH_LEAD_MS);
    expect(rated?.factor).toBeCloseTo(25 / 23.976, 4);
    const plan = sync.planShifts(rated!.anchors, rated!.captions, rated!.reference);
    const share = fast.filter((l) => Math.abs(Math.round(l.start * rated!.factor) + plan(Math.round(l.start * rated!.factor)) - l.truth) <= 300).length / fast.length;
    expect(share).toBeGreaterThan(0.9);
    // As written it doesn't land at one shift: the rate is what times it.
    const asWritten = sync.bySpeech(file, cues(fast));
    expect(!asWritten || sync.withinHearing(asWritten.anchors) === false).toBe(true);
    // A subtitle already at the file's rate gains nothing rescaled: none of the other rates lands.
    expect(sync.bySpeechRescaled(file, cues(translation), sync.SPEECH_LEAD_MS)).toBeUndefined();
  });

  it("times each side of a step by its own windows, once ten windows are heard", () => {
    const sub = stepped(translation, [ep.cuts[2]], [800, 3400]);
    const timed = sync.bySpeech(speechOnlyFile(ep.duration, voices, { more: true }), cues(sub));
    expect(timed?.steps).toBe(1);
    const plan = sync.planShifts(timed!.anchors, cues(sub), timed!.reference);
    expect(within(sub, plan, 300)).toBeGreaterThan(0.9);
    // Each side rests on three windows at least, so the timing passes every whole-file test, even
    // the one a shift per stretch must (the share of windows it rests on), and the verdict is synced.
    expect(timed!.anchors.length).toBeGreaterThanOrEqual(6);
    expect(sync.accountsForFile(speechOnlyFile(ep.duration, voices, { more: true }), cues(sub), plan, timed!.anchors)).toBeUndefined();
    expect(sync.judge(speechOnlyFile(ep.duration, voices, { more: true }), cues(sub)).verdict).toBe("synced");
  });

  it("doesn't time by one shift a subtitle whose step too few windows show", () => {
    // The step at the second break leaves two of the ten windows after it: enough to see, too few to place.
    const sub = stepped(translation, [ep.cuts[3] + 60_000], [800, 3400]);
    const record = speechOnlyFile(ep.duration, voices, { more: true });
    const after = record.windows.filter((w) => w.from > ep.cuts[3] + 60_000 && w.cues.length >= 3).length;
    expect(after).toBe(2);
    expect(sync.bySpeech(record, cues(sub))).toBeUndefined();
    // The same subtitle at one shift is timed.
    expect(sync.bySpeech(record, cues(shifted(translation, 800)))?.anchors.length).toBeGreaterThanOrEqual(8);
  });

  it("times a subtitle further off than the usual search reaches, by one shift for the whole file", () => {
    // Made for a release with 34 s more before its first line: every line 34 s late on this file.
    const late = shifted(translation, 34_000);
    const record = speechOnlyFile(ep.duration, voices, { more: true });
    // The usual search reaches 20 s either way: nothing there.
    expect(sync.bySpeech(record, cues(late))).toBeUndefined();
    const timed = sync.bySpeech(record, cues(late), sync.SPEECH_LEAD_MS, true);
    expect(timed?.far).toBeLessThan(-30_000);
    const plan = sync.planShifts(timed!.anchors, cues(late), timed!.reference);
    expect(within(late, plan, 300)).toBeGreaterThan(0.9);
    expect(sync.judge(record, cues(late)).verdict).toBe("synced");
    // Searched as far, another episode's lines still meet nothing clearly.
    const other = shifted(unrelated(episode(5701, { like: ep }).lines), 34_000);
    expect(sync.bySpeech(record, cues(other), sync.SPEECH_LEAD_MS, true)).toBeUndefined();
    expect(sync.judge(record, cues(other)).verdict).toBe("unsynced");
    // A subtitle within reach is timed by the usual search, not the wider one.
    expect(sync.bySpeech(record, cues(shifted(translation, 800)), sync.SPEECH_LEAD_MS, true)?.far).toBeUndefined();
  });

  it("needs the best shift to stand out by more than chance among few voices", () => {
    // A third of the voices heard, another episode's lines: before, a fit this thin passed on its
    // share alone (score 0.54, margin 0.15 over 13 voices).
    const thin = episode(1062);
    const record = speechOnlyFile(thin.duration, drowned(heard(thin.lines, 7062), 7162, 0.33), { more: true });
    expect(sync.bySpeech(record, cues(unrelated(episode(5062, { like: thin }).lines)))).toBeUndefined();
    // The episode's own lines on the same file still are.
    expect(sync.bySpeech(record, cues(shifted(faithful(thin.lines), -900)))).toBeDefined();
  });

  it("places dub captions closer to their voices than translations", () => {
    const record = speechOnlyFile(ep.duration, voices);
    const captions = cues(shifted(faithful(ep.lines), 1500));
    const asTranslation = sync.bySpeech(record, captions);
    const asDub = sync.bySpeech(record, captions, sync.VOICE_LEAD_MS);
    expect(asTranslation && asDub).toBeTruthy();
    const median = (anchors: Array<{ offset: number }>) => [...anchors].map((a) => a.offset).sort((a, b) => a - b)[anchors.length >> 1];
    expect(median(asDub!.anchors) - median(asTranslation!.anchors)).toBe(200 - sync.VOICE_LEAD_MS);
    for (const ref of ["at000a0300", "at1000c44a1"]) expect(sync.voiceLeadFor(`/cache/${ref}-en.srt`)).toBe(sync.OFFICIAL_CAPTIONS_LEAD_MS);
    expect(sync.voiceLeadFor("/cache/sd123-en.srt")).toBe(sync.VOICE_LEAD_MS);
  });
});

describe("more of the audio heard for a file with no subtitle track", () => {
  const AIOSTREAMS = "https://aiostreams.invalid/stremio/u/p/manifest.json";
  const ep = episode(711);
  const lines = shifted(retimedByOthers(faithful(ep.lines), 713, { jitter: 250 }), 1400);
  /** Speech so drowned by music that five windows don't time the subtitle, and ten do. */
  const sparse = drowned(heard(ep.lines, 712), 714, 0.4);
  let n = 0;
  /** A file with no subtitle track, stored as fileAnchors keeps it, and a subtitle for it on disk. */
  async function play(record: FileAnchors, subtitle: SubLine[]) {
    const filename = `Show.S02E${String(++n).padStart(2, "0")}.mp4`;
    const { cacheKey, cachePath } = await import("../src/cache.js");
    await mkdir(cachePath("anchors"), { recursive: true });
    const anchors = path.join(cachePath("anchors"), `${cacheKey({ kind: "file-anchors", filename })}.json`);
    await writeFile(anchors, JSON.stringify({ ...record, filename }));
    await mkdir(cachePath("subs"), { recursive: true });
    const file = path.join(cachePath("subs"), `${filename}.srt`);
    const sorted = [...subtitle].sort((a, b) => a.start - b.start);
    await writeFile(file, srt(sorted));
    const caption = vi.fn(async () => ({ file }));
    const key = sync.syncKey(`ss${700 + n}`, 2, n, filename);
    const run = () => sync.syncCaptions(key, caption, AIOSTREAMS, `tt0000002:2:${n}`, "series", filename, "Arabic");
    const off = async (served: string) => {
      const starts = srtStarts(await readFile(served, "utf8"));
      return sorted.filter((l, i) => Math.abs(starts[i] - l.truth) <= 300).length / sorted.length;
    };
    /** A download's wait on a hearing: the subtitle synced again once it ends within waitMs. */
    const waited = (waitMs: number, hearing: Promise<unknown> | undefined) => sync.syncedByVoices(key, caption, AIOSTREAMS, `tt0000002:2:${n}`, "series", filename, "Arabic", waitMs, hearing);
    return { filename, anchors, caption, run, key, off, waited, store: (r: FileAnchors) => writeFile(anchors, JSON.stringify({ ...r, filename })) };
  }

  it("hears five more spots when the first five don't time the subtitle, without being waited on", async () => {
    const fetch = stalled();
    const p = await play(speechOnlyFile(ep.duration, sparse), lines);
    const result = await p.run();
    expect(result?.anchors).toHaveLength(0);
    expect(result?.speechPending).toBe(true);
    // The read has started: the file's stream is being looked up (once, with no asking again).
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(String(fetch.mock.calls[0][0])).toContain("/stream/series/");
    expect(sync.MORE_SPOTS).toHaveLength(5);
  });

  it("is what a download of the untimed subtitle waits on: timed by ten windows when they land in its time, nothing past it", async () => {
    stalled();
    const p = await play(speechOnlyFile(ep.duration, sparse), lines);
    expect((await p.run())?.anchors).toHaveLength(0);
    // The further spots are being heard, and a download has that hearing to wait on.
    const hearing = sync.speechBeingHeard(p.filename);
    expect(hearing).toBeDefined();
    // It outlasts the wait: nothing takes the untimed subtitle's place.
    expect(await p.waited(50, hearing)).toBeUndefined();
    // No hearing under way for a file: nothing is waited for.
    expect(sync.speechBeingHeard("Another.Show.S01E01.mp4")).toBeUndefined();
    expect(await p.waited(5000, undefined)).toBeUndefined();
    // The spots land while the download waits (stored as the read stores them): it goes out timed by them.
    const landing = new Promise<void>((resolve) => setTimeout(() => void p.store(speechOnlyFile(ep.duration, sparse, { more: true })).then(resolve), 100));
    const timed = await p.waited(5000, landing);
    expect(timed?.speechPending).toBeUndefined();
    expect(timed?.bySpeech).toBe(true);
    expect(timed?.anchors.length).toBeGreaterThanOrEqual(3);
    expect(await p.off(timed!.file)).toBeGreaterThan(0.9);
  });

  it("syncs again by ten windows once they are heard, and only then", async () => {
    stalled();
    const p = await play(speechOnlyFile(ep.duration, sparse), lines);
    expect((await p.run())?.anchors).toHaveLength(0);
    // Asked again before the audio is in: the same answer, not synced again.
    p.caption.mockClear();
    expect((await p.run())?.speechPending).toBe(true);
    expect(p.caption).not.toHaveBeenCalled();
    expect(await sync.knownSync(p.key, p.filename)).toBe("unsynced");
    // The audio is in (as the background read stores it): the list asks again, and the next request is timed by it.
    await p.store(speechOnlyFile(ep.duration, sparse, { more: true }));
    expect(await sync.knownSync(p.key, p.filename)).toBe("unknown");
    const again = await p.run();
    expect(p.caption).toHaveBeenCalled();
    expect(again?.speechPending).toBeUndefined();
    expect(again?.bySpeech).toBe(true);
    expect(again?.anchors.length).toBeGreaterThanOrEqual(3);
    expect(await p.off(again!.file)).toBeGreaterThan(0.9);
    expect(await sync.knownSync(p.key, p.filename)).toBe("speech");
  });

  it("judges again on ten windows a subtitle the whole-file test refused on five", async () => {
    stalled();
    // The file's own lines for its first 60% only: speech times them where they are, and the windows
    // after hold voices and none of its lines, so it doesn't account for the whole file.
    const voices = heard(ep.lines, 712);
    const part = lines.filter((l) => l.truth < ep.duration * 0.6);
    const p = await play(speechOnlyFile(ep.duration, voices), part);
    expect(sync.bySpeech(speechOnlyFile(ep.duration, voices), cues(part))).toBeDefined();
    const first = await p.run();
    expect(first?.anchors).toHaveLength(0);
    expect(first?.noFit).toBe(true);
    expect(first?.speechPending).toBe(true);
    expect(await sync.knownSync(p.key, p.filename)).toBe("wrong");
    // Once more of the audio is heard, the refusal by five windows isn't final: it is synced again.
    await p.store(speechOnlyFile(ep.duration, voices, { more: true }));
    expect(await sync.knownSync(p.key, p.filename)).toBe("unknown");
    const again = await p.run();
    expect(p.caption).toHaveBeenCalledTimes(2);
    expect(again?.speechPending).toBeUndefined();
    expect(again?.anchors).toHaveLength(0);
    expect(await sync.knownSync(p.key, p.filename)).toBe("wrong");
  });

  it("isn't started when five windows time the subtitle clearly", async () => {
    const fetch = stalled();
    const p = await play(speechOnlyFile(ep.duration, heard(ep.lines, 712)), lines);
    const result = await p.run();
    expect(result?.anchors.length).toBe(5);
    expect(result?.speechPending).toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("isn't started again once the five more spots have been heard", async () => {
    const fetch = stalled();
    const p = await play(speechOnlyFile(ep.duration, drowned(heard(ep.lines, 712), 714, 0.12), { more: true }), lines);
    const result = await p.run();
    expect(result?.speechPending).toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("is held back while today's reads leave too little for syncs a viewer waits on", async () => {
    const before = config.dailyReadGb;
    try {
      const fetch = stalled();
      // 5 windows of 40 s at 2 Mb/s are 50 MB: more than 80% of a 60 MB day.
      config.dailyReadGb = 0.06;
      const p = await play({ ...speechOnlyFile(ep.duration, sparse), bitrate: 2_000_000 }, lines);
      expect((await p.run())?.speechPending).toBe(true);
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      config.dailyReadGb = before;
    }
  });

  it("isn't started for a file too heavy to hear in the background", async () => {
    const fetch = stalled();
    expect(sync.moreSpeechCost({ bitrate: 70_000_000 })).toBeGreaterThan(800e6);
    expect(sync.moreSpeechCost({ bitrate: 3_500_000 })).toBeLessThan(90e6);
    const p = await play({ ...speechOnlyFile(ep.duration, sparse), bitrate: 70_000_000 }, lines);
    expect((await p.run())?.speechPending).toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("leaves the file's readings as they were when the read fails", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("offline"));
    const p = await play(speechOnlyFile(ep.duration, sparse), lines);
    expect((await p.run())?.speechPending).toBe(true);
    await sync.settled();
    // Still five windows, so a later request may try again.
    const stored = JSON.parse(await readFile(p.anchors, "utf8")) as FileAnchors;
    expect(stored.windows).toHaveLength(5);
    expect(sync.moreSpeechToHear(stored)).toBe(true);
  });

  it("is only for files with no subtitle track", () => {
    const record = speechOnlyFile(ep.duration, sparse);
    expect(sync.moreSpeechToHear(record)).toBe(true);
    expect(sync.moreSpeechToHear({ ...record, speechOnly: undefined })).toBe(false);
    expect(sync.moreSpeechToHear({ ...record, audio: undefined })).toBe(false);
    expect(sync.moreSpeechToHear({ ...record, rounds: 1 })).toBe(false);
  });

  describe("a step speech hints at and can't place", () => {
    const stepEp = episode(720);
    const voices = drowned(heard(stepEp.lines, 721), 722, 0.4);
    const cut = stepEp.cuts[2];
    const sub = stepped(faithful(stepEp.lines), [cut], [0, 1800]);
    const ten = speechOnlyFile(stepEp.duration, voices, { more: true });
    /** The file once the audio has been heard at `spots` too, as the background read stores it. */
    const heardAt = (spots: number[]): FileAnchors => ({
      ...ten,
      rounds: 2,
      windows: [...ten.windows, ...spots.map((from) => ({ from, to: from + 40000, cues: voices.filter((c) => c.start >= from && c.end <= from + 40000) }))].sort((a, b) => a.from - b.from)
    });

    it("is heard where the step calls for once the five more spots are, then timed per stretch", async () => {
      const fetch = stalled();
      expect(sync.bySpeech(ten, cues(sub))).toBeUndefined();
      const p = await play(ten, sub);
      const first = await p.run();
      expect(first?.anchors).toHaveLength(0);
      expect(first?.speechPending).toBe(true);
      // On the side before the step (the one with fewer windows on its shift), up to the first window after it.
      const spots = first!.stepSpots!;
      expect(spots).toHaveLength(sync.MORE_SPOTS.length);
      expect(Math.max(...spots)).toBeLessThan(cut + 200_000);
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(await sync.knownSync(p.key, p.filename)).toBe("unsynced");
      // Heard: synced again, each side by its own windows.
      await p.store(heardAt(spots));
      expect(await sync.knownSync(p.key, p.filename)).toBe("unknown");
      const again = await p.run();
      expect(again?.speechPending).toBeUndefined();
      expect(again?.stepSpots).toBeUndefined();
      expect(again?.bySpeech).toBe(true);
      expect(await p.off(again!.file)).toBeGreaterThan(0.9);
    });

    it("is heard once a file: not again once that round is in", async () => {
      const fetch = stalled();
      const spots = sync.stepSpots(ten, cues(sub), 40000)!;
      // As though another subtitle had used the round: still not placed, and nothing more is read.
      const used = { ...heardAt(spots.slice(0, 1)), rounds: 2 };
      const p = await play(used, sub);
      const result = await p.run();
      expect(result?.speechPending).toBeUndefined();
      expect(fetch).not.toHaveBeenCalled();
      expect(sync.stepSpeechToHear(used)).toBe(false);
      expect(sync.stepSpeechToHear(ten)).toBe(true);
      expect(sync.stepSpeechToHear(speechOnlyFile(stepEp.duration, voices))).toBe(false);
    });

    it("isn't called for by a subtitle speech times by one shift", () => {
      const one = shifted(faithful(stepEp.lines), 1800);
      expect(sync.stepSpots(ten, cues(one), 40000)).toBeUndefined();
    });
  });

  it("places spots in the middle of the longest stretches not heard yet", () => {
    const w = (from: number) => ({ from, to: from + 10 });
    // Stretches of 0-100, 110-300 and 310-400: 110-300 first, then 0-100, then the first of the
    // equal ones left (110-200, 210-300 and 310-400).
    expect(sync.unheardMiddles([w(100), w(300)], 0, 400, 10, 1)).toEqual([200]);
    expect(sync.unheardMiddles([w(100), w(300)], 0, 400, 10, 3)).toEqual([45, 150, 200]);
    // A middle not worth hearing (no lines there) is passed over, and the halves beside it tried.
    expect(sync.unheardMiddles([w(100), w(300)], 0, 400, 10, 2, (at) => at !== 200)).toEqual([45, 150]);
    // None once no stretch left holds a window.
    expect(sync.unheardMiddles([w(0)], 0, 15, 10, 2)).toEqual([]);
  });
});
