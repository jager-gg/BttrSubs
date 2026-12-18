/**
 * The fonts a signs track's songs are set in, sent inside the script (Settings.songFonts).
 *
 * A song set piece by piece is placed for its own font's letters. A release carries that font beside
 * its video. TsukiHime lists a file's fonts each as an attachment of its own; Anime Tosho keeps a
 * file's attachments in one archive, read by its list and then each small font's own bytes. The fonts
 * the script names are written into the script's [Fonts] section, which players that draw styled
 * subtitles with libass read. A style whose
 * font is sent keeps its pieces where the release put them; the others are laid out again as ever
 * (respace.ts).
 */
import { ANIMETOSHO_FEED } from "./animetosho.js";
import { cacheKey, readJsonCache, writeJsonCache } from "./cache.js";
import { packedFiles, SIGNATURE_BYTES, unpackFile } from "./sevenzip.js";
import { tsukihimeAttachment } from "./tsukihime.js";
import { FONTS } from "./srt.js";
import { count } from "./stats.js";

const STORAGE = "https://storage.animetosho.net/attachpk";
const HEADERS = { "user-agent": "BttrSubs" };
/** A font file larger than this isn't read: a Latin text face is tens of kilobytes, a face of thousands of characters megabytes. */
const FONT_MAX_BYTES = 600_000;
/** Fonts sent with one script, at most: a third more as written, beside signs of a megabyte or two, under what a download may weigh. */
const FONTS_MAX_BYTES = 1_000_000;
/** Font files read from one archive, at most. */
const FONTS_MAX_FILES = 24;
const TIMEOUT_MS = 15_000;
/** An archive's list is within this much of its end: a file's few attachments make one of hundreds of bytes. */
const ARCHIVE_END_BYTES = 16_384;
/** Font files asked for at once. */
const AT_ONCE = 4;
/** A font file read is kept this long: it never changes. */
const FONT_KEPT_S = 30 * 24 * 60 * 60;

const COMMON = new Set(Object.values(FONTS).map((f) => f.toLowerCase()));
const plain = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");

/** The fonts a script names that players don't have of their own: its styles' and its lines' (\fn), as written. */
export function fontsNamed(text: string): string[] {
  const names = new Set<string>();
  for (const m of text.matchAll(/^Style:\s*[^,]*,([^,]*),/gm)) names.add(m[1].trim().replace(/^@/, ""));
  for (const m of text.matchAll(/\\fn([^\\}]+)/g)) names.add(m[1].trim().replace(/^@/, ""));
  return [...names].filter((name) => name && !COMMON.has(name.toLowerCase()));
}

/** The names a TrueType or OpenType font goes by: its family, full and typographic family names. */
export function fontNames(font: Buffer): string[] {
  try {
    const tag = font.toString("latin1", 0, 4);
    if (tag !== "OTTO" && tag !== "true" && font.readUInt32BE(0) !== 0x00010000) return [];
    const tables = font.readUInt16BE(4);
    for (let t = 0; t < tables; t++) {
      const at = 12 + 16 * t;
      if (font.toString("latin1", at, at + 4) !== "name") continue;
      const table = font.readUInt32BE(at + 8);
      const records = font.readUInt16BE(table + 2);
      const strings = table + font.readUInt16BE(table + 4);
      const names = new Set<string>();
      for (let r = 0; r < records; r++) {
        const rec = table + 6 + 12 * r;
        const [platform, id, length, offset] = [font.readUInt16BE(rec), font.readUInt16BE(rec + 6), font.readUInt16BE(rec + 8), font.readUInt16BE(rec + 10)];
        if (id !== 1 && id !== 4 && id !== 16) continue;
        const bytes = font.subarray(strings + offset, strings + offset + length);
        // Windows and Unicode names are UTF-16, high byte first; Macintosh ones a byte a letter.
        const name = platform === 1 ? bytes.toString("latin1") : Buffer.from(bytes).swap16().toString("utf16le");
        if (name.trim()) names.add(name.trim());
      }
      return [...names];
    }
  } catch {}
  return [];
}

/** A font's bytes as a [Fonts] section holds them: three bytes as four characters from "!" up, 80 to a line. */
export function fontLines(name: string, font: Buffer): string[] {
  let text = "";
  for (let i = 0; i < font.length; i += 3) {
    const left = Math.min(3, font.length - i);
    const n = (font[i] << 16) | ((font[i + 1] ?? 0) << 8) | (font[i + 2] ?? 0);
    text += String.fromCharCode(...[n >> 18, (n >> 12) & 63, (n >> 6) & 63, n & 63].slice(0, left + 1).map((six) => six + 33));
  }
  return [`fontname: ${name.replace(/[^\w.-]+/g, "_")}`, ...(text.match(/.{1,80}/g) ?? [])];
}

export interface SongFonts {
  /** The [Fonts] section's lines. */
  lines: string[];
  /** The fonts sent, by the names the script calls them. */
  names: string[];
}

/** A font file that may be one a script names: what it is kept under once read, and how it is read. */
export interface FontFile {
  name: string;
  /** What names the same file wherever it is listed: read once, it is kept under this. */
  key: unknown;
  /** Its size where its list says it. */
  size?: number;
  read: () => Promise<Buffer>;
}

/** A font file once read: the names inside it and its lines as a script carries them. */
interface KeptFont {
  names: string[];
  bytes: number;
  lines: string[];
}

/**
 * Of the fonts `wanted` (as a script names them), the ones among `files` that are small enough to
 * send: the files whose names look like a wanted font's first, a few at a time, until every wanted
 * font is found or the limits are reached. A file read once is kept (a release's episodes share
 * their fonts). `whole` is false when a file couldn't be read while a wanted font was still missing.
 */
export async function fontsAmong(files: FontFile[], wanted: string[]): Promise<SongFonts & { whole: boolean }> {
  const want = new Map(wanted.map((name) => [name.toLowerCase(), name]));
  const looks = (file: FontFile) => {
    const base = plain(file.name.replace(/^.*\//, "").replace(/\.[^.]+$/, ""));
    return [...want.keys()].some((name) => base.includes(plain(name)) || plain(name).includes(base)) ? 0 : 1;
  };
  const fonts = files.filter((f) => /\.(ttf|otf)$/i.test(f.name) && (f.size ?? 0) <= FONT_MAX_BYTES).sort((a, b) => looks(a) - looks(b)).slice(0, FONTS_MAX_FILES);
  const out = { lines: [] as string[], names: [] as string[], whole: true };
  let total = 0;
  for (let from = 0; from < fonts.length && out.names.length < want.size; from += AT_ONCE) {
    const batch = fonts.slice(from, from + AT_ONCE);
    const got = await Promise.all(
      batch.map(async (file): Promise<KeptFont | undefined> => {
        const key = cacheKey({ kind: "font", file: file.key });
        const kept = await readJsonCache<KeptFont>("results", key);
        if (kept) return kept;
        try {
          const font = await file.read();
          // One too large to send is kept by its names alone, so it isn't read again.
          const read: KeptFont = { names: fontNames(font), bytes: font.length, lines: font.length <= FONT_MAX_BYTES ? fontLines(file.name.replace(/^.*\//, ""), font) : [] };
          await writeJsonCache("results", key, read, FONT_KEPT_S);
          return read;
        } catch (error) {
          // One larger than is ever sent is an answer too: kept, so it isn't asked for again.
          if (!(error instanceof Error) || !/too large|unpacks to more/.test(error.message)) return undefined;
          const large: KeptFont = { names: [], bytes: FONT_MAX_BYTES + 1, lines: [] };
          await writeJsonCache("results", key, large, FONT_KEPT_S);
          return large;
        }
      })
    );
    for (const font of got) {
      if (!font) {
        out.whole = false;
        continue;
      }
      const named = [...new Set(font.names.map((name) => want.get(name.toLowerCase())))].filter((name): name is string => name !== undefined && !out.names.includes(name));
      if (!named.length || !font.lines.length || total + font.bytes > FONTS_MAX_BYTES) continue;
      total += font.bytes;
      out.names.push(...named);
      out.lines.push(...font.lines);
    }
  }
  if (out.names.length >= want.size) out.whole = true;
  return out;
}

/**
 * Where a signs track's fonts are: its release file on Anime Tosho (by the file's id there, or its
 * name in the release), whose attachments are one archive; or the file's fonts as TsukiHime lists
 * them, each an attachment of its own.
 */
export type FontsPack = { release: number; file?: number; name: string } | { tsukihime: Array<{ id: number; name: string; tosho: boolean }> };

/** A release's files on Anime Tosho by name, asked once per release. */
async function toshoFileId(release: number, name: string): Promise<number | undefined> {
  const key = cacheKey({ kind: "animetosho-file-ids", release });
  let ids = await readJsonCache<Record<string, number>>("results", key);
  if (!ids) {
    const response = await fetch(`${ANIMETOSHO_FEED}?${new URLSearchParams({ show: "torrent", id: String(release) })}`, { headers: { ...HEADERS, accept: "application/json" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const body = (await response.json()) as { files?: Array<{ id?: number; filename?: string }> };
    ids = Object.fromEntries((body.files ?? []).flatMap((f) => (typeof f.id === "number" && f.filename ? [[f.filename.split("/").pop() as string, f.id]] : [])));
    await writeJsonCache("results", key, ids, FONT_KEPT_S);
  }
  return ids[name];
}

/**
 * The fonts `wanted` from where a signs track's fonts are. Undefined when they couldn't be looked for
 * (a list or a file not answered), so the look is made again another time; none found is an answer.
 * Nothing is thrown: a script without its fonts is laid out as ever.
 */
export async function packFonts(pack: FontsPack, wanted: string[]): Promise<SongFonts | undefined> {
  if (!wanted.length) return { lines: [], names: [] };
  try {
    let files: FontFile[];
    if ("tsukihime" in pack) {
      files = pack.tsukihime.map((font) => ({ name: font.name, key: { tsukihime: font.id, tosho: font.tosho }, read: () => tsukihimeAttachment(font.id, font.tosho, FONT_MAX_BYTES) }));
    } else {
      const id = pack.file ?? (await toshoFileId(pack.release, pack.name));
      if (!id) return { lines: [], names: [] };
      const url = `${STORAGE}/${id}/attachments.7z`;
      const ranged = async (range: string) => {
        count("api.animetoshoFonts");
        const response = await fetch(url, { headers: { ...HEADERS, range: `bytes=${range}` }, signal: AbortSignal.timeout(TIMEOUT_MS) });
        // The whole archive in answer to a range is megabytes this never asked for.
        if (response.status !== 206) throw new Error(`HTTP ${response.status}`);
        return { bytes: Buffer.from(await response.arrayBuffer()), total: Number(/\/(\d+)\s*$/.exec(response.headers.get("content-range") ?? "")?.[1] ?? 0) };
      };
      // The archive's two ends at once: its list is at its end, and each answer takes seconds.
      const [start, end] = await Promise.all([ranged(`0-${SIGNATURE_BYTES - 1}`), ranged(`-${ARCHIVE_END_BYTES}`)]);
      const endAt = end.total - end.bytes.length;
      const read = async (offset: number, length: number) => {
        if (offset + length <= start.bytes.length) return start.bytes.subarray(offset, offset + length);
        if (end.total && offset >= endAt && offset + length <= end.total) return end.bytes.subarray(offset - endAt, offset - endAt + length);
        return (await ranged(`${offset}-${offset + length - 1}`)).bytes;
      };
      const packed = await packedFiles(read);
      // The same font file in every episode's archive: kept by its release, name and size.
      files = packed.map((file) => ({ name: file.name, size: file.size, key: { release: pack.release, name: file.name, size: file.size }, read: async () => unpackFile(file, await read(file.offset, file.packed)) }));
    }
    const got = await fontsAmong(files, wanted);
    return got.names.length || got.whole ? { lines: got.lines, names: got.names } : undefined;
  } catch {
    return undefined;
  }
}
