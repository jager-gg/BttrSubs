import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const CACHE = mkdtempSync(path.join(os.tmpdir(), "bttrsubs-downloads-"));
let downloads: typeof import("../src/downloads.js");

const SRT = "1\n00:00:01,000 --> 00:00:02,000\nHello there.\n\n2\n00:00:03,000 --> 00:00:04,000\nGeneral greeting.\n";

beforeAll(async () => {
  process.env.CONFIG_SECRET = "downloads-test-secret-downloads-test-1";
  process.env.CACHE_DIR = CACHE;
  downloads = await import("../src/downloads.js");
});
afterEach(() => vi.unstubAllGlobals());
afterAll(() => rmSync(CACHE, { recursive: true, force: true }));

describe("the time a fetch has", () => {
  it("runs from where the fetch starts, so a wait before it leaves it whole, and ends with the request's budget", () => {
    const asked = 1_000_000;
    const budgetEnds = asked + 8000;
    // Started at once: three seconds.
    expect(downloads.fetchUntil(budgetEnds, 3000, asked)).toBe(asked + 3000);
    // Started after the request waited 3.2 s for something else: still three seconds, not already over.
    expect(downloads.fetchUntil(budgetEnds, 3000, asked + 3200)).toBe(asked + 6200);
    // Never past the budget.
    expect(downloads.fetchUntil(budgetEnds, 3000, asked + 5500)).toBe(budgetEnds);
  });
});

describe("a subtitle asked for by several requests at once", () => {
  it("is downloaded from its source once, and every request gets the same whole file", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", vi.fn(async () => {
      calls++;
      await new Promise((resolve) => setTimeout(resolve, 50));
      return new Response(SRT);
    }));
    const keys = { subsource: "sk_a_key_for_the_test_1" };
    const got = await Promise.all([1, 2, 3, 4, 5].map(() => downloads.getCachedSubtitleFile("ss880001", 1, 2, keys)));
    expect(calls).toBe(1);
    expect(new Set(got.map((g) => g.file)).size).toBe(1);
    expect(readFileSync(got[0].file, "utf8")).toBe(SRT);
    // The same download, asked for as another episode's at the same moment: still one.
    const [a, b] = await Promise.all([downloads.getCachedSubtitleFile("ss880002", 1, 1, keys), downloads.getCachedSubtitleFile("ss880002", 1, 2, keys)]);
    expect(calls).toBe(2);
    expect(a.file).not.toBe(b.file);
    // Nothing half-written is left beside them.
    for (const folder of ["downloads", "subtitles"]) expect(readdirSync(path.join(CACHE, folder)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });

  it("is asked for once more when its source refuses for asking too often, and only once", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", vi.fn(async () => (++calls === 1 ? new Response("slow down", { status: 429, headers: { "retry-after": "0" } }) : new Response(SRT))));
    const got = await downloads.getCachedSubtitleFile("osen-880011", 1, 2, {});
    expect(calls).toBe(2);
    expect(readFileSync(got.file, "utf8")).toContain("General greeting.");
    // Refused twice, it fails: nothing is asked a third time.
    calls = 0;
    vi.stubGlobal("fetch", vi.fn(async () => (calls++, new Response("slow down", { status: 429, headers: { "retry-after": "0" } }))));
    await expect(downloads.getCachedSubtitleFile("osen-880012", 1, 2, {})).rejects.toThrow(/HTTP 429/);
    expect(calls).toBe(2);
  });

  it("is tried again after a download that failed, by the next request", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", vi.fn(async () => (++calls === 1 ? new Response("no", { status: 500 }) : new Response(SRT))));
    const keys = { subsource: "sk_a_key_for_the_test_1" };
    const both = await Promise.allSettled([downloads.getCachedSubtitleFile("ss880003", 1, 1, keys), downloads.getCachedSubtitleFile("ss880003", 1, 1, keys)]);
    expect(both.map((r) => r.status)).toEqual(["rejected", "rejected"]);
    expect(calls).toBe(1);
    expect(readFileSync((await downloads.getCachedSubtitleFile("ss880003", 1, 1, keys)).file, "utf8")).toBe(SRT);
    expect(calls).toBe(2);
  });
});

describe("an OpenSubtitles upload whose relay answers with nothing to show", () => {
  const PROMO = "WEBVTT\n\nheader\n00:00:01.000 --> 00:00:06.000\n>>OpenSubtitles v3+ v0.0.4<<\n<u>=>Show.S01E02.srt</u>\n";
  const VTT = "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHello there.\n\n00:00:03.000 --> 00:00:04.000\nGeneral greeting.\n";
  /** Each host's answer, and the hosts asked in order. */
  function hosts(relay: () => Response | Promise<Response>, mirror: () => Response | Promise<Response>) {
    const asked: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input instanceof Request ? input.url : input));
      asked.push(`${url.hostname}${url.pathname}`);
      return url.hostname === "api.thesubtitledb.org" ? mirror() : relay();
    }));
    return asked;
  }
  const mirrored = { thesubtitledb: true };

  it("is taken from TheSubtitleDB under the same id, and nothing empty is kept", async () => {
    const asked = hosts(() => new Response(PROMO), () => new Response(SRT));
    const got = await downloads.getCachedSubtitleFile("osen-880021", 1, 2, mirrored);
    expect(readFileSync(got.file, "utf8")).toBe(SRT);
    expect(asked).toEqual(["opensubtitles.stremio.homes/sub.vtt/", "api.thesubtitledb.org/get/880021"]);
    expect(downloads.holdsLines(Buffer.from("WEBVTT\n\n\n"))).toBe(false);
  });

  it("counts as no answer when neither holds lines, keeps nothing, and is asked for again by the next request", async () => {
    hosts(() => new Response(PROMO), () => new Response("not here", { status: 404 }));
    await expect(downloads.getCachedSubtitleFile("osen-880022", 1, 2, mirrored)).rejects.toMatchObject({ name: "SourceSilent" });
    expect(readdirSync(path.join(CACHE, "downloads")).filter((name) => name.includes("880022"))).toEqual([]);
    const asked = hosts(() => new Response(VTT), () => new Response("not here", { status: 404 }));
    expect(readFileSync((await downloads.getCachedSubtitleFile("osen-880022", 1, 2, mirrored)).file, "utf8")).toContain("General greeting.");
    expect(asked[0]).toBe("opensubtitles.stremio.homes/sub.vtt/");
  });

  it("isn't asked of TheSubtitleDB for a person who has that source off, nor when the relay answers in good time", async () => {
    const off = hosts(() => new Response(PROMO), () => new Response(SRT));
    await expect(downloads.getCachedSubtitleFile("osen-880023", 1, 2, {})).rejects.toMatchObject({ name: "SourceSilent" });
    expect(off).toEqual(["opensubtitles.stremio.homes/sub.vtt/"]);
    const quick = hosts(() => new Response(VTT), () => new Response(SRT));
    expect(readFileSync((await downloads.getCachedSubtitleFile("osen-880024", 1, 2, mirrored)).file, "utf8")).toContain("General greeting.");
    expect(quick).toEqual(["opensubtitles.stremio.homes/sub.vtt/"]);
  });

  it("comes from TheSubtitleDB while the relay is still answering, and from the relay when TheSubtitleDB has none", async () => {
    const slow = () => new Promise<Response>((resolve) => setTimeout(() => resolve(new Response(VTT)), 1500));
    const started = Date.now();
    hosts(slow, () => new Response(SRT));
    expect(readFileSync((await downloads.getCachedSubtitleFile("osen-880025", 1, 2, mirrored)).file, "utf8")).toBe(SRT);
    expect(Date.now() - started).toBeLessThan(1400);
    hosts(slow, () => new Response("not here", { status: 404 }));
    expect(readFileSync((await downloads.getCachedSubtitleFile("osen-880026", 1, 2, mirrored)).file, "utf8")).toContain("General greeting.");
  }, 10000);

  it("is asked for again where a copy with nothing to show was kept", async () => {
    const { mkdirSync, writeFileSync, existsSync } = await import("node:fs");
    for (const folder of ["downloads", "subtitles"]) mkdirSync(path.join(CACHE, folder), { recursive: true });
    writeFileSync(path.join(CACHE, "downloads", "osen-880027.bin"), "WEBVTT\n\n\n");
    const empty = path.join(CACHE, "subtitles", "osen-880027-1-2.vtt");
    writeFileSync(empty, "WEBVTT\n\n\n");
    hosts(() => new Response(PROMO), () => new Response(SRT));
    const got = await downloads.getCachedSubtitleFile("osen-880027", 1, 2, mirrored);
    expect(readFileSync(got.file, "utf8")).toBe(SRT);
    expect(existsSync(empty)).toBe(false);
  });
});
