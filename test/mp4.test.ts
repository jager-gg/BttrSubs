/**
 * An MP4's text track timed from its sample tables (src/mp4.ts): built here box by box, served by a
 * stand-in host that answers range requests.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { forgetMoovs, moovEnd, probeOfMoov, readMoov, readMp4Timing } from "../src/mp4.js";

const bytes = (...parts: Array<Uint8Array | number[]>) => {
  const all = parts.map((p) => (p instanceof Uint8Array ? p : Uint8Array.from(p)));
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of all) out.set(p, (at += p.length) - p.length);
  return out;
};
const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const u16 = (n: number) => [(n >>> 8) & 255, n & 255];
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const box = (type: string, ...parts: Array<Uint8Array | number[]>) => {
  const body = bytes(...parts);
  return bytes(u32(8 + body.length), ascii(type), body);
};
const full = (type: string, ...parts: Array<Uint8Array | number[]>) => box(type, [0, 0, 0, 0], ...parts);
/** mdhd's language: three letters, five bits each. */
const lang = (code: string) => u16([...code].reduce((v, c) => (v << 5) | (c.charCodeAt(0) - 0x60), 0));

/** A track whose samples alternate gaps (empty, 2 bytes) and lines (10 bytes), timescale 1000. */
function textTrack(id: number, lines: Array<[number, number]>, language = "eng", delayMs = 0) {
  const samples: Array<{ length: number; size: number }> = [];
  let t = 0;
  for (const [start, end] of lines) {
    if (start > t) samples.push({ length: start - t, size: 2 });
    samples.push({ length: end - start, size: 10 });
    t = end;
  }
  const stts = full("stts", u32(samples.length), ...samples.map((s) => [...u32(1), ...u32(s.length)]));
  const stsz = full("stsz", u32(0), u32(samples.length), ...samples.map((s) => u32(s.size)));
  const stsd = full("stsd", u32(1), box("tx3g", new Array(30).fill(0)));
  const edts = delayMs ? [box("edts", full("elst", u32(2), u32(delayMs), u32(0xffffffff), u32(0x10000), u32(t), u32(0), u32(0x10000)))] : [];
  return box(
    "trak",
    full("tkhd", u32(0), u32(0), u32(id), new Array(68).fill(0)),
    ...edts,
    box("mdia", full("mdhd", u32(0), u32(0), u32(1000), u32(t), lang(language), u16(0)), full("hdlr", u32(0), ascii("sbtl"), new Array(13).fill(0)), box("minf", box("stbl", stsd, stts, stsz)))
  );
}
const videoTrack = (id: number) =>
  box("trak", full("tkhd", u32(0), u32(0), u32(id), new Array(68).fill(0)), box("mdia", full("mdhd", u32(0), u32(0), u32(24000), u32(0), lang("und"), u16(0)), full("hdlr", u32(0), ascii("vide"), new Array(13).fill(0)), box("minf", box("stbl", full("stsd", u32(0))))));
const moov = (...traks: Uint8Array[]) => box("moov", full("mvhd", u32(0), u32(0), u32(1000), u32(1_400_000), new Array(80).fill(0)), ...traks);
const ftyp = box("ftyp", ascii("isom"), u32(512), ascii("isomiso2mp41"));
const mdat = (n: number) => box("mdat", new Array(n).fill(7));

function host(file: Uint8Array) {
  vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => {
    const m = /bytes=(\d+)-(\d+)/.exec(new Headers(init?.headers).get("range") ?? "");
    const from = Number(m?.[1] ?? 0);
    const to = Math.min(Number(m?.[2] ?? file.length - 1), file.length - 1);
    return new Response(new Uint8Array(file.subarray(from, to + 1)), { status: 206 });
  });
}
afterEach(() => {
  vi.unstubAllGlobals();
  forgetMoovs();
});

const LINES: Array<[number, number]> = [[1000, 3000], [4000, 6500], [10000, 12000], [12000, 13500]];

describe("an MP4's text track timed from its sample tables", () => {
  it("gives every line's start and end, gaps left out, with the track's place and language", async () => {
    host(bytes(ftyp, moov(videoTrack(1), textTrack(2, LINES, "ara")), mdat(4096)));
    const timing = await readMp4Timing("https://files.example/a.mp4");
    expect(timing?.lines.get(2)).toEqual(LINES.map(([start, end]) => ({ start, end })));
    expect(timing?.tracks.map((t) => [t.number, t.index, t.type, t.codec, t.language])).toEqual([[1, 0, "video", "", "und"], [2, 1, "subtitle", "tx3g", "ara"]]);
    expect(timing?.duration).toBe(1_400_000);
  });

  it("finds the moov box after the media, and applies an edit list's delay", async () => {
    host(bytes(ftyp, mdat(200_000), moov(textTrack(1, LINES, "eng", 500))));
    const timing = await readMp4Timing("https://files.example/b.mp4");
    expect(timing?.lines.get(1)).toEqual(LINES.map(([start, end]) => ({ start: start + 500, end: end + 500 })));
    // The header, the mdat's 16 bytes and the moov: not the media.
    expect(timing!.bytesRead).toBeLessThan(80_000);
  });

  it("is nothing for a file that isn't an MP4, or has no text track", async () => {
    host(Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, ...new Array(64).fill(0)]));
    expect(await readMp4Timing("https://files.example/c.mkv")).toBeUndefined();
    host(bytes(ftyp, moov(videoTrack(1)), mdat(64)));
    expect(await readMp4Timing("https://files.example/d.mp4")).toBeUndefined();
  });
});

describe("where an MP4's header ends, from the file's first bytes", () => {
  it("is the end of a moov that opens the file, whole in those bytes or running past them", () => {
    const m = moov(videoTrack(1), textTrack(2, LINES, "ara"));
    const file = bytes(ftyp, m, mdat(4096));
    expect(moovEnd(file)).toBe(ftyp.length + m.length);
    // Only the file's start is in hand: the box's own size says where it ends.
    expect(moovEnd(file.subarray(0, ftyp.length + 16))).toBe(ftyp.length + m.length);
    // A box of nothing before it is stepped over.
    expect(moovEnd(bytes(ftyp, box("free"), m, mdat(64)))).toBe(ftyp.length + 8 + m.length);
  });

  it("is unknown for a moov after the media, a file that isn't an MP4, and too little of one", () => {
    expect(moovEnd(bytes(ftyp, mdat(200_000), moov(videoTrack(1))).subarray(0, 65536))).toBeUndefined();
    expect(moovEnd(Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4, 5, 6, 7, 8]))).toBeUndefined();
    expect(moovEnd(new Uint8Array())).toBeUndefined();
    expect(moovEnd(ftyp.subarray(0, 6))).toBeUndefined();
  });
});

describe("an MP4's tracks and length, read from its moov as a probe gives them", () => {
  /** A track of any kind: its handler, its sample entry, and what else lies in the trak or in the entry. */
  const track = (id: number, handler: string, entry: string, { language = lang("und"), enabled = true, inTrak = [] as Uint8Array[], inEntry = [] as Array<Uint8Array | number[]> } = {}) =>
    box(
      "trak",
      bytes([0, 0, 0, 0x5c], ascii("tkhd"), [0, 0, 0, enabled ? 1 : 0], u32(0), u32(0), u32(id), new Array(68).fill(0)),
      ...inTrak,
      box("mdia", full("mdhd", u32(0), u32(0), u32(1000), u32(0), language, u16(0)), full("hdlr", u32(0), ascii(handler), new Array(13).fill(0)), box("minf", box("stbl", full("stsd", u32(1), box(entry, new Array(28).fill(0), ...inEntry)))))
    );
  const inside = (m: Uint8Array) => m.subarray(8);
  const kind = (value: string) => box("udta", full("kind", ascii("urn:mpeg:dash:role:2011"), [0], ascii(value), [0]));

  it("numbers the tracks as they lie, names each kind and codec, and reads language, default and forced", () => {
    const m = moov(
      track(1, "vide", "avc1"),
      track(2, "soun", "mp4a", { language: lang("jpn"), enabled: false }),
      track(3, "soun", "ec-3", { language: lang("eng") }),
      track(4, "sbtl", "tx3g", { language: lang("ara"), enabled: false }),
      track(5, "sbtl", "tx3g", { language: lang("eng"), enabled: false, inTrak: [kind("forced-subtitle")] })
    );
    const probe = probeOfMoov(inside(m), 7_000_000);
    expect(probe?.streams.map((x) => [x.index, x.codec_type, x.codec_name, x.tags.language, x.disposition.default, x.disposition.forced])).toEqual([
      [0, "video", "h264", "und", 1, 0],
      [1, "audio", "aac", "jpn", 0, 0],
      [2, "audio", "eac3", "eng", 1, 0],
      [3, "subtitle", "mov_text", "ara", 0, 0],
      [4, "subtitle", "mov_text", "eng", 0, 1]
    ]);
    // 1,400,000 ticks of a thousandth: the length, and the bit rate the size gives over it.
    expect(probe?.format).toEqual({ duration: "1400", size: "7000000", bit_rate: "40000" });
  });

  it("takes a text track another track names as its chapters for data, and an mp4a entry for what its esds says", () => {
    const esds = (type: number) => bytes(u32(0), ascii("esds"), u32(0), [0x03, 0x19, 0, 1, 0, 0x04, 0x11, type], new Array(20).fill(0));
    const m = moov(track(1, "vide", "hvc1", { inTrak: [box("tref", box("chap", u32(3)))] }), track(2, "soun", "mp4a", { inEntry: [esds(0x6b)] }), track(3, "text", "text", { language: u16(0) }), track(4, "soun", "mp4a", { inEntry: [esds(0x40)] }));
    expect(probeOfMoov(inside(m))?.streams.map((x) => [x.codec_type, x.codec_name, x.tags.language])).toEqual([
      ["video", "hevc", "und"],
      ["audio", "mp3", "und"],
      // The old QuickTime number for English.
      ["data", "bin_data", "eng"],
      ["audio", "aac", "und"]
    ]);
  });

  it("leaves to the other reader a fragmented file, one with no length or no picture or sound, and a language number it doesn't read", () => {
    expect(probeOfMoov(inside(box("moov", full("mvhd", u32(0), u32(0), u32(1000), u32(1000), new Array(80).fill(0)), box("mvex"), track(1, "vide", "avc1"))))).toBeUndefined();
    expect(probeOfMoov(inside(box("moov", full("mvhd", u32(0), u32(0), u32(1000), u32(0), new Array(80).fill(0)), track(1, "vide", "avc1"))))).toBeUndefined();
    expect(probeOfMoov(inside(moov(track(1, "sbtl", "tx3g"))))).toBeUndefined();
    expect(probeOfMoov(inside(moov(track(1, "vide", "avc1"), track(2, "soun", "mp4a", { language: u16(200) }))))).toBeUndefined();
    expect(probeOfMoov(inside(box("moov", track(1, "vide", "avc1"))))).toBeUndefined();
  });

  it("reads a file's moov once for every reader that asks", async () => {
    const file = bytes(ftyp, mdat(100_000), moov(videoTrack(1), textTrack(2, LINES, "eng")));
    let asked = 0;
    vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => {
      asked++;
      const m = /bytes=(\d+)-(\d+)/.exec(new Headers(init?.headers).get("range") ?? "");
      const from = Number(m?.[1] ?? 0);
      return new Response(new Uint8Array(file.subarray(from, Math.min(Number(m?.[2] ?? file.length - 1), file.length - 1) + 1)), { status: 206 });
    });
    const first = await readMoov("https://files.example/shared.mp4", 5000);
    const requests = asked;
    expect(first?.bytesRead).toBeGreaterThan(0);
    const again = await readMoov("https://files.example/shared.mp4", 5000);
    expect(again?.bytesRead).toBe(0);
    expect(again?.moov).toBe(first?.moov);
    expect((await readMp4Timing("https://files.example/shared.mp4"))?.lines.get(2)?.length).toBe(LINES.length);
    expect(asked).toBe(requests);
  });
});
