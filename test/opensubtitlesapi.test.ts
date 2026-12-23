/**
 * OpenSubtitles' own download as the last place an upload's file is asked for: only when its relay
 * answers with nothing to show and TheSubtitleDB doesn't hold it, within what the key is allowed a day.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const CACHE = mkdtempSync(path.join(os.tmpdir(), "bttrsubs-osapi-"));
let downloads: typeof import("../src/downloads.js");
let api: typeof import("../src/opensubtitlesApi.js");
let config: (typeof import("../src/config.js"))["config"];

const SRT = "1\n00:00:01,000 --> 00:00:02,000\nHello there.\n\n2\n00:00:03,000 --> 00:00:04,000\nGeneral greeting.\n";
const PROMO = "WEBVTT\n\nheader\n00:00:01.000 --> 00:00:06.000\n>>OpenSubtitles v3+ v0.0.4<<\n<u>=>Show.S01E02.srt</u>\n";
const mirrored = { thesubtitledb: true };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const tomorrow = () => new Date(Date.now() + 6 * 3600_000).toISOString();

interface Asked {
  at: string;
  headers: Record<string, string>;
  body?: unknown;
}
/** The relay answers with its promo alone and TheSubtitleDB has nothing; `own` answers for OpenSubtitles' API and its file host. */
function sites(own: (asked: Asked) => Response | undefined): Asked[] {
  const all: Asked[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    const asked: Asked = { at: `${url.hostname}${url.pathname}`, headers: Object.fromEntries(new Headers(init?.headers).entries()), ...(typeof init?.body === "string" ? { body: JSON.parse(init.body) } : {}) };
    all.push(asked);
    if (url.hostname === "api.thesubtitledb.org") return new Response("not here", { status: 404 });
    if (url.hostname === "opensubtitles.stremio.homes") return new Response(PROMO);
    return own(asked) ?? new Response("nothing", { status: 404 });
  }));
  return all;
}
const ownAsks = (all: Asked[]) => all.filter((a) => a.at.endsWith("opensubtitles.com/api/v1/download")).map((a) => a.at);

beforeAll(async () => {
  process.env.CONFIG_SECRET = "osapi-test-secret-osapi-test-secret-1";
  process.env.CACHE_DIR = CACHE;
  downloads = await import("../src/downloads.js");
  api = await import("../src/opensubtitlesApi.js");
  config = (await import("../src/config.js")).config;
});
beforeEach(() => {
  api.forgetApiDownloads();
  Object.assign(config, { openSubtitlesApiKey: "a_key_for_the_test_01", openSubtitlesApiDownloads: true });
});
afterEach(() => vi.unstubAllGlobals());
afterAll(() => rmSync(CACHE, { recursive: true, force: true }));

describe("an OpenSubtitles upload nothing else has the file of", () => {
  it("is downloaded from OpenSubtitles' own API by the file id its search gave, with the key alone", async () => {
    await api.rememberFileIds([[880101, 5501]]);
    const all = sites((asked) => {
      if (asked.at === "api.opensubtitles.com/api/v1/download") return json({ link: "https://www.opensubtitles.com/download/abc/subfile/show.srt", requests: 1, remaining: 99, reset_time_utc: tomorrow() });
      if (asked.at.startsWith("www.opensubtitles.com/download/")) return new Response(SRT);
      return undefined;
    });
    const got = await downloads.getCachedSubtitleFile("osen-880101", 1, 2, mirrored);
    expect(readFileSync(got.file, "utf8")).toBe(SRT);
    const asked = all.find((a) => a.at === "api.opensubtitles.com/api/v1/download");
    expect(asked?.body).toEqual({ file_id: 5501 });
    expect(asked?.headers["api-key"]).toBe("a_key_for_the_test_01");
    expect(asked?.headers.authorization).toBeUndefined();
    // Asked last: the relay and TheSubtitleDB came first.
    expect(all.map((a) => a.at).slice(0, 2)).toEqual(["opensubtitles.stremio.homes/sub.vtt/", "api.thesubtitledb.org/get/880101"]);
    // What is left, and of how many: the answer's count of those made and those left.
    expect(api.apiDownloadsLeft()).toMatchObject({ remaining: 99, total: 100 });
    expect(api.apiUsage()).toMatchObject({ used: 1, total: 100 });
    // The next day, before any download: none used, of the same allowance, counted again at midnight UTC.
    const nextDay = api.apiUsage(Date.now() + 7 * 3600_000);
    expect(nextDay).toMatchObject({ used: 0, total: 100 });
    expect(new Date(nextDay.resetAt).toISOString().slice(11)).toBe("00:00:00.000Z");
    // Kept past a restart.
    api.forgetApiDownloads();
    expect(api.apiDownloadsLeft()).toBeUndefined();
    await new Promise((resolve) => setTimeout(resolve, 50));
    await api.recallApiDay();
    expect(api.apiDownloadsLeft()).toMatchObject({ remaining: 99, total: 100 });
    expect(api.apiUsage()).toMatchObject({ used: 1, total: 100 });
  });

  it("isn't asked for once the day's downloads are spent, nor after a refusal, until the count starts again", async () => {
    await api.rememberFileIds([[880102, 5502], [880103, 5503], [880104, 5504]]);
    let all = sites((asked) => {
      if (asked.at === "api.opensubtitles.com/api/v1/download") return json({ link: "https://www.opensubtitles.com/download/abc/subfile/show.srt", remaining: 0, reset_time_utc: tomorrow() });
      if (asked.at.startsWith("www.opensubtitles.com/download/")) return new Response(SRT);
      return undefined;
    });
    // The last one of the day still comes.
    expect(readFileSync((await downloads.getCachedSubtitleFile("osen-880102", 1, 2, mirrored)).file, "utf8")).toBe(SRT);
    expect(api.apiDownloadsOn()).toBe(false);
    all = sites(() => json({ link: "https://www.opensubtitles.com/download/abc/subfile/show.srt", remaining: 5, reset_time_utc: tomorrow() }));
    await expect(downloads.getCachedSubtitleFile("osen-880103", 1, 2, mirrored)).rejects.toMatchObject({ name: "SourceSilent" });
    expect(ownAsks(all)).toEqual([]);
    // The day over: asked again. A refusal then stops it until the time the answer names.
    expect(api.apiDownloadsOn(Date.now() + 7 * 3600_000)).toBe(true);
    api.forgetApiDownloads();
    await api.rememberFileIds([[880103, 5503], [880104, 5504]]);
    all = sites((asked) => (asked.at === "api.opensubtitles.com/api/v1/download" ? json({ message: "You have downloaded your allowed 5 subtitles for 24h.", remaining: 0, reset_time_utc: tomorrow() }, 406) : undefined));
    await expect(downloads.getCachedSubtitleFile("osen-880103", 1, 2, mirrored)).rejects.toMatchObject({ name: "SourceSilent" });
    await expect(downloads.getCachedSubtitleFile("osen-880104", 1, 2, mirrored)).rejects.toMatchObject({ name: "SourceSilent" });
    expect(ownAsks(all)).toEqual(["api.opensubtitles.com/api/v1/download"]);
  });

  it("isn't asked for with no key, with the switch off, or for an upload no search gave a file id for", async () => {
    await api.rememberFileIds([[880105, 5505]]);
    const all = sites(() => json({ link: "https://www.opensubtitles.com/download/abc/subfile/show.srt", remaining: 4, reset_time_utc: tomorrow() }));
    config.openSubtitlesApiDownloads = false;
    await expect(downloads.getCachedSubtitleFile("osen-880105", 1, 2, mirrored)).rejects.toMatchObject({ name: "SourceSilent" });
    Object.assign(config, { openSubtitlesApiDownloads: true, openSubtitlesApiKey: undefined });
    await expect(downloads.getCachedSubtitleFile("osen-880105", 1, 2, mirrored)).rejects.toMatchObject({ name: "SourceSilent" });
    config.openSubtitlesApiKey = "a_key_for_the_test_01";
    await expect(downloads.getCachedSubtitleFile("osen-880106", 1, 2, mirrored)).rejects.toMatchObject({ name: "SourceSilent" });
    expect(ownAsks(all)).toEqual([]);
  });

  it("keeps the file ids across a restart, the newest when there are too many", async () => {
    await api.rememberFileIds([[880107, 5507]]);
    api.forgetApiDownloads();
    const all = sites((asked) => {
      if (asked.at === "api.opensubtitles.com/api/v1/download") return json({ link: "https://www.opensubtitles.com/download/abc/subfile/show.srt", remaining: 3, reset_time_utc: tomorrow() });
      if (asked.at.startsWith("www.opensubtitles.com/download/")) return new Response(SRT);
      return undefined;
    });
    expect(readFileSync((await downloads.getCachedSubtitleFile("osen-880107", 1, 2, mirrored)).file, "utf8")).toBe(SRT);
    expect(all.find((a) => a.at === "api.opensubtitles.com/api/v1/download")?.body).toEqual({ file_id: 5507 });
  });
});
