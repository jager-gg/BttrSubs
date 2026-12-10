import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

let dir: string;
let off: typeof import("../src/offtracks.js");

beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "bttrsubs-offtracks-"));
  process.env.CACHE_DIR = dir;
  off = await import("../src/offtracks.js");
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("a release whose track was found off its voices", () => {
  it("is the same release for every episode, however the name is spelled", () => {
    const a = off.trackRelease("Show.S02E03.1080p.WEB-DL.DDP5.1.H.264-TEAM.mkv/1000000001");
    expect(off.trackRelease("Show S03E04 1080p WEB-DL DDP5 1 H 264-TEAM.mkv/1000000002")).toBe(a);
    expect(off.trackRelease("Show_S02E05_1080p_WEB-DL_DDP5_1_H_264-TEAM.mkv")).toBe(a);
    expect(off.trackRelease("Show.S02E05.1080p.WEB-DL.DDP5.1.H.264-TEAM/1000000003")).toBe(a);
    expect(off.trackRelease("Show.S02E05.1080p.WEB-DL.DDP5.1.H.264-TEAM.mkv.mkv/1000000004")).toBe(a);
    expect(off.trackRelease("Show.S01E02.1080p.WEB.x264")).toBe(off.trackRelease("Show.S01E03.1080p.WEB.x264.mkv"));
    expect(off.trackRelease("Show.S02E03.1080p.WEB-DL.DDP5.1.H.264-CREW.mkv")).not.toBe(a);
    expect(off.trackRelease("Show.S02E03.1080p.BluRay.x264-TEAM.mkv")).not.toBe(a);
  });

  it("is remembered for its other files, and across a restart", async () => {
    expect(await off.trackOffBefore("Show.S02E04.1080p.WEB-DL-TEAM.mkv")).toBe(false);
    await off.noteTrackOff("Show.S02E03.1080p.WEB-DL-TEAM.mkv/123");
    expect(await off.trackOffBefore("Show.S02E04.1080p.WEB-DL-TEAM.mkv")).toBe(true);
    expect(await off.trackOffBefore("Show.S02E04.1080p.WEB-DL-CREW.mkv")).toBe(false);
    off.forgetOffTracks();
    expect(await off.trackOffBefore("Show.S03E01.1080p.WEB-DL-TEAM.mkv")).toBe(true);
  });
});
