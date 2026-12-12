/** A Kitsu entry whose own metadata names an IMDb id that IMDb has merged into another record (ids.ts, cinemeta.ts). */
import { rm } from "node:fs/promises";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const CACHE = ".cache-kitsudupe-test";
let places: Record<number, string[]> = {};
let shows: Record<number, string[]> = {};
vi.mock("../src/animelists.js", () => ({
  animeEpisode: async () => undefined,
  animeLists: async () => undefined,
  showEntries: () => [],
  placesOfKitsu: async (kitsuId: number) => places[kitsuId] ?? [],
  showIdsOfKitsu: async (kitsuId: number) => shows[kitsuId] ?? []
}));

let ids: typeof import("../src/ids.js");
let cinemeta: typeof import("../src/cinemeta.js");

beforeAll(async () => {
  process.env.CACHE_DIR = CACHE;
  ids = await import("../src/ids.js");
  cinemeta = await import("../src/cinemeta.js");
});
afterEach(() => {
  vi.unstubAllGlobals();
  places = {};
  shows = {};
});
afterAll(async () => {
  await rm(path.join(process.cwd(), CACHE), { recursive: true, force: true });
});

const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
/** Kitsu's metadata of an entry under one IMDb id, and Cinemeta's names of the ids it is asked about. */
const web = (kitsuImdb: string, names: Record<string, string>) => async (input: RequestInfo | URL) => {
  const url = new URL(String(input));
  if (url.hostname === "anime-kitsu.strem.fun") return url.pathname.includes("/series/") ? json({ meta: { imdb_id: kitsuImdb, name: "Show", videos: [{ episode: 2, imdbSeason: 1, imdbEpisode: 2 }] } }) : new Response("", { status: 404 });
  const asked = /\/meta\/series\/(tt\d+)\.json$/.exec(url.pathname)?.[1];
  if (url.hostname === "v3-cinemeta.strem.io" && asked && names[asked]) return json({ meta: { name: names[asked], genres: [], country: "Japan" } });
  return new Response("", { status: 404 });
};

describe("a Kitsu entry mapped to a merged duplicate's IMDb id", () => {
  it("goes by the id and place the anime lists file it under", async () => {
    places = { 9101: ["tt9100102:3:2"] };
    shows = { 9101: ["tt9100102", "mal:1"] };
    vi.stubGlobal("fetch", web("tt9100101", { tt9100101: "#DUPE#", tt9100102: "Show" }));
    expect(await ids.kitsuToImdb("kitsu:9101:2")).toEqual({ imdbId: "tt9100102", season: 3, episode: 2 });
    expect(await ids.kitsuToImdb("kitsu:9101")).toEqual({ imdbId: "tt9100102" });
    // The duplicate is no title to anything that asks for its name.
    expect(await cinemeta.metaOf("series", "tt9100101")).toBeUndefined();
    expect(await cinemeta.isDuplicateTitle("series", "tt9100101")).toBe(true);
    expect((await cinemeta.metaOf("series", "tt9100102"))?.name).toBe("Show");
  });

  it("keeps Kitsu's own id where the lists don't place the entry, and where the id is a title", async () => {
    vi.stubGlobal("fetch", web("tt9100103", { tt9100103: "#DUPE#" }));
    expect(await ids.kitsuToImdb("kitsu:9102:2")).toEqual({ imdbId: "tt9100103", season: 1, episode: 2 });
    places = { 9103: ["tt9100105:2:2"] };
    vi.stubGlobal("fetch", web("tt9100104", { tt9100104: "Show", tt9100105: "Other Show" }));
    expect(await ids.kitsuToImdb("kitsu:9103:2")).toEqual({ imdbId: "tt9100104", season: 1, episode: 2 });
    expect(await cinemeta.isDuplicateTitle("series", "tt9100104")).toBe(false);
  });

  it("keeps Kitsu's own id when Cinemeta can't be asked", async () => {
    places = { 9104: ["tt9100107:1:2"] };
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.hostname === "v3-cinemeta.strem.io") throw new TypeError("offline");
      return web("tt9100106", {})(input);
    });
    expect(await ids.kitsuToImdb("kitsu:9104:2")).toEqual({ imdbId: "tt9100106", season: 1, episode: 2 });
  });
});
