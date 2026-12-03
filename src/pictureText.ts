/**
 * Picture subtitles read as text: a line recogniser run by ONNX Runtime on its own thread, and a
 * picture track's lines read from the file one block at a time.
 *
 * The recogniser is PP-OCRv5's mobile line recognition model for Latin scripts (PaddleOCR,
 * Apache-2.0; assets/ocr/latin.onnx with its characters in assets/ocr/latin.txt). A recogniser reads
 * a script, not a language: a track in a language written in another script has no words here.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { Worker } from "node:worker_threads";
import * as ort from "onnxruntime-node";
import { blockIn, CLUSTER_HEAD_MIN, parsePlaces, range, readCues, readHead, unpacked, type BlockPlace, type MkvTrack } from "./mkv.js";
import { INPUT_HEIGHT, pgsPictures, recogniserInput, spelled, textRows, type Grey } from "./pictures.js";

// As in vad.ts: the library's usage reporting is off unless set otherwise, before its first session.
process.env.ORT_DISABLE_TELEMETRY ??= "1";

/** Languages written in the Latin script, as tracks tag them (ISO 639-1 and both 639-2 forms). */
const LATIN = new Set(
  ("en eng fr fre fra de ger deu es spa it ita pt por nl dut nld sv swe no nor nb nob nn nno da dan fi fin pl pol cs cze ces sk slo slk hu hun ro rum ron " +
    "hr hrv sl slv bs bos et est lv lav lt lit tr tur id ind ms may msa ca cat gl glg eu baq eus is ice isl ga gle sq alb sqi af afr sw swa tl tgl fil la lat cy wel cym vi vie").split(" ")
);

/** The recogniser a language's script has: "latin", or undefined when there is none for it. */
export function scriptOf(language: string): "latin" | undefined {
  return LATIN.has(language.toLowerCase().split(/[-_]/)[0]) ? "latin" : undefined;
}

/** One row of text read: its words and how sure the reading is, 0 to 1. */
export interface RowText {
  text: string;
  sure: number;
}

const sessions = new Map<string, Promise<{ session: ort.InferenceSession; characters: string[] }>>();

function model(script: string): Promise<{ session: ort.InferenceSession; characters: string[] }> {
  let loading = sessions.get(script);
  if (!loading) {
    const dir = path.join(process.cwd(), "assets", "ocr");
    loading = Promise.all([readFile(path.join(dir, `${script}.onnx`)), readFile(path.join(dir, `${script}.txt`), "utf8")]).then(async ([bytes, list]) => ({
      session: await ort.InferenceSession.create(bytes, { intraOpNumThreads: 1, interOpNumThreads: 1, logSeverityLevel: 3 }),
      // The model's characters, one a line, numbered from 1; the last number is the space.
      characters: [...list.replace(/\r/g, "").replace(/\n$/, "").split("\n"), " "]
    }));
    sessions.set(script, loading);
    loading.catch(() => sessions.delete(script));
  }
  return loading;
}

/** Rows read on this thread, one after another (the worker's own work; see readRows). */
export async function rowsHere(script: string, rows: Grey[]): Promise<RowText[]> {
  const { session, characters } = await model(script);
  const out: RowText[] = [];
  for (const row of rows) {
    const input = recogniserInput(row);
    const result = await session.run({ [session.inputNames[0]]: new ort.Tensor("float32", input.data, [1, 3, INPUT_HEIGHT, input.width]) });
    const answer = result[session.outputNames[0]];
    out.push(spelled(answer.data as Float32Array, answer.dims[1], answer.dims[2], characters));
    // A run holds its thread: other messages are let in between rows.
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  return out;
}

// ---------- the worker thread ----------

let handle: Worker | undefined;
let failed = false;
const pending = new Map<number, { resolve: (rows: RowText[]) => void; reject: (error: Error) => void }>();
let next = 0;

function worker(): Worker | undefined {
  if (handle || failed) return handle;
  const fromSources = import.meta.url.endsWith(".ts");
  try {
    handle = new Worker(new URL(fromSources ? "./picture-worker.ts" : "./picture-worker.js", import.meta.url), { execArgv: fromSources ? ["--import", "tsx"] : [] });
  } catch {
    failed = true;
    return undefined;
  }
  const started = handle;
  started.unref();
  const failAll = (error: Error) => {
    for (const job of pending.values()) job.reject(error);
    pending.clear();
    if (handle === started) handle = undefined;
  };
  started.on("message", (m: { id: number; rows?: RowText[]; error?: string }) => {
    const job = pending.get(m.id);
    if (!job) return;
    pending.delete(m.id);
    if (pending.size === 0) started.unref();
    if (m.rows) job.resolve(m.rows);
    else job.reject(new Error(m.error ?? "the line recogniser failed"));
  });
  started.on("error", (error: unknown) => failAll(error instanceof Error ? error : new Error(String(error))));
  started.on("exit", () => failAll(new Error("the line recogniser's thread stopped")));
  return started;
}

/**
 * Rows of text read by the script's recogniser, on its own thread so the thread that answers lists
 * and downloads never waits on the model (a row takes about 150 ms of one core). Read on this thread
 * when no worker can be started.
 */
export function readRows(script: string, rows: Grey[]): Promise<RowText[]> {
  if (!rows.length) return Promise.resolve([]);
  if (standIn) return standIn(script, rows);
  const thread = worker();
  if (!thread) return rowsHere(script, rows);
  return new Promise<RowText[]>((resolve, reject) => {
    const id = next++;
    pending.set(id, { resolve, reject });
    thread.ref();
    const copies = rows.map((row) => ({ width: row.width, height: row.height, data: new Uint8Array(row.data) }));
    thread.postMessage({ id, script, rows: copies }, copies.map((row) => row.data.buffer as ArrayBuffer));
  });
}

let standIn: ((script: string, rows: Grey[]) => Promise<RowText[]>) | undefined;

/** For tests: rows are read by this in the recogniser's place (none: by the recogniser again). */
export function readRowsWith(reader?: (script: string, rows: Grey[]) => Promise<RowText[]>): void {
  standIn = reader;
}

// ---------- a track's lines from the file ----------

/** A picture track's place in a file: what a reader needs to fetch its blocks. */
export interface PictureTrack {
  track: MkvTrack;
  places: BlockPlace[];
  /** Bytes read to find them (the header and the index). */
  bytesRead: number;
}

/**
 * Every PGS track of the Matroska file at url with where its blocks are, from the header and the
 * index. Undefined when the file isn't Matroska or has no index; a track whose index entries don't
 * say where in their cluster the block is has no places.
 */
export async function pictureTracks(url: string, timeoutMs = 20000): Promise<PictureTrack[] | undefined> {
  const head = await readHead(url, timeoutMs);
  if (!head || head.cuesAt === undefined) return undefined;
  const tracks = head.tracks.filter((t) => t.type === "subtitle" && t.codec === "S_HDMV/PGS");
  if (!tracks.length) return [];
  const index = await readCues(url, head.cuesAt, timeoutMs, head.cuesEnd);
  if (!index) return undefined;
  return tracks.map((track) => ({
    track,
    places: parsePlaces(index.cues, head.scaleNs, track.number, head.segmentStart).filter((p) => p.inCluster !== undefined),
    bytesRead: head.bytesRead + index.bytesRead
  }));
}

/** The first read of a block: most display sets that only clear the screen, and the start of the others. */
const FIRST_READ = 2048;
/** The largest block read: a set of two full-width rows of text runs to about 60 KB. */
const MAX_BLOCK = 256 * 1024;
/** The most a packed block may unpack to. */
const MAX_UNPACKED = 4 * 1024 * 1024;

/**
 * One block of a picture track: its display set, from two reads at most (FIRST_READ bytes, then the
 * rest when it is longer). Undefined when no block of the track is found there, it is larger than
 * MAX_BLOCK, or the file ends first. A refused read throws, as any read of the file does.
 * `spent` counts the requests made and the bytes read.
 */
export async function readBlock(url: string, track: MkvTrack, place: BlockPlace, timeoutMs: number, spent?: { requests: number; bytes: number }): Promise<Uint8Array | undefined> {
  if (place.inCluster === undefined) return undefined;
  const at = place.cluster + place.inCluster + CLUSTER_HEAD_MIN;
  const count = (bytes: Uint8Array) => {
    if (spent) (spent.requests++, (spent.bytes += bytes.length));
    return bytes;
  };
  let buf = count(await range(url, at, FIRST_READ, timeoutMs));
  const block = blockIn(buf, track.number);
  if (!block || block.to - block.from > MAX_BLOCK) return undefined;
  if (block.to > buf.length) {
    const rest = count(await range(url, at + buf.length, block.to - buf.length, timeoutMs));
    if (buf.length + rest.length < block.to) return undefined;
    const whole = new Uint8Array(block.to);
    whole.set(buf);
    whole.set(rest, buf.length);
    buf = whole;
  }
  return unpacked(buf.subarray(block.from, block.to), track, MAX_UNPACKED);
}

/** A line of a picture track read as text. */
export interface PictureLine {
  start: number;
  /** One entry a row of text, top to bottom. */
  rows: RowText[];
}

/**
 * The lines of a picture track at `places`, read `atOnce` blocks at a time and recognised as they
 * come: each place whose block shows a picture gives a line (a block that clears the screen gives
 * none). `onLine` is told of each line as it is read, in no set order. Stops, throwing, at a
 * refused read or when `signal` is aborted.
 */
export async function readPictureLines(
  url: string,
  track: MkvTrack,
  places: BlockPlace[],
  script: string,
  options: { atOnce?: number; timeoutMs?: number; signal?: AbortSignal; spent?: { requests: number; bytes: number }; onLine?: (line: PictureLine) => void } = {}
): Promise<PictureLine[]> {
  const { atOnce = 4, timeoutMs = 20000, signal, spent, onLine } = options;
  const out: PictureLine[] = [];
  let at = 0;
  const one = async (): Promise<void> => {
    while (at < places.length) {
      signal?.throwIfAborted();
      const place = places[at++];
      const payload = await readBlock(url, track, place, timeoutMs, spent);
      if (!payload) continue;
      const rows = pgsPictures(payload).flatMap(textRows);
      if (!rows.length) continue;
      const line = { start: place.start, rows: await readRows(script, rows) };
      out.push(line);
      onLine?.(line);
    }
  };
  await Promise.all(Array.from({ length: Math.min(atOnce, places.length) }, one));
  return out.sort((a, b) => a.start - b.start);
}
