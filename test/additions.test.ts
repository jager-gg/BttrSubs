import { rm } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { StremioSubtitleRequest, SubSourceSubtitle } from "../src/types.js";

type Matching = typeof import("../src/matching.js");
type Sources = typeof import("../src/sources.js");
type Profile = typeof import("../src/profile.js");
type Net = typeof import("../src/net.js");
type Text = typeof import("../src/text.js");
type Sync = typeof import("../src/sync.js");

let matching: Matching;
let sources: Sources;
let profile: Profile;
let net: Net;
let text: Text;
let sync: Sync;
const CACHE = ".cache-additions-test";

beforeAll(async () => {
  process.env.CONFIG_SECRET = "additions-test-secret-additions-test-1";
  process.env.CACHE_DIR = CACHE;
  [matching, sources, profile, net, text, sync] = await Promise.all([
    import("../src/matching.js"),
    import("../src/sources.js"),
    import("../src/profile.js"),
    import("../src/net.js"),
    import("../src/text.js"),
    import("../src/sync.js")
  ]);
});

afterAll(async () => {
  vi.unstubAllGlobals();
  await rm(path.join(process.cwd(), CACHE), { recursive: true, force: true });
});

const request: StremioSubtitleRequest = { type: "series", id: "tt0000003:1:13", imdbId: "tt0000003", season: 1, episode: 13 };
const sub = (p: Partial<SubSourceSubtitle>): SubSourceSubtitle => ({ subtitleId: 0, movieId: 0, language: "arabic", releaseInfo: [], files: 1, downloads: 0, rating: null, episodeTrusted: true, ...p });

describe("release match with the playing file", () => {
  it("finds the group in anime and scene names", () => {
    expect(matching.releaseGroup("[SubsPlease] Show - 13 (1080p) [A1B2C3D4].mkv")).toBe("subsplease");
    expect(matching.releaseGroup("Show.S01E13.1080p.CR.WEB-DL.AAC2.0.H.264-TEAM.mkv")).toBe("team");
    expect(matching.releaseGroup("Show.S01E13.1080p.WEB-DL")).toBeUndefined();
    expect(matching.releaseGroup("Show S01E13")).toBeUndefined();
  });

  it("scores group, service and source", () => {
    const file = "Show.S01E13.1080p.CR.WEB-DL.AAC2.0.H.264-TEAM.mkv";
    expect(matching.releaseMatch(sub({ releaseInfo: ["Show.S01E13.1080p.CR.WEB-DL.AAC2.0.H.264-TEAM"] }), file)).toBe(6);
    expect(matching.releaseMatch(sub({ releaseInfo: ["Show.S01E13.1080p.NF.WEB-DL-GROUP"] }), file)).toBe(0); // other service -1, same source +1
    expect(matching.releaseMatch(sub({ releaseInfo: ["Show 13 BluRay"] }), file)).toBe(-1);
    expect(matching.releaseMatch(sub({ releaseInfo: ["anything"] }), undefined)).toBe(0);
    // SubsPlease rips Crunchyroll; underscores separate words too.
    expect(matching.releaseMatch(sub({ releaseInfo: ["Show_13_[CR]"] }), "[SubsPlease] Show - 13 (1080p).mkv")).toBe(2);
  });

  it("ranks the matching release first within the same quality", () => {
    const playing = { ...request, filename: "Show.S01E13.1080p.CR.WEB-DL-TEAM.mkv" };
    const ranked = matching.filterAndRankDubtitles(
      [
        sub({ ref: "a", releaseInfo: ["Show 13 BluRay"], downloads: 900 }),
        sub({ ref: "b", releaseInfo: ["Show.S01E13.1080p.CR.WEB-DL-TEAM"], downloads: 1 })
      ],
      playing,
      { requireDub: false }
    );
    expect(ranked.map((s) => s.ref)).toEqual(["b", "a"]);
  });
});

describe("the film's cut", () => {
  const film = { type: "movie", id: "tt0000801", imdbId: "tt0000801" } as const;

  it("is read from names, \"DC\" only among the tags after the year", () => {
    expect([...matching.editionsIn("Film.2005.Directors.Cut.1080p.BluRay.x264-TEAM")]).toEqual(["directors-cut"]);
    expect([...matching.editionsIn("Film (2005) Director's Cut 720p")]).toEqual(["directors-cut"]);
    expect([...matching.editionsIn("Film.2005.DC.1080p.BluRay")]).toEqual(["directors-cut"]);
    expect([...matching.editionsIn("DC.Film.2005.1080p.WEB-DL")]).toEqual([]);
    expect([...matching.editionsIn("Film 2005 Extended Edition 2160p")]).toEqual(["extended"]);
    expect([...matching.editionsIn("Film.2005.Theatrical.Cut.720p")]).toEqual(["theatrical"]);
    expect([...matching.editionsIn("Film.2005.Road.Show.1080p")]).toEqual(["roadshow"]);
    expect([...matching.editionsIn("Film.2005.1080p.WEB-DL")]).toEqual([]);
  });

  it("puts a subtitle for the file's cut first, and one for another cut after those that name none, within the same quality", () => {
    const subtitles = [
      sub({ ref: "theatrical", releaseInfo: ["Film.2005.Theatrical.1080p.BluRay"], downloads: 900 }),
      sub({ ref: "none", releaseInfo: ["Film.2005.1080p.BluRay"], downloads: 500 }),
      sub({ ref: "extended", releaseInfo: ["Film.2005.Extended.1080p.BluRay"], downloads: 1 })
    ];
    const extended = matching.filterAndRankDubtitles(subtitles, { ...film, filename: "Film.2005.Extended.Cut.1080p.BluRay.x264-TEAM.mkv" }, { requireDub: false });
    expect(extended.map((s) => s.ref)).toEqual(["extended", "none", "theatrical"]);
    // A file that names no cut ranks as before (by downloads here).
    const plain = matching.filterAndRankDubtitles(subtitles, { ...film, filename: "Film.2005.1080p.BluRay.x264-TEAM.mkv" }, { requireDub: false });
    expect(plain.map((s) => s.ref)).toEqual(["theatrical", "none", "extended"]);
  });

  it("never puts a cut above a better translation or a hash match", () => {
    const file = "Film.2005.Extended.Cut.1080p.BluRay.x264-TEAM.mkv";
    const ranked = matching.filterAndRankDubtitles(
      [
        sub({ ref: "same-cut", releaseInfo: ["Film.2005.Extended.1080p.BluRay"] }),
        sub({ ref: "hash", releaseInfo: ["Film.2005.Theatrical.1080p"], hashMatch: true })
      ],
      { ...film, filename: file },
      { requireDub: false }
    );
    expect(ranked.map((s) => s.ref)).toEqual(["hash", "same-cut"]);
  });
});

describe("UTF-16 subtitles", () => {
  const srt = "1\r\n00:00:01,000 --> 00:00:02,000\r\nمرحبا\r\n";
  it("reads UTF-16 with and without a byte order mark", () => {
    const le = Buffer.from(srt, "utf16le");
    expect(text.decodeSubtitle(Buffer.concat([Buffer.from([0xff, 0xfe]), le]), "ara")).toBe(srt);
    expect(text.decodeSubtitle(le, "ara")).toBe(srt);
    const be = Buffer.from(le).swap16();
    expect(text.decodeSubtitle(Buffer.concat([Buffer.from([0xfe, 0xff]), be]), "ara")).toBe(srt);
    expect(text.utf16ToUtf8(le).toString("utf8")).toBe(srt);
  });
  it("leaves UTF-8 and legacy code pages alone", () => {
    const utf8 = Buffer.from(srt, "utf8");
    expect(text.utf16ToUtf8(utf8)).toBe(utf8);
    expect(text.decodeSubtitle(Buffer.from([0xe3, 0xd1, 0xcd, 0xc8, 0xc7]), "ara")).toBe("مرحبا");
  });
});

describe("public https only for added addons", () => {
  it("refuses private, local and Docker addresses", () => {
    expect(net.publicHttpsUrl("https://opensubtitles.strem.io/manifest.json")).toBeDefined();
    for (const bad of ["http://example.com/x", "https://localhost/x", "https://127.0.0.1/x", "https://10.0.0.5/x", "https://192.168.1.2/x", "https://172.20.0.3/x", "https://[::1]/x", "https://aiostreams:3000/x", "https://user:pw@example.com/x", "nonsense"]) {
      expect(net.publicHttpsUrl(bad), bad).toBeUndefined();
    }
  });
});

describe("added Stremio subtitle addons", () => {
  it("maps their language codes", () => {
    expect(sources.addonLanguage("ara")).toBe("arabic");
    expect(sources.addonLanguage("eng")).toBe("english");
    expect(sources.addonLanguage("ar")).toBe("arabic");
    expect(sources.addonLanguage("pt-br")).toBe("portuguese (br)");
    expect(sources.addonLanguage("zzz")).toBeUndefined();
  });

  it("maps the codes for a language the table keeps by region or script: Portuguese, Chinese, Filipino", () => {
    for (const code of ["pt", "por", "POR"]) expect(sources.addonLanguage(code)).toBe("portuguese");
    for (const code of ["pob", "pb", "pt_BR"]) expect(sources.addonLanguage(code)).toBe("portuguese (br)");
    for (const code of ["zh", "chi", "zho", "chs", "zh-Hans"]) expect(sources.addonLanguage(code)).toBe("chinese (simplified)");
    for (const code of ["cht", "zht", "zh-Hant", "zh-HK", "zh-tw"]) expect(sources.addonLanguage(code)).toBe("chinese (traditional)");
    expect(sources.addonLanguage("zhe")).toBe("chinese bilingual");
    expect(sources.addonLanguage("fil")).toBe("tagalog");
    // Codes the table already holds read as before.
    expect(sources.addonLanguage("ea")).toBe("spanish (la)");
    expect(sources.addonLanguage("spa")).toBe("spanish");
  });

  it("asks like a player, keeps wanted languages, and never keeps a URL in the clear", async () => {
    const secretLink = "https://subs.example.com/file/arabic.srt?key=addon-secret-key";
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ subtitles: [
      { id: 1, url: secretLink, lang: "ara", label: "Show 13 [CR]" },
      { id: 2, url: "https://subs.example.com/file/fr.srt", lang: "fre" },
      { id: 3, url: "http://10.0.0.1/evil.srt", lang: "ara" }
    ] }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    const addon = { name: "Test Subs", url: "https://addon.example.com/conf-with-key/manifest.json" };
    const found = await sources.addonSubtitles(addon, { ...request, filename: "Show - 13.mkv", videoHash: "0123456789abcdef" }, ["arabic"]);
    const asked = String((fetchMock.mock.calls[0] as unknown[])[0]);
    expect(asked).toBe("https://addon.example.com/conf-with-key/subtitles/series/tt0000003%3A1%3A13/filename=Show+-+13.mkv&videoHash=0123456789abcdef.json");
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ language: "arabic", source: "addon", releaseInfo: ["Show 13 [CR]"] });
    expect(JSON.stringify(found)).not.toContain("addon-secret-key");
    expect(profile.openUrl(found[0].sealedUrl as string)).toBe(secretLink);
    expect(found[0].ref).toMatch(/^cx[0-9a-f]{20}$/);
  });

  it("reads the release names an addon gives in place of a label, so its rows rank by their fit", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ subtitles: [
      { id: 11, url: "https://subs.example.com/file/11", lang: "fre", label: "Show.S01E13.French.DVDRip-OTHER" },
      { id: 12, url: "https://subs.example.com/file/12", lang: "fre", movieReleaseName: "Show.S01E13.1080p.AMZN.WEB-DL-TEAM", subtitleFileName: "Show.S01E13.1080p.AMZN.WEB-DL-TEAM.fr.srt" },
      { id: 13, url: "https://subs.example.com/file/13", lang: "fre", movieReleaseName: "Show.S01E13.WEB", subtitleFileName: "Show.S01E13.WEB.SDH.fr.srt" }
    ] }), { status: 200, headers: { "content-type": "application/json" } })));
    const addon = { name: "Release Subs", url: "https://names.example.com/manifest.json" };
    const playing = { ...request, filename: "Show.S01E13.1080p.AMZN.WEB-DL.DDP5.1.H.264-TEAM.mkv" };
    const found = await sources.addonSubtitles(addon, playing, ["french"]);
    expect(found.map((s) => s.releaseInfo)).toEqual([
      ["Show.S01E13.French.DVDRip-OTHER"],
      ["Show.S01E13.1080p.AMZN.WEB-DL-TEAM", "Show.S01E13.1080p.AMZN.WEB-DL-TEAM.fr.srt"],
      ["Show.S01E13.WEB", "Show.S01E13.WEB.SDH.fr.srt"]
    ]);
    expect(found.map((s) => s.hearingImpaired)).toEqual([false, false, true]);
    const ranked = matching.filterAndRankDubtitles(found, playing, { requireDub: false });
    expect(ranked.map((s) => s.releaseInfo?.[0])).toEqual(["Show.S01E13.1080p.AMZN.WEB-DL-TEAM", "Show.S01E13.WEB", "Show.S01E13.French.DVDRip-OTHER"]);
  });

  it("goes in the link, and counts as a source by itself", () => {
    const settings = { addons: [{ name: "Test Subs", url: "https://addon.example.com/k/manifest.json" }], languages: ["Arabic"], allowMachine: false, hearingImpaired: "include" as const };
    expect(profile.settingsProblem(settings)).toBeUndefined();
    expect(profile.openSettings(profile.sealSettings(settings))).toEqual(settings);
    expect(profile.settingsProblem({ ...settings, addons: [{ name: "x", url: "http://addon.example.com/manifest.json" }] })).toMatch(/https/);
  });
});

describe("subtitles matched to the playing file's hash", () => {
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  const hashed: StremioSubtitleRequest = { type: "series", id: "tt0000004:1:2", imdbId: "tt0000004", season: 1, episode: 2, filename: "Show.S01E02.1080p.AMZN.WEB-DL-TEAM.mkv", videoHash: "abcdef0123456789", videoSize: "1000" };

  it("asks OpenSubtitles V3+ without the hash, which it doesn't match by", async () => {
    const fetchMock = vi.fn(async () => json({ subtitles: [{ sub_id: 1, lang_code: "ar", title: "Show.S01E02.HDTV-OTHER", moviehash: "abcdef0123456789" }] }));
    vi.stubGlobal("fetch", fetchMock);
    const found = await sources.openSubtitles(hashed, ["arabic"], false);
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toMatch(/\/subtitles\/series\/tt0000004:1:2\.json$/);
    expect(found[0].hashMatch).toBeUndefined();
  });

  it("folds hash matches into V3+'s rows by OpenSubtitles id, keeping V3+'s flags, and keeps the rest", () => {
    const v3 = (id: number, extra: Partial<SubSourceSubtitle> = {}) => sub({ ref: `osar-${id}`, source: "opensubtitles", releaseInfo: [`Show.S01E02.${id}`], ...extra });
    const official = (id: number) => sub({ ref: `cx${id}`, source: "addon", addonId: String(id), hashMatch: true, releaseInfo: [`Show.S01E02.${id}`] });
    const folded = sources.withHashMatches([v3(1, { productionType: "translated" }), v3(2), v3(3, { productionType: "machine translated" })], [official(1), official(3), official(9)]);
    expect(folded.map((s) => [s.ref, Boolean(s.hashMatch), s.productionType ?? null])).toEqual([
      ["osar-1", true, "translated"],
      ["osar-2", false, null],
      ["osar-3", true, "machine translated"],
      ["cx9", true, null]
    ]);
    // A machine translation stays out, hash match or not, unless the link allows them.
    expect(matching.filterAndRankDubtitles(folded, hashed, { requireDub: false }).map((s) => s.ref)).not.toContain("osar-3");
  });

  it("leaves out a TheSubtitleDB row that is an OpenSubtitles row's upload: the same id in the same language", () => {
    const os = (code: string, id: number, language: string) => sub({ ref: `os${code}-${id}`, source: "opensubtitles", language, hearingImpaired: true });
    const tb = (id: number, language: string) => sub({ ref: `tb${id}`, source: "thesubtitledb", language });
    const other = sub({ ref: "sd7-7", source: "subdl", language: "english" });
    const list = [tb(7, "english"), os("en", 7, "english"), tb(8, "english"), other, os("ar", 9, "arabic"), tb(9, "english"), tb(9, "Arabic")];
    // The OpenSubtitles row stays where it ranks, with its own flags; the copy goes wherever it stands.
    expect(sources.withoutCopies(list).map((s) => s.ref)).toEqual(["osen-7", "tb8", "sd7-7", "osar-9", "tb9"]);
    expect(sources.withoutCopies(list).find((s) => s.ref === "tb9")?.language).toBe("english");
    // Nothing of OpenSubtitles' in the list: every row stays, as the same list.
    const alone = [tb(7, "english"), other];
    expect(sources.withoutCopies(alone)).toBe(alone);
    // Another source's row with a ref shaped like either is no copy.
    expect(sources.withoutCopies([os("en", 7, "english"), sub({ ref: "tb7", source: "addon", language: "english" })]).map((s) => s.ref)).toEqual(["osen-7", "tb7"]);
  });

  it("ranks a hash match above a release-name match", () => {
    const named = { subtitleId: 0, movieId: 0, language: "arabic", files: 1, downloads: 0, rating: null, episodeTrusted: true } as const;
    const ranked = matching.filterAndRankDubtitles([
      { ...named, ref: "cxname", releaseInfo: ["Show.S01E02.1080p.AMZN.WEB-DL-TEAM"] },
      { ...named, ref: "cxhash", releaseInfo: ["Show.S01E02.HDTV-OTHER"], hashMatch: true }
    ], hashed, { requireDub: false });
    expect(ranked.map((s) => s.ref)).toEqual(["cxhash", "cxname"]);
    expect(ranked[1].releaseMatch).toBeGreaterThan(ranked[0].releaseMatch ?? 0);
  });

  it("asks without a hash as before, and then nothing is a hash match", async () => {
    const fetchMock = vi.fn(async () => json({ subtitles: [{ sub_id: 7, lang_code: "ar", title: "Show.S01E02.WEB", moviehash: "abcdef0123456789" }] }));
    vi.stubGlobal("fetch", fetchMock);
    const plain = { ...hashed, id: "tt0000005:1:2", imdbId: "tt0000005", videoHash: undefined, videoSize: undefined };
    const found = await sources.openSubtitles(plain, ["arabic"], false);
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toMatch(/\/subtitles\/series\/tt0000005:1:2\.json$/);
    expect(found[0].hashMatch).toBeUndefined();
  });

  it("keeps only what Stremio's own OpenSubtitles addon matched by the hash, and asks it only with one", async () => {
    const fetchMock = vi.fn(async () => json({ subtitles: [
      { id: 5, url: "https://subs.example.com/file/5", lang: "ara", m: "h", movieReleaseName: "Show.S01E02.1080p.AMZN.WEB-DL-TEAM" },
      { id: 6, url: "https://subs.example.com/file/6", lang: "ara", m: "i", movieReleaseName: "Show.S01E02.HDTV-OTHER" }
    ] }));
    vi.stubGlobal("fetch", fetchMock);
    const found = await sources.openSubtitlesByHash(hashed, ["arabic"]);
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toContain("https://opensubtitles-v3.strem.io/subtitles/series/tt0000004%3A1%3A2/");
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ hashMatch: true, releaseInfo: ["Show.S01E02.1080p.AMZN.WEB-DL-TEAM"] });
    fetchMock.mockClear();
    expect(await sources.openSubtitlesByHash({ ...hashed, videoHash: undefined }, ["arabic"])).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("doesn't take an addon's hash mark when the request carried no hash", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ subtitles: [{ id: 8, url: "https://subs.example.com/file/8", lang: "ara", m: "h", label: "Show.S01E02.WEB" }] })));
    const found = await sources.addonSubtitles({ name: "Hash Subs", url: "https://hash.example.com/manifest.json" }, { ...hashed, videoHash: undefined }, ["arabic"]);
    expect(found).toHaveLength(1);
    expect(found[0].hashMatch).toBeUndefined();
  });
});

describe("what's known about a sync", () => {
  it("says unsynced for a file without embedded subtitles, unknown before a play", async () => {
    const { cachePath } = await import("../src/cache.js");
    const { mkdir, writeFile } = await import("node:fs/promises");
    const key = sync.syncKey("ss1", 1, 13, "no-subs.mkv");
    expect(await sync.knownSync(key, "no-subs.mkv")).toBe("unknown");
    const { cacheKey } = await import("../src/cache.js");
    await mkdir(cachePath("anchors"), { recursive: true });
    const record = path.join(cachePath("anchors"), `${cacheKey({ kind: "file-anchors", filename: "no-subs.mkv" })}.json`);
    // Written before speech sync: the file may have audio to time by, so it isn't settled yet.
    await writeFile(record, JSON.stringify({ duration: 1, windows: [] }));
    expect(await sync.knownSync(key, "no-subs.mkv")).toBe("unknown");
    await writeFile(record, JSON.stringify({ duration: 1, windows: [], speechChecked: true }));
    expect(await sync.knownSync(key, "no-subs.mkv")).toBe("unsynced");
    await mkdir(cachePath("synced"), { recursive: true });
    const other = sync.syncKey("ss2", 1, 13, "with-subs.mkv");
    await writeFile(path.join(cachePath("synced"), `${other}.json`), JSON.stringify({ file: "x", anchors: [{ from: 0, offset: 100 }] }));
    expect(await sync.knownSync(other, "with-subs.mkv")).toBe("synced");
    // Captions shown not to belong to the file (another episode's) are "wrong", and lists leave them out.
    const stray = sync.syncKey("sd1-2", 1, 13, "with-subs.mkv");
    await writeFile(path.join(cachePath("synced"), `${stray}.json`), JSON.stringify({ file: "x", anchors: [], noFit: true }));
    expect(await sync.knownSync(stray, "with-subs.mkv")).toBe("wrong");
  });
});

describe("season packs that hold another episode", () => {
  it("won't pass a pack's only file off as a different episode", async () => {
    const { namesAnotherEpisode } = await import("../src/downloads.js");
    expect(namesAnotherEpisode("Show - S01E01 (001).English[SDH].srt", 13)).toBe(true);
    expect(namesAnotherEpisode("Show - S01E001.English[SDH].ass", 13)).toBe(true);
    expect(namesAnotherEpisode("Show - S01E13.English[SDH].srt", 13)).toBe(false);
    expect(namesAnotherEpisode("[SubsPlease] Show - 13 (1080p).ass", 13)).toBe(false);
    expect(namesAnotherEpisode("Show English.srt", 13)).toBe(false);
  });

  it("doesn't count a sync built mostly from second-best fits", async () => {
    const { landsOnTiming } = await import("../src/sync.js");
    const win = (from: number, offset: number) => ({ from, measured: { offset, score: 0.9, alternatives: [] } });
    const anchor = (from: number, offset: number) => ({ from, to: from + 40000, offset, score: 0.9 });
    // A misfiled Arabic: 1 of 8 windows' own best fit on the final timing.
    expect(landsOnTiming([win(216e3, -19760), win(401e3, -10280), win(461e3, 16720), win(501e3, -9280), win(661e3, 1680), win(721e3, -6800), win(980e3, -19730), win(1265e3, 2320)],
      [anchor(401e3, -9520), anchor(501e3, -9280), anchor(661e3, -7800), anchor(721e3, -9400)])).toBe(false);
    // Show E13: 6 of 7 land on it.
    expect(landsOnTiming([win(215e3, -945), win(398e3, -1065), win(458e3, -900), win(498e3, -880), win(716e3, -1000), win(974e3, -840), win(1217e3, 14615)],
      [anchor(215e3, -945), anchor(716e3, -1000), anchor(1217e3, -980)])).toBe(true);
    // An English subtitle: two false readings early, then timing drifting from -0.1 to 1 s.
    expect(landsOnTiming([win(379e3, 11055), win(809e3, -4130), win(1264e3, -100), win(1719e3, 200), win(2148e3, 980)],
      [anchor(379e3, 40), anchor(809e3, -25), anchor(1264e3, -100), anchor(1719e3, 200), anchor(2148e3, 320)])).toBe(true);
    // The same timing held to the fits that tie with a window's first one: it stands where those fits score as
    // high, without the window whose fit on it scores less and without one that agrees with no other.
    const { tiedTiming } = await import("../src/sync.js");
    const tied = (from: number, first: number, other: number, score: number) => ({ from, measured: { offset: first, score: 1, alternatives: [{ offset: other, score }] } });
    const level = [anchor(120e3, 10800), anchor(180e3, 10800), anchor(240e3, 10800), anchor(300e3, 10800)];
    const windows = [tied(120e3, -16200, 10800, 1), tied(180e3, 7100, 10900, 1), tied(240e3, -18100, 11000, 1), tied(300e3, 7600, 10700, 1)];
    expect(landsOnTiming(windows, level)).toBe(false);
    expect(tiedTiming(windows, level)?.map((a) => a.from)).toEqual([120e3, 180e3, 240e3, 300e3]);
    expect(tiedTiming(windows.map((w) => ({ ...w, measured: { ...w.measured, alternatives: [{ ...w.measured.alternatives[0], score: 0.95 }] } })), level)).toBeUndefined();
    // A start at a level of its own: its one window that ties agrees with no other, and the one beside it fits less well.
    const start = [tied(0, -19900, -20300, 1), tied(60e3, -16200, -20300, 0.93), ...windows];
    expect(tiedTiming(start, [anchor(0, -20300), anchor(60e3, -20300), ...level])?.map((a) => a.from)).toEqual([120e3, 180e3, 240e3, 300e3]);
  });

  it("tells captions for this file from another episode's", async () => {
    const { fitsFile } = await import("../src/sync.js");
    const at = (...ms: number[]) => ms.map((offset) => ({ measured: { offset, score: 0.9, alternatives: [] } }));
    // Real E13 and E14 dub captions: every window agrees.
    expect(fitsFile(at(-960, -1080, -880, -880, -1000, -840, 14600))).toBe(true);
    expect(fitsFile(at(-1160, -1150, -960, -1320, -880, -1160))).toBe(true);
    // A timing step mid-episode: windows agree on each side of it.
    expect(fitsFile(at(500, 520, 1200, 2900, 2880))).toBe(true);
    // Episode 1's captions measured against episode 13: best fits all over the place.
    expect(fitsFile(at(6560, -11760, -15880, 2120, 14800, 6760, 3400))).toBe(false);
    expect(fitsFile(at(-3440, -15360, 15280, -7880, 4760, -3240, -6600))).toBe(false);
    // Timing that drifts a little: three windows within 1.5 s fit.
    expect(fitsFile(at(11100, -4100, -100, 200, 1000))).toBe(true);
    // The misfiled Show Arabic (another season) still doesn't.
    expect(fitsFile(at(14600, -17600, 20900, -13500, 4200, 1600, 18300, 13200, -10500, 800))).toBe(false);
  });
});

describe("cache clean-up", () => {
  it("removes files unused for 14 days, a playing file's readings for 60, and keeps the rest and the usage counts", async () => {
    const { cachePath } = await import("../src/cache.js");
    const { mkdir, writeFile, utimes, access } = await import("node:fs/promises");
    const { pruneCache } = await import("../src/cleanup.js");
    const old = new Date(Date.now() - 20 * 86400_000);
    const files = {
      stale: path.join(cachePath("downloads"), "old.bin"),
      fresh: path.join(cachePath("subtitles"), "new.srt"),
      stats: path.join(cachePath("stats"), "2026-01-01.json"),
      // What was read from a file, unused for 20 days and for 70.
      reading: path.join(cachePath("anchors"), "kept-reading.json"),
      oldReading: path.join(cachePath("anchors"), "old-reading.json"),
      sameFile: path.join(cachePath("aliases"), "kept-tie.json")
    };
    const older = new Date(Date.now() - 70 * 86400_000);
    for (const file of Object.values(files)) {
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, "x".repeat(100));
    }
    await utimes(files.stale, old, old);
    await utimes(files.stats, old, old);
    await utimes(files.reading, old, old);
    await utimes(files.sameFile, old, old);
    await utimes(files.oldReading, older, older);
    const pruned = await pruneCache();
    expect(pruned.files).toBeGreaterThanOrEqual(1);
    const there = (f: string) => access(f).then(() => true, () => false);
    expect(await there(files.stale)).toBe(false);
    expect(await there(files.fresh)).toBe(true);
    expect(await there(files.stats)).toBe(true);
    expect(await there(files.reading)).toBe(true);
    expect(await there(files.sameFile)).toBe(true);
    expect(await there(files.oldReading)).toBe(false);
  });
});

describe("every subtitle goes out as SRT", () => {
  it("turns ASS into SRT, dropping styling and drawings", async () => {
    const { toSrt } = await import("../src/srt.js");
    const ass = [
      "[Script Info]", "Title: x", "", "[Events]",
      "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
      String.raw`Dialogue: 0,0:00:04.01,0:00:06.27,Main,Ann,0000,0000,0000,,{\i1}مرحبا، كيف حالك؟{\i0}`,
      String.raw`Dialogue: 0,0:00:09.44,0:00:15.41,Main,Ben,0000,0000,0000,,First line\NSecond, with a comma`,
      String.raw`Dialogue: 0,0:00:10.00,0:00:12.00,Sign,,0,0,0,,{\p1}m 0 0 l 100 0 100 100{\p0}`
    ].join("\r\n");
    expect(toSrt(ass, ".ass")).toBe("1\n00:00:04,010 --> 00:00:06,270\nمرحبا، كيف حالك؟\n\n2\n00:00:09,440 --> 00:00:15,410\nFirst line\nSecond, with a comma\n");
  });
  it("turns VTT into SRT and leaves SRT alone", async () => {
    const { toSrt } = await import("../src/srt.js");
    expect(toSrt("WEBVTT\n\n00:01.000 --> 00:02.500 align:start\n<v Ann>Hello there</v>\n", ".vtt")).toBe("1\n00:00:01,000 --> 00:00:02,500\nHello there\n");
    expect(toSrt("1\n00:00:01,000 --> 00:00:02,000\nhi\n", ".srt")).toBe("1\n00:00:01,000 --> 00:00:02,000\nhi\n");
  });
});

describe("a link that keeps ASS styling", () => {
  it("sends an ASS script as it is, styles and margins kept", async () => {
    const { toAss } = await import("../src/srt.js");
    const ass = ["[Script Info]", "ScriptType: v4.00+", "", "[V4+ Styles]", "Style: Raised,Arial,60,&H00FFFFFF,0,0,2,10,10,145", "", "[Events]", String.raw`Dialogue: 0,0:00:04.01,0:00:06.27,Raised,,0,0,0,,{\an8}On top`].join("\n");
    expect(toAss(ass, ".ass")).toBe(ass);
    expect(toAss(ass, ".ssa")).toBe(ass);
  });

  it("turns an SRT served in its place into a plain ASS script, italics and line breaks kept", async () => {
    const { toAss } = await import("../src/srt.js");
    const out = toAss("1\n00:00:01,000 --> 00:00:02,500\n<i>Hello</i> there\nsecond line\n\n2\n01:02:03,456 --> 01:02:04,000\n{\\an8}Top\n", ".srt");
    expect(out.startsWith("[Script Info]\nScriptType: v4.00+")).toBe(true);
    expect(out).toContain("[V4+ Styles]\nFormat: Name,");
    expect(out.split("\n").filter((l) => l.startsWith("Dialogue:"))).toEqual([
      String.raw`Dialogue: 0,0:00:01.00,0:00:02.50,Default,,0,0,0,,{\i1}Hello{\i0} there\Nsecond line`,
      String.raw`Dialogue: 0,1:02:03.46,1:02:04.00,Default,,0,0,0,,{\an8}Top`
    ]);
  });

  it("is off unless a link turns it on, and goes in the link", () => {
    const base = { opensubtitles: true, languages: ["Arabic"], allowMachine: false, hearingImpaired: "include" as const };
    expect(profile.openSettings(profile.sealSettings(base))?.keepAss).toBeUndefined();
    expect(profile.openSettings(profile.sealSettings({ ...base, keepAss: true }))?.keepAss).toBe(true);
  });

  it("takes sound descriptions out only when a link turns it on", () => {
    const base = { opensubtitles: true, languages: ["Arabic"], allowMachine: false, hearingImpaired: "include" as const };
    expect(profile.profileFromSettings(base, "t").dropSounds).toBe(false);
    expect(profile.openSettings(profile.sealSettings({ ...base, dropSounds: true }))?.dropSounds).toBe(true);
    expect(profile.profileFromSettings({ ...base, dropSounds: true }, "t").dropSounds).toBe(true);
  });

  it("takes ads and credits out unless a link keeps them", () => {
    const base = { opensubtitles: true, languages: ["Arabic"], allowMachine: false, hearingImpaired: "include" as const };
    expect(profile.profileFromSettings(base, "t").dropAds).toBe(true);
    expect(profile.openSettings(profile.sealSettings({ ...base, keepAds: true }))?.keepAds).toBe(true);
    expect(profile.profileFromSettings({ ...base, keepAds: true }, "t").dropAds).toBe(false);
  });
});

describe("a raised show's subtitles", () => {
  const script = (styles: string[], events: string[], head = ["PlayResY: 1080"]) =>
    ["[Script Info]", "ScriptType: v4.00+", ...head, "", "[V4+ Styles]", "Format: Name, Fontname, Fontsize, Alignment, MarginL, MarginR, MarginV", ...styles, "", "[Events]", "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text", ...events].join("\n");

  it("places an SRT's lines that share of the picture's height up, and keeps a line tagged for the top at the top", async () => {
    const { toAss } = await import("../src/srt.js");
    const out = toAss("1\n00:00:01,000 --> 00:00:02,000\nLow, line\n\n2\n00:00:03,000 --> 00:00:04,000\n{\\an8}High\n", ".srt", 15);
    expect(out).toMatch(/^Style: Default,.*,2,10,10,43,1$/m);
    expect(out.split("\n").filter((l) => l.startsWith("Dialogue:"))).toEqual([
      "Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,Low, line",
      String.raw`Dialogue: 0,0:00:03.00,0:00:04.00,Default,,0,0,12,,{\an8}High`
    ]);
    // Not raised: the default margin, as before.
    expect(toAss("1\n00:00:01,000 --> 00:00:02,000\nLow\n", ".srt")).toMatch(/^Style: Default,.*,2,10,10,12,1$/m);
  });

  it("raises an ASS script's bottom styles and lines that set their own margin, and leaves the rest where they are", async () => {
    const { toAss } = await import("../src/srt.js");
    const ass = script(
      ["Style: Main,Arial,60,2,10,10,40", "Style: High,Arial,60,2,10,10,300", "Style: Sign,Arial,40,8,10,10,30", "Style: Side,Arial,40,4,10,10,0"],
      [
        "Dialogue: 0,0:00:01.00,0:00:02.00,Main,,0,0,0,,Plain, with a comma",
        "Dialogue: 0,0:00:03.00,0:00:04.00,Main,,0,0,60,,Own margin",
        String.raw`Dialogue: 0,0:00:05.00,0:00:06.00,Main,,0,0,0,,{\an8}Top inline`,
        String.raw`Dialogue: 0,0:00:07.00,0:00:08.00,Main,,0,0,0,,{\pos(960,500)}Placed`,
        "Dialogue: 0,0:00:09.00,0:00:10.00,Sign,,0,0,0,,Top style"
      ]
    );
    const out = toAss(ass, ".ass", 15).split("\n");
    // 15% of 1080: 162. A margin already higher stays; top and middle styles keep theirs.
    expect(out).toContain("Style: Main,Arial,60,2,10,10,162");
    expect(out).toContain("Style: High,Arial,60,2,10,10,300");
    expect(out).toContain("Style: Sign,Arial,40,8,10,10,30");
    expect(out).toContain("Style: Side,Arial,40,4,10,10,0");
    expect(out).toContain("Dialogue: 0,0:00:01.00,0:00:02.00,Main,,0,0,0,,Plain, with a comma");
    expect(out).toContain("Dialogue: 0,0:00:03.00,0:00:04.00,Main,,0,0,162,,Own margin");
    expect(out).toContain(String.raw`Dialogue: 0,0:00:05.00,0:00:06.00,Main,,0,0,40,,{\an8}Top inline`);
    expect(out).toContain(String.raw`Dialogue: 0,0:00:07.00,0:00:08.00,Main,,0,0,0,,{\pos(960,500)}Placed`);
    expect(out).toContain("Dialogue: 0,0:00:09.00,0:00:10.00,Sign,,0,0,0,,Top style");
    // Not raised: as it came.
    expect(toAss(ass, ".ass")).toBe(ass);
  });

  it("takes the script's default height when it gives none, and keeps its line endings", async () => {
    const { toAss } = await import("../src/srt.js");
    const ass = script(["Style: Main,Arial,20,2,10,10,10"], ["Dialogue: 0,0:00:01.00,0:00:02.00,Main,,0,0,0,,Hi"], []).replace(/\n/g, "\r\n");
    const out = toAss(ass, ".ass", 20);
    // 20% of 288: 58.
    expect(out).toContain("Style: Main,Arial,20,2,10,10,58\r\n");
    expect(out.split("\r\n").length).toBe(ass.split("\r\n").length);
  });

  it("goes in the link, each show once, with an IMDb id and a height from 1 to 80%", () => {
    const base = { opensubtitles: true, languages: ["Arabic"], allowMachine: false, hearingImpaired: "include" as const };
    const raise = [{ id: "tt0000751", name: "Show (2022)", percent: 15 }];
    expect(profile.openSettings(profile.sealSettings({ ...base, raise }))?.raise).toEqual(raise);
    expect(profile.settingsProblem({ ...base, raise })).toBeUndefined();
    expect(profile.settingsProblem({ ...base, raise: [{ ...raise[0], percent: 0 }] })).toMatch(/^Move subtitles up:/);
    // A look with changes is kept as its link names it; one the server can't draw is refused.
    expect(profile.settingsProblem({ ...base, styles: [{ scope: "all", look: "yellow_o0000ff_w2.4" }] })).toBeUndefined();
    expect(profile.settingsProblem({ ...base, styles: [{ scope: "all", look: "yellow_o0000ff_w9" }] })).toBe("Styles: that look isn't one this server can draw");
    expect(profile.settingsProblem({ ...base, raise: [{ ...raise[0], percent: 81 }] })).toMatch(/^Move subtitles up:/);
    expect(profile.settingsProblem({ ...base, raise: [{ ...raise[0], percent: 12.5 }] })).toMatch(/^Move subtitles up:/);
    expect(profile.settingsProblem({ ...base, raise: [{ ...raise[0], id: "kitsu:1" }] })).toMatch(/^Move subtitles up:/);
    expect(profile.settingsProblem({ ...base, raise: [raise[0], raise[0]] })).toBe("Move subtitles up: each show once");
    expect(profile.settingsProblem({ ...base, raise: Array.from({ length: 21 }, (_, i) => ({ ...raise[0], id: `tt00007${String(i).padStart(2, "0")}` })) })).toBe("Move subtitles up: up to 20 shows");
  });
});

describe("the subtitle track to time against", () => {
  const sub = (index: number, language: string, codec = "subrip", title = "", forced = 0) => ({ index, codec_type: "subtitle", codec_name: codec, tags: { language, title }, disposition: { forced } });
  it("takes English full dialogue first", async () => {
    const { pickTrack } = await import("../src/sync.js");
    expect(pickTrack([sub(2, "spa"), sub(3, "eng", "ass", "Signs & Songs"), sub(4, "eng", "ass", "Full")])?.index).toBe(4);
  });
  it("takes a text track in any language over a picture one", async () => {
    const { pickTrack, rankTracks } = await import("../src/sync.js");
    expect(pickTrack([sub(2, "jpn"), sub(3, "eng", "hdmv_pgs_subtitle")])?.index).toBe(2);
    expect(pickTrack([sub(3, "eng", "hdmv_pgs_subtitle")])?.index).toBe(3);
    expect(rankTracks([sub(2, "jpn"), sub(3, "eng", "hdmv_pgs_subtitle"), sub(4, "eng"), sub(5, "spa")]).map((t) => t.index)).toEqual([4, 2, 5, 3]);
  });
  it("falls back to another language when there's no English, never to signs", async () => {
    const { pickTrack, rankTracks } = await import("../src/sync.js");
    const { forcedByLines } = await import("../src/mkv.js");
    expect(pickTrack([sub(2, "eng", "ass", "Signs"), sub(3, "spa")])?.index).toBe(3);
    expect(pickTrack([sub(2, "fre", "subrip", "", 1), sub(3, "por", "subrip")])?.index).toBe(3);
    expect(pickTrack([sub(2, "eng", "ass", "Songs")])).toBeUndefined();
    // Where each track's lines are known, the fuller of two ranked alike goes first, and a forced flag is held to the lines.
    expect(rankTracks([sub(3, "eng", "hdmv_pgs_subtitle"), sub(4, "eng", "hdmv_pgs_subtitle")], new Map([[3, 33], [4, 279]])).map((t) => t.index)).toEqual([4, 3]);
    expect(rankTracks([sub(3, "eng", "hdmv_pgs_subtitle"), sub(4, "eng", "hdmv_pgs_subtitle")]).map((t) => t.index)).toEqual([3, 4]);
    expect(forcedByLines(true, 279, 279)).toBe(false);
    expect(forcedByLines(true, 140, 279)).toBe(false);
    expect(forcedByLines(true, 33, 279)).toBe(true);
    expect(forcedByLines(false, 33, 279)).toBe(false);
    expect(pickTrack([{ index: 1, codec_type: "audio", codec_name: "aac" }])).toBeUndefined();
  });
});

describe("finding the playing file in AIOStreams", () => {
  it("names other versions of the same release alike (tried, then settled by the size their host serves)", async () => {
    const { releaseName } = await import("../src/sync.js");
    const played = "[Group] Show - 01 [BD 1080p FLAC] [1A2B3C4D].mkv";
    expect(releaseName("[Group] Show - 01v2 [BD 1080p FLAC] [58719017].mkv")).toBe(releaseName(played));
    expect(releaseName("[Group] Show - 02 [BD 1080p FLAC] [EF25BE70].mkv")).not.toBe(releaseName(played));
    expect(releaseName("[Other] Another Show - 01 (BD 1080p) [BA2F293F].mkv")).not.toBe(releaseName(played));
    expect(releaseName("Show.S01E01.1080p.WEB-DL.H.264-GRP")).toBe(releaseName("Show.S01E01.1080p.WEB-DL.H.264-GRP.mkv"));
  });
});

describe("speech in the audio", () => {
  /** 16 kHz mono 16-bit: quiet hiss, with loud bursts at the given [start, end] ms. */
  const audio = (ms: number, bursts: Array<[number, number]>) => {
    const samples = (ms * 16000) / 1000;
    const pcm = Buffer.alloc(samples * 2);
    let seed = 7;
    const noise = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648) * 2 - 1;
    for (let i = 0; i < samples; i++) {
      const t = (i * 1000) / 16000;
      const loud = bursts.some(([a, b]) => t >= a && t < b);
      pcm.writeInt16LE(Math.round(noise() * (loud ? 9000 : 60)), i * 2);
    }
    return pcm;
  };

  it("finds where people speak, offset by the window's start", async () => {
    const { speechCues } = await import("../src/sync.js");
    const cues = speechCues(audio(10000, [[1000, 2500], [4000, 4600], [7000, 9000]]), 300000);
    expect(cues).toHaveLength(3);
    expect(Math.abs(cues[0].start - 301000)).toBeLessThanOrEqual(40);
    expect(Math.abs(cues[2].end - 309000)).toBeLessThanOrEqual(40);
  });

  it("ignores blips and a stretch with no contrast", async () => {
    const { speechCues } = await import("../src/sync.js");
    expect(speechCues(audio(10000, [[1000, 1100]]), 0)).toHaveLength(0);
    expect(speechCues(audio(10000, []), 0)).toHaveLength(0);
  });

  it("hears the English track first, then the default one", async () => {
    const { pickAudio } = await import("../src/sync.js");
    const a = (index: number, language: string, isDefault = 0) => ({ index, codec_type: "audio", tags: { language }, disposition: { default: isDefault } });
    expect(pickAudio([a(1, "jpn", 1), a(2, "eng")])).toBe(2);
    expect(pickAudio([a(1, "jpn"), a(2, "spa", 1)])).toBe(2);
    expect(pickAudio([{ index: 0, codec_type: "video" }])).toBeUndefined();
  });
});

describe("speech in the audio as the last resort", () => {
  // Lines of uneven length and spacing, the way dialogue comes (deterministic, no randomness).
  const lines = (from: number, to: number, seed: number) => {
    const cues: Array<{ start: number; end: number }> = [];
    let at = from;
    let n = seed;
    while (at < to) {
      n = (n * 1103515245 + 12345) % 2147483648;
      const length = 900 + (n % 2600);
      const gap = 300 + ((n >> 8) % 2200);
      cues.push({ start: at, end: at + length });
      at += length + gap;
    }
    return cues;
  };
  const captions = lines(0, 1_500_000, 7);
  const shifted = (shift: number) => captions.map((c) => ({ start: c.start + shift, end: c.end + shift }));
  const windowAt = (from: number, speech: Array<{ start: number; end: number }>, seed: number) => ({
    from,
    to: from + 40000,
    // The subtitle track has another rhythm altogether (a translation timed to other audio).
    cues: lines(from, from + 40000, seed).filter((_, i) => i % 3 === 0),
    speech: speech.filter((c) => c.start >= from && c.end <= from + 40000)
  });

  it("times captions by speech when they fit the subtitle track nowhere", async () => {
    const { bySpeech, judge } = await import("../src/sync.js");
    const heard = shifted(1000);
    const found = { duration: 1_500_000, speechBy: "silero" as const, windows: [200_000, 450_000, 700_000, 950_000, 1_200_000].map((from, i) => windowAt(from, heard, 100 + i)) };
    const speech = bySpeech(found, captions);
    expect(speech?.anchors.length).toBeGreaterThanOrEqual(3);
    // Less the 200 ms a line usually shows ahead of the voice: here speech starts right on each line.
    for (const anchor of speech!.anchors) expect(Math.abs(anchor.offset - 800)).toBeLessThanOrEqual(80);
    const verdict = judge(found, captions);
    expect(verdict.verdict).toBe("synced");
    expect(verdict.bySpeech).toBe(true);
  });

  it("still times captions that put two sentences in one line", async () => {
    const { bySpeech } = await import("../src/sync.js");
    // Every other pair of lines shown as one (Show's SDH track does this), while the voice
    // still starts twice.
    const merged = captions.flatMap((c, i, all) => (i % 4 === 0 && all[i + 1] ? [{ start: c.start, end: all[i + 1].end }] : i % 4 === 1 ? [] : [c]));
    const found = { duration: 1_500_000, speechBy: "silero" as const, windows: [200_000, 450_000, 700_000, 950_000, 1_200_000].map((from, i) => windowAt(from, shifted(1000), 100 + i)) };
    const speech = bySpeech(found, merged);
    expect(speech?.anchors.length).toBeGreaterThanOrEqual(3);
    for (const anchor of speech!.anchors) expect(Math.abs(anchor.offset - 800)).toBeLessThanOrEqual(80);
  });

  it("times a file with no subtitle track by its speech alone", async () => {
    const { judge } = await import("../src/sync.js");
    const heard = shifted(-2500);
    const found = {
      duration: 1_500_000,
      speechOnly: true,
      speechBy: "silero" as const,
      windows: [200_000, 450_000, 700_000, 950_000, 1_200_000].map((from) => ({ from, to: from + 40000, cues: heard.filter((c) => c.start >= from && c.end <= from + 40000) }))
    };
    const verdict = judge(found, captions);
    expect(verdict.verdict).toBe("synced");
    expect(verdict.bySpeech).toBe(true);
    for (const anchor of verdict.anchors) expect(Math.abs(anchor.offset - -2700)).toBeLessThanOrEqual(80);
  });

  it("doesn't use speech heard by loudness alone (before Silero)", async () => {
    const { bySpeech } = await import("../src/sync.js");
    const found = { duration: 1_500_000, windows: [200_000, 450_000, 700_000, 950_000, 1_200_000].map((from, i) => windowAt(from, shifted(1000), 100 + i)) };
    expect(bySpeech(found, captions)).toBeUndefined();
  });

  it("leaves captions unsynced when speech doesn't fit them either", async () => {
    const { bySpeech } = await import("../src/sync.js");
    const found = { duration: 1_500_000, speechBy: "silero" as const, windows: [200_000, 450_000, 700_000, 950_000, 1_200_000].map((from, i) => windowAt(from, lines(0, 1_500_000, 900 + i), 100 + i)) };
    expect(bySpeech(found, captions)).toBeUndefined();
  });

  it("isn't used with fewer than three windows of speech", async () => {
    const { bySpeech } = await import("../src/sync.js");
    const found = { duration: 1_500_000, speechBy: "silero" as const, windows: [200_000, 450_000].map((from, i) => windowAt(from, shifted(1000), 100 + i)) };
    expect(bySpeech(found, captions)).toBeUndefined();
  });
});

describe("the voice detector", () => {
  it("hears no speech in a steady tone or in silence", async () => {
    const { heardSpeech } = await import("../src/vad.js");
    const pcm = Buffer.alloc(16000 * 4 * 2);
    for (let i = 16000; i < 32000; i++) pcm.writeInt16LE(Math.round(Math.sin(i / 7) * 3000), i * 2);
    expect(await heardSpeech(pcm, 0)).toEqual([]);
  });

  it("hears on its own thread what it would hear on this one, and leaves this thread free meanwhile", async () => {
    const { speechChances, chancesHere } = await import("../src/vad.js");
    const pcm = Buffer.alloc(16000 * 6 * 2);
    for (let i = 0; i < pcm.length / 2; i++) pcm.writeInt16LE(Math.round(Math.sin(i / 5) * 6000 * Math.sin(i / 9000)), i * 2);
    let ticks = 0;
    const tick = setInterval(() => ticks++, 1);
    const off = await speechChances(pcm);
    clearInterval(tick);
    expect(Array.from(off)).toEqual(Array.from(await chancesHere(pcm)));
    expect(ticks).toBeGreaterThan(0);
  });

  it("turns ONNX Runtime's telemetry off when the speech module loads", async () => {
    await import("../src/vad.js");
    expect(process.env.ORT_DISABLE_TELEMETRY).toBe("1");
  });

  it("hears windows together exactly as it hears each alone, as they join and leave at different moments", async () => {
    const { batchHearer, chancesHere } = await import("../src/vad.js");
    const audio = (seconds: number, seed: number) => {
      const pcm = Buffer.alloc(16000 * seconds * 2);
      for (let i = 0; i < pcm.length / 2; i++) pcm.writeInt16LE(Math.round(Math.sin(i / (4 + seed)) * 6000 * Math.sin(i / (7000 + seed * 900))), i * 2);
      return pcm;
    };
    const windows = [audio(3, 1), audio(2, 2), audio(4, 3), audio(1, 4)];
    const alone = await Promise.all(windows.map((w) => chancesHere(w)));
    const hear = batchHearer(3);
    // Two start together, the third joins a moment later, the fourth waits for a free row (at most 3).
    const first = [hear(windows[0]), hear(windows[1])];
    await new Promise((resolve) => setTimeout(resolve, 30));
    const together = await Promise.all([...first, hear(windows[2]), hear(windows[3])]);
    together.forEach((chances, i) => expect(Array.from(chances)).toEqual(Array.from(alone[i])));
    // Too short for one frame: nothing to hear.
    expect((await hear(Buffer.alloc(100))).length).toBe(0);
  });
});

describe("languages the file already has", () => {
  const sub = (index: number, language: string, codec = "subrip", title = "", forced = 0) => ({ index, codec_type: "subtitle", codec_name: codec, tags: { language, title }, disposition: { forced } });
  it("counts full tracks, text and picture, not signs or forced lines", async () => {
    const { fullSubtitleLanguages } = await import("../src/sync.js");
    expect(fullSubtitleLanguages([sub(2, "eng", "subrip", "SDH"), sub(3, "eng", "subrip", "Stripped"), sub(4, "ara"), sub(5, "spa", "ass", "Signs"), sub(6, "fre", "subrip", "", 1), sub(7, "ger", "hdmv_pgs_subtitle"), sub(8, "ita", "dvd_subtitle"), sub(9, "dut", "hdmv_pgs_subtitle", "Forced"), sub(10, "und")])).toEqual(["eng", "ara", "ger", "ita"]);
    expect(fullSubtitleLanguages([{ index: 1, codec_type: "audio", codec_name: "aac", tags: { language: "eng" } }])).toEqual([]);
  });

  it("counts the text tracks alone when asked", async () => {
    const { fullSubtitleLanguages } = await import("../src/sync.js");
    expect(fullSubtitleLanguages([sub(2, "eng", "subrip"), sub(3, "ara", "ass"), sub(4, "ger", "hdmv_pgs_subtitle"), sub(5, "ita", "dvd_subtitle"), sub(6, "eng", "hdmv_pgs_subtitle")], true)).toEqual(["eng", "ara"]);
  });

  it("skips them by default, links made before the option included, and lists them when asked", async () => {
    const { profileFromSettings, openSettings, sealSettings } = await import("../src/profile.js");
    const base = { subsource: "sk_friends_own_key_1234", languages: ["English", "Arabic"], allowMachine: false, hearingImpaired: "include" as const };
    // A link made before the option: its settings have no keepEmbedded.
    const old = openSettings(sealSettings(base))!;
    expect(old.keepEmbedded).toBeUndefined();
    expect(profileFromSettings(old, "t").skipEmbedded).toBe(true);
    expect(profileFromSettings({ ...base, keepEmbedded: true }, "t").skipEmbedded).toBe(false);
    // Picture subtitles count unless the link says they don't.
    expect(profileFromSettings(old, "t").textEmbeddedOnly).toBe(false);
    expect(profileFromSettings({ ...base, textEmbeddedOnly: true }, "t").textEmbeddedOnly).toBe(true);
  });
});
