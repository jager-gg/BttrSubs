/**
 * Songs in their own fonts (songfonts.ts, sevenzip.ts): the fonts a script names, read one by one out
 * of a 7z archive by byte ranges, and written into the script.
 */
import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { packedFiles, unpackFile } from "../src/sevenzip.js";
import { fontLines, fontNames, fontsAmong, fontsNamed } from "../src/songfonts.js";
import { laidOutForPlayers } from "../src/respace.js";

/** 7z's number, for values under 2^21. */
const num = (n: number) => (n < 0x80 ? [n] : n < 0x4000 ? [0x80 | (n >> 8), n & 0xff] : [0xc0 | (n >> 16), n & 0xff, (n >> 8) & 0xff]);
/** An LZMA2 stream of stored chunks. */
const lzma2 = (data: Buffer) => {
  const parts: Buffer[] = [];
  for (let i = 0; i < data.length; i += 60_000) {
    const chunk = data.subarray(i, i + 60_000);
    parts.push(Buffer.from([i ? 2 : 1, (chunk.length - 1) >> 8, (chunk.length - 1) & 0xff]), chunk);
  }
  return Buffer.concat([...parts, Buffer.from([0])]);
};
const streams = (packPos: number, sizes: number[], unpacked: number[], codec: number[]) => [
  6, ...num(packPos), ...num(sizes.length), 9, ...sizes.flatMap(num), 0,
  7, 11, ...num(sizes.length), 0, ...sizes.flatMap(() => [1, 0x20 | codec.length, ...codec, 1, 0x18]), 12, ...unpacked.flatMap(num), 0,
  0
];
/** An archive of files each packed on its own with LZMA2, its list deflated, as a file's attachments are kept. */
function archive(files: Array<{ name: string; data: Buffer }>, { folder = "" } = {}): Buffer {
  const packed = files.map((f) => lzma2(f.data));
  const all = [...(folder ? [{ name: folder, empty: true }] : []), ...files.map((f) => ({ name: f.name, empty: false }))];
  const names = Buffer.from(all.map((f) => `${f.name}\0`).join(""), "utf16le");
  const empty = all.some((f) => f.empty) ? [14, 1, all.reduce((bits, f, i) => bits | (f.empty ? 0x80 >> i : 0), 0)] : [];
  const header = Buffer.from([1, 4, ...streams(0, packed.map((p) => p.length), files.map((f) => f.data.length), [0x21]), 5, ...num(all.length), ...empty, 17, ...num(names.length + 1), 0, ...names, 0, 0]);
  const list = deflateRawSync(header);
  const body = Buffer.concat(packed);
  const tail = Buffer.from([23, ...streams(body.length, [list.length], [header.length], [4, 1, 8]).slice(0, -1), 0]);
  const start = Buffer.alloc(32);
  Buffer.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, 0, 4]).copy(start);
  start.writeBigUInt64LE(BigInt(body.length + list.length), 12);
  start.writeBigUInt64LE(BigInt(tail.length), 20);
  return Buffer.concat([start, body, list, tail]);
}
const reader = (data: Buffer) => {
  const asked: Array<[number, number]> = [];
  return { asked, read: async (offset: number, length: number) => (asked.push([offset, length]), data.subarray(offset, offset + length)) };
};

/** A font with only a name table: its family, and its full name. */
function font(family: string, full = family): Buffer {
  const strings = [family, full].map((s) => Buffer.from(s, "utf16le").swap16());
  const name = Buffer.alloc(6 + 24);
  name.writeUInt16BE(2, 2);
  name.writeUInt16BE(30, 4);
  [1, 4].forEach((id, i) => {
    const at = 6 + 12 * i;
    name.writeUInt16BE(3, at);
    name.writeUInt16BE(1, at + 2);
    name.writeUInt16BE(0x409, at + 4);
    name.writeUInt16BE(id, at + 6);
    name.writeUInt16BE(strings[i].length, at + 8);
    name.writeUInt16BE(i ? strings[0].length : 0, at + 10);
  });
  const head = Buffer.alloc(28);
  head.writeUInt32BE(0x00010000, 0);
  head.writeUInt16BE(1, 4);
  head.write("name", 12, "latin1");
  head.writeUInt32BE(28, 20);
  return Buffer.concat([head, name, ...strings, Buffer.alloc(500, 7)]);
}

describe("single files out of a 7z archive", () => {
  const files = [
    { name: "track1.eng.ass", data: Buffer.from("[Script Info]\n".repeat(40)) },
    { name: "attachments/Marker.ttf", data: font("Marker Pen") },
    { name: "attachments/Big.ttf", data: Buffer.alloc(130_000, 3) }
  ];

  it("lists the files with where their bytes are, from the archive's ends alone", async () => {
    const data = archive(files, { folder: "attachments" });
    const { read, asked } = reader(data);
    const listed = await packedFiles(read);
    expect(listed.map((f) => [f.name, f.size])).toEqual(files.map((f) => [f.name, f.data.length]));
    // The signature and the list: none of the files' own bytes.
    expect(asked.slice(1).every(([offset]) => offset >= 32 + listed.reduce((sum, f) => sum + f.packed, 0))).toBe(true);
  });

  it("unpacks one file from its own bytes", async () => {
    const data = archive(files);
    const { read } = reader(data);
    const listed = await packedFiles(read);
    for (const [i, f] of listed.entries()) expect((await unpackFile(f, await read(f.offset, f.packed))).equals(files[i].data)).toBe(true);
  });

  it("gives no files for what isn't such an archive", async () => {
    expect(await packedFiles(reader(Buffer.from("PK\x03\x04".padEnd(64, "x"))).read)).toEqual([]);
    const cut = archive(files);
    cut.writeBigUInt64LE(BigInt(5), 20);
    expect(await packedFiles(reader(cut).read)).toEqual([]);
  });
});

describe("the fonts a script's songs are set in", () => {
  const script = ["[Script Info]", "ScriptType: v4.00+", "PlayResX: 1920", "PlayResY: 1080", "", "[V4+ Styles]", "Format: Name, Fontname, Fontsize", "Style: Song,Marker Pen,60", "Style: Words,Arial,50", "Style: Kanji,Round Gothic,40", "", "[Events]", "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text", "Dialogue: 0,0:00:01.00,0:00:02.00,Words,,0,0,0,,{\\fnBrush Hand\\pos(10,10)}la"].join("\n");

  it("are the ones it names that players lack", () => {
    expect(fontsNamed(script).sort()).toEqual(["Brush Hand", "Marker Pen", "Round Gothic"]);
  });

  it("go by the names inside the font file", () => {
    expect(fontNames(font("Marker Pen", "Marker Pen Regular"))).toEqual(["Marker Pen", "Marker Pen Regular"]);
    expect(fontNames(Buffer.from("not a font at all"))).toEqual([]);
  });

  it("are written three bytes to four characters, 80 to a line, the last group short", () => {
    const [name, ...lines] = fontLines("Marker Pen.ttf", Buffer.from([0xff, 0x00, 0x7f, 0x41]));
    expect(name).toBe("fontname: Marker_Pen.ttf");
    expect(lines).toEqual(["`Q\"`11"]);
    expect(fontLines("a.ttf", Buffer.alloc(200, 1)).slice(1).map((l) => l.length)).toEqual([80, 80, 80, 27]);
  });

  /** Font files as a list names them, each read through `reads`, under keys of this run alone. */
  const run = `${Date.now()}-${Math.random()}`;
  const listed = (files: Array<{ name: string; data?: Buffer; size?: number; fails?: string }>, reads: string[], tag: string) =>
    files.map((f) => ({
      name: f.name,
      key: { run, tag, name: f.name },
      ...(f.size !== undefined ? { size: f.size } : {}),
      read: async () => {
        reads.push(f.name);
        if (f.fails) throw new Error(f.fails);
        return f.data as Buffer;
      }
    }));

  it("are read out of the release file's archive: the ones wanted, by the font's own name, the large ones never", async () => {
    const files = [
      { name: "attachments/ARNOI.TTF", data: font("Brush Hand") },
      { name: "attachments/Other.ttf", data: font("Unasked") },
      { name: "attachments/RoundGothic.ttc", data: Buffer.alloc(900_000, 5) },
      { name: "attachments/Marker.ttf", data: font("Marker Pen") }
    ];
    const data = archive(files);
    const { read, asked } = reader(data);
    const packed = await packedFiles(read);
    const got = await fontsAmong(packed.map((f) => ({ name: f.name, size: f.size, key: { run, archive: f.name }, read: async () => unpackFile(f, await read(f.offset, f.packed)) })), fontsNamed(script));
    expect(got.names.sort()).toEqual(["Brush Hand", "Marker Pen"]);
    expect(got.lines.filter((l) => l.startsWith("fontname:"))).toEqual(["fontname: Marker.ttf", "fontname: ARNOI.TTF"]);
    const big = packed.find((f) => f.name.endsWith(".ttc"))!;
    expect(asked.some(([offset]) => offset === big.offset)).toBe(false);
  });

  it("are kept once read: a release's next episode reads none of them again", async () => {
    const files = [{ name: "Marker.ttf", data: font("Marker Pen") }, { name: "Brush.ttf", data: font("Brush Hand") }, { name: "Round.otf", data: font("Round Gothic") }];
    const first: string[] = [];
    expect((await fontsAmong(listed(files, first, "kept"), fontsNamed(script))).names.sort()).toEqual(["Brush Hand", "Marker Pen", "Round Gothic"]);
    expect(first.sort()).toEqual(["Brush.ttf", "Marker.ttf", "Round.otf"]);
    const again: string[] = [];
    const got = await fontsAmong(listed(files, again, "kept"), fontsNamed(script));
    expect(got.names.sort()).toEqual(["Brush Hand", "Marker Pen", "Round Gothic"]);
    expect(again).toEqual([]);
  });

  it("say when a file wasn't answered while a wanted font is missing, and not once every font is found", async () => {
    const reads: string[] = [];
    const missing = await fontsAmong(listed([{ name: "Marker.ttf", data: font("Marker Pen") }, { name: "Brush.ttf", fails: "HTTP 503" }], reads, "unanswered"), ["Marker Pen", "Brush Hand"]);
    expect(missing).toMatchObject({ names: ["Marker Pen"], whole: false });
    const found = await fontsAmong(listed([{ name: "Marker.ttf", data: font("Marker Pen") }, { name: "Zeta.ttf", fails: "HTTP 503" }], reads, "found"), ["Marker Pen"]);
    expect(found).toMatchObject({ names: ["Marker Pen"], whole: true });
  });

  it("keep a file larger than is sent as an answer: not asked for again, and not a look to make again", async () => {
    const reads: string[] = [];
    const files = [{ name: "Huge.ttf", fails: "response too large" }];
    expect(await fontsAmong(listed(files, reads, "large"), ["Round Gothic"])).toMatchObject({ names: [], whole: true });
    expect(await fontsAmong(listed(files, reads, "large"), ["Round Gothic"])).toMatchObject({ names: [], whole: true });
    expect(reads).toEqual(["Huge.ttf"]);
  });
});

describe("a song whose font is sent with it", () => {
  const event = (style: string, x: number, text: string) => `Dialogue: 0,0:00:01.00,0:00:05.00,${style},,0,0,0,,{\\an5\\pos(${x},80)}${text}`;
  const script = (font: string) =>
    ["[Script Info]", "ScriptType: v4.00+", "PlayResX: 1920", "PlayResY: 1080", "", "[V4+ Styles]", "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding", `Style: Song,${font},60,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,0,8,10,10,10,1`, "", "[Events]", "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text", ...["mi", "a", "ge", "ta", "yo", "zo", "ra"].map((syllable, i) => event("Song", 400 + i * 95, syllable)), ""].join("\n");

  it("keeps its pieces where the release put them, and is laid out again without", () => {
    const text = script("Marker Pen");
    const sent = laidOutForPlayers(text, ".ass", new Set(["marker pen"]));
    expect(sent).toContain("Style: Song,Marker Pen,");
    expect([...sent.matchAll(/\\pos\((\d+),/g)].map((m) => Number(m[1]))).toEqual([400, 495, 590, 685, 780, 875, 970]);
    expect(laidOutForPlayers(text, ".ass")).not.toContain("Style: Song,Marker Pen,");
  });
});
