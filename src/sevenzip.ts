/**
 * Single files out of a 7z archive read by byte ranges: its list of files from its end, then the bytes
 * of the ones wanted, so an archive's large files are never fetched for its small ones.
 *
 * Read: archives whose files are each packed on their own (not solid) with LZMA2 or stored as they
 * are, and whose list is plain, deflated or LZMA2-packed. Anything else gives no files.
 */
import { crc32, inflateRawSync } from "node:zlib";
import xz from "xz-decompress";

const { XzReadableStream } = xz;

/** A file in the archive: where its packed bytes are, and how they unpack. */
export interface PackedFile {
  name: string;
  /** From the archive's first byte. */
  offset: number;
  packed: number;
  size: number;
  method: "lzma2" | "copy";
  /** LZMA2's dictionary size, as its one property byte. */
  props: number;
}

/** The archive's first bytes hold where its list is: this many are read first. */
export const SIGNATURE_BYTES = 32;
const SIGNATURE = Buffer.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]);
/** A list larger than this is not an archive of a file's few attachments. */
const MAX_LIST_BYTES = 4_000_000;

const ID = { end: 0, header: 1, mainStreams: 4, files: 5, packInfo: 6, unpackInfo: 7, subStreams: 8, size: 9, crc: 10, folder: 11, unpackSize: 12, numUnpack: 13, emptyStream: 14, names: 17, encodedHeader: 23 };
const METHOD: Record<string, "lzma2" | "copy" | "deflate"> = { "21": "lzma2", "00": "copy", "040108": "deflate" };

class Reader {
  at = 0;
  constructor(readonly buf: Buffer) {}
  byte(): number {
    if (this.at >= this.buf.length) throw new Error("the list ends early");
    return this.buf[this.at++];
  }
  /** 7z's number: the first byte's leading ones say how many more bytes follow, low byte first. */
  number(): number {
    const first = this.byte();
    let mask = 0x80;
    let value = 0;
    for (let i = 0; i < 8; i++) {
      if (!(first & mask)) return value + (first & (mask - 1)) * 2 ** (8 * i);
      value += this.byte() * 2 ** (8 * i);
      mask >>= 1;
    }
    return value;
  }
  skip(bytes: number): void {
    this.at += bytes;
    if (this.at > this.buf.length) throw new Error("the list ends early");
  }
  /** `count` flags, the first in a byte's highest bit. */
  bits(count: number): boolean[] {
    const out: boolean[] = [];
    let byte = 0;
    for (let i = 0; i < count; i++) {
      if (i % 8 === 0) byte = this.byte();
      out.push(Boolean(byte & (0x80 >> (i % 8))));
    }
    return out;
  }
  /** Checksums for `count` streams: read past. Returns which streams have one. */
  digests(count: number): boolean[] {
    const defined = this.byte() ? Array.from({ length: count }, () => true) : this.bits(count);
    this.skip(4 * defined.filter(Boolean).length);
    return defined;
  }
}

interface Folder {
  method?: "lzma2" | "copy" | "deflate";
  props: number;
  size: number;
  streams: number;
  checked: boolean;
}

interface Streams {
  packPos: number;
  packSizes: number[];
  folders: Folder[];
}

/** Where the packed streams are and how each folder of them unpacks. */
function streamsInfo(r: Reader): Streams {
  const out: Streams = { packPos: 0, packSizes: [], folders: [] };
  for (;;) {
    const id = r.byte();
    if (id === ID.end) return out;
    if (id === ID.packInfo) {
      out.packPos = r.number();
      const count = r.number();
      for (let part = r.byte(); part !== ID.end; part = r.byte()) {
        if (part === ID.size) out.packSizes = Array.from({ length: count }, () => r.number());
        else if (part === ID.crc) r.digests(count);
        else throw new Error("an unknown part of the list");
      }
    } else if (id === ID.unpackInfo) {
      if (r.byte() !== ID.folder) throw new Error("no folders in the list");
      const count = r.number();
      if (r.byte() !== 0) throw new Error("folders kept outside the list");
      const outs: number[] = [];
      for (let f = 0; f < count; f++) {
        const coders = r.number();
        const folder: Folder = { props: 0, size: 0, streams: 1, checked: false };
        let outStreams = 0;
        for (let c = 0; c < coders; c++) {
          const flags = r.byte();
          const codec = r.buf.subarray(r.at, r.at + (flags & 0x0f)).toString("hex");
          r.skip(flags & 0x0f);
          if (flags & 0x10) {
            r.number();
            outStreams += r.number();
          } else outStreams++;
          if (flags & 0x20) {
            const size = r.number();
            if (size === 1) folder.props = r.buf[r.at];
            r.skip(size);
          }
          // One simple coder is a file packed on its own; more is a chain this doesn't read.
          folder.method = coders === 1 && !(flags & 0x10) ? METHOD[codec] : undefined;
        }
        for (let pair = 0; pair < outStreams - 1; pair++) {
          r.number();
          r.number();
        }
        outs.push(outStreams);
        out.folders.push(folder);
      }
      for (let part = r.byte(); part !== ID.end; part = r.byte()) {
        if (part === ID.unpackSize) {
          out.folders.forEach((folder, f) => {
            for (let s = 0; s < outs[f]; s++) folder.size = r.number();
          });
        } else if (part === ID.crc) r.digests(count).forEach((has, f) => (out.folders[f].checked = has));
        else throw new Error("an unknown part of the list");
      }
    } else if (id === ID.subStreams) {
      for (let part = r.byte(); part !== ID.end; part = r.byte()) {
        if (part === ID.numUnpack) for (const folder of out.folders) folder.streams = r.number();
        else if (part === ID.size) for (const folder of out.folders) for (let s = 1; s < folder.streams; s++) r.number();
        else if (part === ID.crc) r.digests(out.folders.reduce((sum, f) => sum + (f.streams === 1 && f.checked ? 0 : f.streams), 0));
        else throw new Error("an unknown part of the list");
      }
    } else throw new Error("an unknown part of the list");
  }
}

/** An LZMA2 stream as an .xz file of one block with no check, which the xz reader takes. */
function asXz(data: Buffer, props: number, size: number): Buffer {
  const varint = (n: number) => {
    const out: number[] = [];
    for (; n >= 0x80; n = Math.floor(n / 128)) out.push((n % 128) | 0x80);
    out.push(n);
    return out;
  };
  const sum = (bytes: Buffer) => {
    const out = Buffer.alloc(4);
    out.writeUInt32LE(crc32(bytes));
    return out;
  };
  const flags = Buffer.from([0, 0]);
  const blockHead = Buffer.from([2, 0, 0x21, 1, props, 0, 0, 0]);
  const block = Buffer.concat([blockHead, sum(blockHead), data, Buffer.alloc((4 - (data.length % 4)) % 4)]);
  const records = Buffer.from([0, 1, ...varint(12 + data.length), ...varint(size)]);
  const index = Buffer.concat([records, Buffer.alloc((4 - (records.length % 4)) % 4)]);
  const back = Buffer.alloc(6);
  back.writeUInt32LE((index.length + 4) / 4 - 1);
  return Buffer.concat([Buffer.from([0xfd, 0x37, 0x7a, 0x58, 0x5a, 0]), flags, sum(flags), block, index, sum(index), sum(back), back, Buffer.from("YZ")]);
}

/** A stream's packed bytes unpacked: at most `size` bytes come out of it. */
async function unpacked(data: Buffer, method: "lzma2" | "copy" | "deflate", props: number, size: number): Promise<Buffer> {
  if (method === "copy") return data;
  if (method === "deflate") return inflateRawSync(data, { maxOutputLength: Math.max(size, 1) });
  const reader = new XzReadableStream(new Blob([new Uint8Array(asXz(data, props, size))]).stream()).getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > size) {
      await reader.cancel().catch(() => undefined);
      throw new Error("a file unpacks to more than the archive says");
    }
    parts.push(value);
  }
  return Buffer.concat(parts);
}

/**
 * The archive's files that hold bytes and can be read one by one, through `read(offset, length)` of
 * the archive's bytes; none when the archive is of a kind this doesn't read.
 */
export async function packedFiles(read: (offset: number, length: number) => Promise<Buffer>): Promise<PackedFile[]> {
  const head = await read(0, SIGNATURE_BYTES);
  if (head.length < SIGNATURE_BYTES || !head.subarray(0, 6).equals(SIGNATURE)) return [];
  const listAt = SIGNATURE_BYTES + Number(head.readBigUInt64LE(12));
  const listSize = Number(head.readBigUInt64LE(20));
  if (!listSize || listSize > MAX_LIST_BYTES) return [];
  try {
    let list = await read(listAt, listSize);
    if (list[0] === ID.encodedHeader) {
      const r = new Reader(list);
      r.byte();
      const packed = streamsInfo(r);
      const folder = packed.folders[0];
      if (packed.folders.length !== 1 || !folder.method || !packed.packSizes.length || folder.size > MAX_LIST_BYTES) return [];
      list = await unpacked(await read(SIGNATURE_BYTES + packed.packPos, packed.packSizes[0]), folder.method, folder.props, folder.size);
    }
    const r = new Reader(list);
    if (r.byte() !== ID.header) return [];
    let streams: Streams | undefined;
    let names: string[] = [];
    let empty: boolean[] = [];
    for (let id = r.byte(); id !== ID.end; id = r.byte()) {
      if (id === ID.mainStreams) streams = streamsInfo(r);
      else if (id === ID.files) {
        const count = r.number();
        for (let type = r.byte(); type !== ID.end; type = r.byte()) {
          const size = r.number();
          const next = r.at + size;
          if (type === ID.emptyStream) empty = r.bits(count);
          else if (type === ID.names && r.byte() === 0) names = r.buf.subarray(r.at, next).toString("utf16le").split("\0").slice(0, count);
          r.at = next;
        }
      } else return [];
    }
    if (!streams || streams.folders.some((f) => f.streams !== 1) || streams.packSizes.length !== streams.folders.length) return [];
    const out: PackedFile[] = [];
    let offset = SIGNATURE_BYTES + streams.packPos;
    let folder = 0;
    names.forEach((name, i) => {
      if (empty[i]) return;
      const f = streams.folders[folder];
      const packed = streams.packSizes[folder++];
      if (f && (f.method === "lzma2" || f.method === "copy")) out.push({ name: name.replace(/\\/g, "/"), offset, packed, size: f.size, method: f.method, props: f.props });
      offset += packed ?? 0;
    });
    return out;
  } catch {
    return [];
  }
}

/** One file's bytes, from its packed bytes as the archive holds them. */
export function unpackFile(file: PackedFile, packed: Buffer): Promise<Buffer> {
  return unpacked(packed, file.method, file.props, file.size);
}
