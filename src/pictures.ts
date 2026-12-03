/**
 * The words of picture subtitles (Blu-ray PGS): a block of the track decoded to the pictures it shows,
 * each cut into its rows of text, each row made the input a line recogniser reads.
 *
 * A Matroska block of an S_HDMV/PGS track is one display set: segments of a type byte, a two-byte size
 * and data. A palette (0x14) gives each colour number its brightness and how solid it is; an object
 * (0x15) is a run-length coded picture, split over several segments when it is large; the composition
 * (0x16) names the objects shown and where. A set whose composition shows nothing clears the screen.
 *
 * Only the format is used here (the Blu-ray presentation graphics stream, as documented for the
 * `.sup` files made from it).
 */

/** A picture of text: one byte a pixel, dark text (0) on white (255), row by row. */
export interface Grey {
  width: number;
  height: number;
  data: Uint8Array;
}

const SEGMENT = { palette: 0x14, object: 0x15, composition: 0x16 } as const;
/** The most pixels an object is decoded at: a full 4K screen is 8.3 million, and a line of text a small part of it. */
const MAX_OBJECT_PIXELS = 4096 * 1024;
/** The objects a display set shows at most. */
const MAX_OBJECTS = 2;

/** The segments of a display set: type and data. Stops at one that runs past the end. */
function segments(payload: Uint8Array): Array<{ type: number; data: Uint8Array }> {
  const out: Array<{ type: number; data: Uint8Array }> = [];
  let at = 0;
  while (at + 3 <= payload.length) {
    const size = (payload[at + 1] << 8) | payload[at + 2];
    if (at + 3 + size > payload.length) break;
    out.push({ type: payload[at], data: payload.subarray(at + 3, at + 3 + size) });
    at += 3 + size;
  }
  return out;
}

/**
 * An object's colour numbers, row by row. A byte that isn't 0 is one pixel of that colour. After a 0
 * comes a second byte: 0 ends the row; its top two bits say whether the run is long (0x40: six more
 * bits and a byte of length) and whether it has a colour (0x80: a byte follows, else colour 0).
 */
function runs(data: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height);
  let x = 0;
  let y = 0;
  let i = 0;
  while (i < data.length && y < height) {
    const b = data[i++];
    if (b !== 0) {
      if (x < width) out[y * width + x] = b;
      x++;
      continue;
    }
    if (i >= data.length) break;
    const flags = data[i++];
    if (flags === 0) {
      y++;
      x = 0;
      continue;
    }
    let length = flags & 0x3f;
    if (flags & 0x40) {
      if (i >= data.length) break;
      length = (length << 8) | data[i++];
    }
    let colour = 0;
    if (flags & 0x80) {
      if (i >= data.length) break;
      colour = data[i++];
    }
    if (colour !== 0) out.fill(colour, y * width + Math.min(x, width), y * width + Math.min(x + length, width));
    x += length;
  }
  return out;
}

/**
 * The pictures a display set shows, in reading order (top to bottom, then left to right), as dark
 * text on white: a subtitle's letters are its bright, solid pixels, its outline dark and the rest
 * clear, so a pixel is 255 less its brightness times how solid it is. None for a set that clears
 * the screen, changes only the palette, or is damaged.
 */
export function pgsPictures(payload: Uint8Array): Grey[] {
  const dark = new Uint8Array(256).fill(255);
  const objects = new Map<number, { width: number; height: number; parts: Uint8Array[] }>();
  let shown: Array<{ id: number; x: number; y: number }> = [];
  for (const { type, data } of segments(payload)) {
    if (type === SEGMENT.palette) {
      // Palette id and version, then five bytes a colour: number, brightness, two of colour, solidity.
      for (let k = 2; k + 5 <= data.length; k += 5) dark[data[k]] = 255 - Math.round((data[k + 1] * data[k + 4]) / 255);
    } else if (type === SEGMENT.object && data.length >= 4) {
      const id = (data[0] << 8) | data[1];
      // The first part (0x80) carries the data's length (3 bytes) and the picture's size.
      if (data[3] & 0x80 && data.length >= 11) objects.set(id, { width: (data[7] << 8) | data[8], height: (data[9] << 8) | data[10], parts: [data.subarray(11)] });
      else objects.get(id)?.parts.push(data.subarray(4));
    } else if (type === SEGMENT.composition && data.length >= 11) {
      // After the picture size, frame rate, number, state and palette (11 bytes): eight bytes an object, sixteen when cropped.
      shown = [];
      let at = 11;
      for (let n = 0; n < data[10] && at + 8 <= data.length; n++) {
        shown.push({ id: (data[at] << 8) | data[at + 1], x: (data[at + 4] << 8) | data[at + 5], y: (data[at + 6] << 8) | data[at + 7] });
        at += data[at + 3] & 0x80 ? 16 : 8;
      }
    }
  }
  const out: Array<{ x: number; y: number; grey: Grey }> = [];
  const seen = new Set<number>();
  for (const place of shown) {
    const object = objects.get(place.id);
    if (!object || seen.has(place.id) || out.length === MAX_OBJECTS) continue;
    seen.add(place.id);
    const { width, height } = object;
    if (!width || !height || width * height > MAX_OBJECT_PIXELS) continue;
    const coded = object.parts.length === 1 ? object.parts[0] : Buffer.concat(object.parts);
    const data = runs(coded, width, height);
    for (let i = 0; i < data.length; i++) data[i] = dark[data[i]];
    out.push({ x: place.x, y: place.y, grey: { width, height, data } });
  }
  // Two objects side by side are one row's two halves: left first. Otherwise top first.
  out.sort((a, b) => (Math.abs(a.y - b.y) < Math.min(a.grey.height, b.grey.height) / 2 ? a.x - b.x : a.y - b.y));
  return out.map((o) => o.grey);
}

/** A pixel darker than this is part of a letter. */
const INK = 128;
/** Rows of pixels without ink that part two rows of text. */
const ROW_GAP = 2;
/** White left around a cut-out row, in pixels. */
const ROW_PAD = 4;
/** A band of ink lower than this is a mark (a dot, a dash), part of the row beside it, not a row. */
const MIN_ROW = 8;
/** The rows of text read of one picture: a subtitle has one to three. */
const MAX_ROWS = 4;

/**
 * A picture's rows of text, top to bottom, each cut to its ink with a little white around it. Rows
 * part where ROW_GAP rows of pixels hold no ink; a band too low to be a row of letters (an accent
 * above a capital, a comma under the line) joins the row nearest to it.
 */
export function textRows(picture: Grey): Grey[] {
  const { width, height, data } = picture;
  const inked = new Uint8Array(height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[y * width + x] < INK) {
        inked[y] = 1;
        break;
      }
    }
  }
  let bands: Array<{ top: number; bottom: number }> = [];
  for (let y = 0; y < height; y++) {
    if (!inked[y]) continue;
    const last = bands[bands.length - 1];
    if (last && y - last.bottom <= ROW_GAP) last.bottom = y;
    else bands.push({ top: y, bottom: y });
  }
  // A low band joins its nearer neighbour, lowest bands first, until every band is a row's height.
  for (;;) {
    const low = bands.findIndex((b) => b.bottom - b.top + 1 < MIN_ROW);
    if (low < 0 || bands.length === 1) break;
    const above = bands[low - 1];
    const below = bands[low + 1];
    const up = above && (!below || bands[low].top - above.bottom <= below.top - bands[low].bottom);
    if (up) above.bottom = bands[low].bottom;
    else below.top = bands[low].top;
    bands = bands.filter((_, i) => i !== low);
  }
  const out: Grey[] = [];
  for (const band of bands.slice(0, MAX_ROWS)) {
    if (band.bottom - band.top + 1 < MIN_ROW) continue;
    let left = width;
    let right = -1;
    for (let y = band.top; y <= band.bottom; y++) {
      for (let x = 0; x < width; x++) {
        if (data[y * width + x] >= INK) continue;
        if (x < left) left = x;
        if (x > right) right = x;
      }
    }
    if (right < left) continue;
    const w = right - left + 1 + 2 * ROW_PAD;
    const h = band.bottom - band.top + 1 + 2 * ROW_PAD;
    const row = new Uint8Array(w * h).fill(255);
    for (let y = band.top; y <= band.bottom; y++) row.set(data.subarray(y * width + left, y * width + right + 1), (y - band.top + ROW_PAD) * w + ROW_PAD);
    out.push({ width: w, height: h, data: row });
  }
  return out;
}

/** The recogniser's input height, and the widest input given to it. */
export const INPUT_HEIGHT = 48;
const MAX_INPUT_WIDTH = 2400;

/**
 * A row as the recogniser takes it: scaled to INPUT_HEIGHT high at its own proportions (to
 * MAX_INPUT_WIDTH wide at most), three equal colour planes, each pixel from -1 (black) to 1 (white).
 */
export function recogniserInput(row: Grey): { data: Float32Array; width: number } {
  const width = Math.max(INPUT_HEIGHT / 2, Math.min(MAX_INPUT_WIDTH, Math.round((row.width * INPUT_HEIGHT) / row.height)));
  const plane = new Float32Array(width * INPUT_HEIGHT);
  const sx = row.width / width;
  const sy = row.height / INPUT_HEIGHT;
  for (let y = 0; y < INPUT_HEIGHT; y++) {
    // Each output pixel is the average of the source pixels it covers (the row is made smaller, as a
    // rule), or the nearest one when it covers less than a pixel.
    const y0 = Math.floor(y * sy);
    const y1 = Math.max(y0 + 1, Math.min(row.height, Math.ceil((y + 1) * sy)));
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor(x * sx);
      const x1 = Math.max(x0 + 1, Math.min(row.width, Math.ceil((x + 1) * sx)));
      let sum = 0;
      for (let v = y0; v < y1; v++) for (let u = x0; u < x1; u++) sum += row.data[v * row.width + u];
      plane[y * width + x] = sum / ((y1 - y0) * (x1 - x0)) / 127.5 - 1;
    }
  }
  const data = new Float32Array(3 * plane.length);
  data.set(plane);
  data.set(plane, plane.length);
  data.set(plane, 2 * plane.length);
  return { data, width };
}

/**
 * The text a recogniser's answer spells: at each step the likeliest character, repeats of one
 * character and the blank (number 0) between characters dropped. `characters` are the model's own, in
 * its order, from number 1. With it, how sure the reading is: the mean chance of the characters kept
 * (1 for none).
 */
export function spelled(chances: Float32Array, steps: number, classes: number, characters: string[]): { text: string; sure: number } {
  let text = "";
  let sum = 0;
  let kept = 0;
  let before = 0;
  for (let t = 0; t < steps; t++) {
    let best = 0;
    let chance = chances[t * classes];
    for (let c = 1; c < classes; c++) {
      if (chances[t * classes + c] > chance) {
        chance = chances[t * classes + c];
        best = c;
      }
    }
    if (best !== 0 && best !== before) {
      text += characters[best - 1] ?? "";
      sum += chance;
      kept++;
    }
    before = best;
  }
  return { text, sure: kept ? sum / kept : 1 };
}
