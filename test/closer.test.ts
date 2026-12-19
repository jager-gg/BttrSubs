/**
 * The pick among a track's ranked subtitles by how closely each sits on the playing file (closer.ts),
 * and the search for it that a list starts and a download asks after.
 */
import { rm } from "node:fs/promises";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { CLOSE_NEAR, closerOf, closerOnceHeard, closerSearch, closerThan, forgetCloser, noteWon, releaseOf, wonBefore } from "../src/closer.js";
import { nearShare } from "../src/sync.js";

// A cache folder of this file's own, set before anything loads src/config.ts (which reads CACHE_DIR once):
// what sat on a file's lines is kept on disk, and one run's records mustn't meet the next run's.
const CACHE = vi.hoisted(() => {
  process.env.CACHE_DIR = ".cache-closer-test";
  return ".cache-closer-test";
});
const emptied = () => rm(path.join(process.cwd(), CACHE), { recursive: true, force: true });
beforeAll(emptied);
afterAll(emptied);

afterEach(() => forgetCloser());

describe("how closely a subtitle sits on the file", () => {
  it("is the share of its line starts within 0.3 s of a line start of the file", () => {
    const file = [1000, 4000, 9000, 15000];
    expect(nearShare([1000, 4200, 9300, 15301], file)).toBe(0.75);
    expect(nearShare([2000, 6000], file)).toBe(0);
    expect(nearShare([], file)).toBe(0);
    expect(nearShare([1000], [])).toBe(0);
  });
});

describe("the pick among the subtitles ranked after a loose one", () => {
  const tried = (...nears: number[]) => nears.map((near, i) => ({ ref: `ss${i + 1}`, near }));
  it("is the first that sits on the file's lines, not the closest of them", () => {
    expect(closerOf(0.6, tried(0.7, 0.93, 0.98))?.ref).toBe("ss2");
  });
  it("is the closest when none sits on the file's lines, if closer by a clear margin", () => {
    expect(closerOf(0.47, tried(0.5, 0.75, 0.62))?.ref).toBe("ss2");
    expect(closerOf(0.69, tried(0.75, 0.62))).toBeUndefined();
  });
  it("is none when nothing was tried, or the listed one sits as closely", () => {
    expect(closerOf(0.6, [])).toBeUndefined();
    expect(closerOf(0.85, tried(CLOSE_NEAR))).toBeUndefined();
  });
});

describe("a search for a closer subtitle", () => {
  const at = ["/config", "tt0000001:1:5", "Arabic", "Show.S01E05.mkv/1"] as const;
  it("runs once for a listed subtitle, and its answer is there for the download", async () => {
    let runs = 0;
    const seek = async () => (runs++, { ref: "ss2", season: 1, episode: 5, near: 0.97 });
    expect(await closerSearch(...at, "ss1", seek)).toMatchObject({ ref: "ss2" });
    expect(await closerSearch(...at, "ss1", seek)).toMatchObject({ ref: "ss2" });
    expect(runs).toBe(1);
    expect(await closerThan(...at, "ss1", 0)).toMatchObject({ ref: "ss2", near: 0.97 });
  });
  it("answers nothing for a subtitle no search was made for, or one still under way past the wait", async () => {
    expect(await closerThan(...at, "ss1", 50)).toBeUndefined();
    let done: (found: undefined) => void = () => undefined;
    void closerSearch(...at, "ss3", () => new Promise<undefined>((resolve) => (done = resolve)));
    const began = Date.now();
    expect(await closerThan(...at, "ss3", 80)).toBeUndefined();
    expect(Date.now() - began).toBeLessThan(1000);
    done(undefined);
  });
  it("forgets a search begun before the file's lines were replaced by others, and keeps one begun after", async () => {
    const found = { ref: "ss6", season: 1, episode: 5, near: 0.95 };
    await closerSearch(...at, "ss5", async () => found);
    const began = Date.now();
    // Lines kept before the search began, or never: its answer stands.
    expect(await closerThan(...at, "ss5", 0, async () => undefined)).toMatchObject({ ref: "ss6" });
    expect(await closerThan(...at, "ss5", 0, async () => began - 60_000)).toMatchObject({ ref: "ss6" });
    // Lines kept since: it measured closeness to the ones they replaced.
    expect(await closerThan(...at, "ss5", 0, async () => began + 1000)).toBeUndefined();
    expect(await closerThan(...at, "ss5", 0)).toBeUndefined();
  });
  it("lets nothing take the listed subtitle's place while the file's audio is still being heard past the wait", async () => {
    const found = { ref: "ss8", season: 1, episode: 5, near: 0.95 };
    const never = async () => { throw new Error("not asked"); };
    // No hearing under way: the closer one stands, and nothing is waited for.
    expect(await closerOnceHeard(found, false, never, never)).toBe(found);
    expect(await closerOnceHeard(undefined, true, never, never)).toBeUndefined();
    // The hearing ended within the wait: the search is asked again, and its answer then is the one.
    expect(await closerOnceHeard(found, true, async () => true, async () => undefined)).toBeUndefined();
    expect(await closerOnceHeard(found, true, async () => true, async () => found)).toBe(found);
    // It outlasted the wait: the measure is in doubt, and the search isn't asked.
    expect(await closerOnceHeard(found, true, async () => false, never)).toBeUndefined();
  });
  it("answers nothing when the search fails", async () => {
    expect(await closerSearch(...at, "ss4", async () => { throw new Error("source down"); })).toBeUndefined();
  });
});

describe("what sat on a file's lines before", () => {
  const file = (episode: number) => `Show.S01E${String(episode).padStart(2, "0")}.1080p.WEB-TEAM.mkv/${1_000_000 + episode}`;
  it("names a release the same for every episode of it", () => {
    expect(releaseOf(file(5))).toBe(releaseOf(file(12)));
    expect(releaseOf(file(5))).not.toBe(releaseOf("Show.S01E05.720p.HDTV-CREW.mkv/1000005"));
  });
  it("is remembered for the season and language, the playing release's first, and kept on disk", async () => {
    expect(await wonBefore("tt0000901", 1, "Arabic", file(5))).toEqual([]);
    await noteWon("tt0000901", 1, "Arabic", "Show.S01E04.720p.HDTV-CREW.mkv/9", "ss71");
    await noteWon("tt0000901", 1, "Arabic", file(5), "ss72");
    await noteWon("tt0000901", 1, "Arabic", "Show.S01E05.720p.HDTV-CREW.mkv/9", "ss73");
    expect(await wonBefore("tt0000901", 1, "Arabic", file(6))).toEqual(["ss72", "ss73", "ss71"]);
    expect(await wonBefore("tt0000901", 1, "arabic", "Show.S01E06.720p.HDTV-CREW.mkv/9")).toEqual(["ss73", "ss71", "ss72"]);
    // Another season or language has nothing of it.
    expect(await wonBefore("tt0000901", 2, "Arabic", file(6))).toEqual([]);
    expect(await wonBefore("tt0000901", 1, "Danish", file(6))).toEqual([]);
    // Read again from the file after a restart.
    forgetCloser();
    expect(await wonBefore("tt0000901", 1, "Arabic", file(6))).toEqual(["ss72", "ss73", "ss71"]);
  });
  it("keeps the latest four of a season, each once", async () => {
    for (const ref of ["ss81", "ss82", "ss83", "ss84", "ss85", "ss83"]) await noteWon("tt0000902", 1, "Arabic", file(1), ref);
    expect(await wonBefore("tt0000902", 1, "Arabic", file(2))).toEqual(["ss83", "ss85", "ss84", "ss82"]);
  });
});
