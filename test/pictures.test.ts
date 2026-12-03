/**
 * Picture subtitles as text: a display set decoded to its pictures, a picture cut into rows, a row
 * made the recogniser's input, the recogniser's answer spelled, and a track's blocks found in a file.
 */
import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { blockIn, CLUSTER_HEAD_MIN, ID, parsePlaces, unpacked } from "../src/mkv.js";
import { INPUT_HEIGHT, pgsPictures, recogniserInput, spelled, textRows, type Grey } from "../src/pictures.js";
import { scriptOf } from "../src/pictureText.js";

const segment = (type: number, data: number[]) => [type, data.length >> 8, data.length & 0xff, ...data];
/** Rows of colour numbers as an object's run-length data: runs of a colour, each row ended. */
function coded(rows: number[][]): number[] {
  const out: number[] = [];
  for (const row of rows) {
    for (let x = 0; x < row.length; ) {
      let n = 1;
      while (x + n < row.length && row[x + n] === row[x]) n++;
      if (row[x] === 0) out.push(0, n);
      else if (n < 3) for (let k = 0; k < n; k++) out.push(row[x]);
      else out.push(0, 0x80 | n, row[x]);
      x += n;
    }
    out.push(0, 0);
  }
  return out;
}
const palette = (colours: Array<[number, number, number]>) => segment(0x14, [0, 0, ...colours.flatMap(([id, bright, solid]) => [id, bright, 128, 128, solid])]);
const object = (id: number, rows: number[][], parts = 1) => {
  const data = coded(rows);
  const head = [id >> 8, id & 0xff, 0];
  const size = [0, 0, data.length + 4, rows[0].length >> 8, rows[0].length & 0xff, rows.length >> 8, rows.length & 0xff];
  if (parts === 1) return segment(0x15, [...head, 0xc0, ...size, ...data]);
  const cut = Math.floor(data.length / 2);
  return [...segment(0x15, [...head, 0x80, ...size, ...data.slice(0, cut)]), ...segment(0x15, [...head, 0x40, ...data.slice(cut)])];
};
const composition = (shown: Array<{ id: number; x: number; y: number }>) =>
  segment(0x16, [7, 128, 4, 56, 0x10, 0, 1, 0x80, 0, 0, shown.length, ...shown.flatMap((o) => [o.id >> 8, o.id & 0xff, 0, 0, o.x >> 8, o.x & 0xff, o.y >> 8, o.y & 0xff])]);

// Colour 1: a letter's fill (bright, solid). Colour 2: its outline (dark, solid). Colour 0: clear.
const COLOURS: Array<[number, number, number]> = [[0, 0, 0], [1, 235, 255], [2, 16, 255]];
const LETTER = [
  [0, 2, 2, 2, 2, 0],
  [2, 1, 1, 1, 1, 2],
  [2, 1, 1, 1, 1, 2],
  [0, 2, 2, 2, 2, 0]
];

describe("a display set of picture subtitles", () => {
  it("is its objects as dark text on white: the fill dark, the outline and the clear light", () => {
    const set = Uint8Array.from([...composition([{ id: 0, x: 100, y: 900 }]), ...palette(COLOURS), ...object(0, LETTER), ...segment(0x80, [])]);
    const [picture] = pgsPictures(set);
    expect([picture.width, picture.height]).toEqual([6, 4]);
    expect([...picture.data.subarray(6, 12)]).toEqual([239, 20, 20, 20, 20, 239]);
    expect([...picture.data.subarray(0, 6)]).toEqual([255, 239, 239, 239, 239, 255]);
  });

  it("puts together an object sent in parts, and reads two objects top first", () => {
    const set = Uint8Array.from([
      ...composition([{ id: 1, x: 100, y: 950 }, { id: 0, x: 300, y: 880 }]),
      ...palette(COLOURS),
      ...object(0, LETTER, 2),
      ...object(1, [[1, 1, 1], [1, 1, 1]])
    ]);
    const pictures = pgsPictures(set);
    expect(pictures.map((p) => [p.width, p.height])).toEqual([[6, 4], [3, 2]]);
    expect([...pictures[0].data.subarray(6, 12)]).toEqual([239, 20, 20, 20, 20, 239]);
  });

  it("shows nothing when it clears the screen, or is cut short", () => {
    expect(pgsPictures(Uint8Array.from([...composition([]), ...segment(0x80, [])]))).toEqual([]);
    const whole = [...composition([{ id: 0, x: 0, y: 0 }]), ...palette(COLOURS), ...object(0, LETTER)];
    expect(pgsPictures(Uint8Array.from(whole.slice(0, whole.length - 6)))).toEqual([]);
    expect(pgsPictures(new Uint8Array())).toEqual([]);
  });
});

/** A white picture with ink in the given boxes. */
function drawn(width: number, height: number, boxes: Array<[number, number, number, number]>): Grey {
  const data = new Uint8Array(width * height).fill(255);
  for (const [left, top, right, bottom] of boxes) for (let y = top; y <= bottom; y++) data.fill(0, y * width + left, y * width + right + 1);
  return { width, height, data };
}

describe("a picture's rows of text", () => {
  it("are cut apart where no ink is, each to its own ink with white around it", () => {
    const rows = textRows(drawn(200, 100, [[20, 10, 150, 39], [40, 60, 99, 89]]));
    expect(rows.map((r) => [r.width, r.height])).toEqual([[131 + 8, 30 + 8], [60 + 8, 30 + 8]]);
    expect(rows[0].data[0]).toBe(255);
    expect(rows[0].data[4 * rows[0].width + 4]).toBe(0);
  });

  it("keep a low mark with the row nearest to it: an accent above, a comma below", () => {
    // An accent 4 rows above the first row, and a comma's tail 4 rows under the second.
    const rows = textRows(drawn(200, 120, [[60, 4, 64, 7], [20, 12, 150, 41], [40, 62, 99, 91], [95, 96, 99, 99]]));
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.height)).toEqual([38 + 8, 38 + 8]);
  });

  it("are none for a picture with no ink, or only a speck", () => {
    expect(textRows(drawn(50, 20, []))).toEqual([]);
    expect(textRows(drawn(50, 20, [[10, 10, 11, 11]]))).toEqual([]);
  });
});

describe("a row as the recogniser takes it", () => {
  it("is its own proportions at the input's height, black to white as -1 to 1, in three planes", () => {
    const input = recogniserInput(drawn(300, 96, [[0, 0, 149, 95]]));
    expect(input.width).toBe(150);
    expect(input.data).toHaveLength(3 * 150 * INPUT_HEIGHT);
    expect(input.data[0]).toBe(-1);
    expect(input.data[149]).toBe(1);
    expect(input.data[150 * INPUT_HEIGHT]).toBe(-1);
  });
});

describe("the recogniser's answer", () => {
  it("is spelled with repeats and blanks dropped, and says how sure it is", () => {
    const characters = ["a", "b", " "];
    // Steps: a, a, blank, a, b, blank, space.
    const best = [1, 1, 0, 1, 2, 0, 3];
    const chances = new Float32Array(best.length * 4);
    best.forEach((c, t) => (chances[t * 4 + c] = c === 2 ? 0.6 : 1));
    const read = spelled(chances, best.length, 4, characters);
    expect(read.text).toBe("aab ");
    expect(read.sure).toBeCloseTo((1 + 1 + 0.6 + 1) / 4, 5);
    expect(spelled(new Float32Array(4).fill(0.25), 1, 4, characters)).toEqual({ text: "", sure: 1 });
  });
});

describe("a language's script", () => {
  it("has a recogniser when it is written in Latin letters, however the track tags it", () => {
    for (const tag of ["en", "eng", "fre", "fra", "pt-BR", "TUR", "vie"]) expect(scriptOf(tag), tag).toBe("latin");
    for (const tag of ["ara", "ar", "rus", "jpn", "chi", "hin", "und", ""]) expect(scriptOf(tag), tag).toBeUndefined();
  });
});

const sized = (id: number[], data: number[]) => [...id, 0x80 | data.length, ...data];
const cuePoint = (time: number, positions: Array<{ track: number; cluster: number; inCluster?: number }>) =>
  sized([ID.CuePoint], [
    ...sized([ID.CueTime], [time >> 8, time & 0xff]),
    ...positions.flatMap((p) =>
      sized([ID.CueTrackPositions], [...sized([ID.CueTrack], [p.track]), ...sized([ID.CueClusterPosition], [p.cluster >> 8, p.cluster & 0xff]), ...(p.inCluster === undefined ? [] : sized([ID.CueRelativePosition], [p.inCluster >> 8, p.inCluster & 0xff]))])
    )
  ]);

describe("where a track's blocks are", () => {
  it("comes from the index: each entry's time, its cluster's place in the file and the block's place in the cluster", () => {
    const cues = Uint8Array.from([
      ...cuePoint(2000, [{ track: 1, cluster: 500, inCluster: 9 }, { track: 5, cluster: 500, inCluster: 300 }]),
      ...cuePoint(1000, [{ track: 5, cluster: 100, inCluster: 40 }]),
      ...cuePoint(3000, [{ track: 5, cluster: 900 }])
    ]);
    expect(parsePlaces(cues, 1_000_000, 5, 64)).toEqual([
      { start: 1000, cluster: 164, inCluster: 40 },
      { start: 2000, cluster: 564, inCluster: 300 },
      { start: 3000, cluster: 964 }
    ]);
    expect(parsePlaces(cues, 1_000_000, 9, 64)).toEqual([]);
  });

  it("is found in what is read from a place's earliest start, whatever the cluster's own header takes", () => {
    const payload = [1, 2, 3, 4, 5, 6];
    const block = [0x85, 0, 0, 0, ...payload];
    const group = sized([ID.BlockGroup], [...sized([ID.Block], block), ...sized([0x9b], [40])]);
    // The cluster's header ran 8 bytes: the group begins 3 bytes into a read from the earliest start.
    for (const before of [0, 3, 7]) {
      const buf = Uint8Array.from([...new Array(before).fill(0xff), ...group, 0xa3, 0x81, 0]);
      const found = blockIn(buf, 5)!;
      expect([...buf.subarray(found.from, found.to)], String(before)).toEqual(payload);
    }
    const simple = Uint8Array.from([0xec, 0x80, ...sized([ID.SimpleBlock], block)]);
    expect([...simple.subarray(blockIn(simple, 5)!.from, blockIn(simple, 5)!.to)]).toEqual(payload);
    // Another track's block there, or nothing that is a block: not found.
    expect(blockIn(Uint8Array.from(group), 6)).toBeUndefined();
    expect(blockIn(Uint8Array.from(new Array(16).fill(0x11)), 5)).toBeUndefined();
    // A block that runs past what was read says how far.
    expect(blockIn(Uint8Array.from(group.slice(0, 8)), 5)).toMatchObject({ to: group.indexOf(0x9b) });
    expect(CLUSTER_HEAD_MIN).toBe(5);
  });

  it("has its packing undone: zlib, bytes left off the front, never past the limit", () => {
    const data = Uint8Array.from({ length: 400 }, (_, i) => i % 7);
    expect([...unpacked(deflateSync(data), { packing: "zlib" }, 4096)!]).toEqual([...data]);
    expect(unpacked(deflateSync(data), { packing: "zlib" }, 100)).toBeUndefined();
    expect(unpacked(Uint8Array.from([9, 9]), { packing: "zlib" }, 4096)).toBeUndefined();
    expect([...unpacked(Uint8Array.from([3, 4]), { packing: "strip", stripped: Uint8Array.from([1, 2]) }, 16)!]).toEqual([1, 2, 3, 4]);
    expect(unpacked(data, {}, 4096)).toBe(data);
    expect(unpacked(data, { packing: "other" }, 4096)).toBeUndefined();
  });
});
