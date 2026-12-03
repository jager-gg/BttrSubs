/**
 * The line recogniser's thread (see readRows in pictureText.ts): reads the rows of text it is sent,
 * one job after another, and sends back each row's words.
 */
import { parentPort } from "node:worker_threads";
import { rowsHere } from "./pictureText.js";
import type { Grey } from "./pictures.js";

let queue: Promise<unknown> = Promise.resolve();

parentPort?.on("message", (m: { id: number; script: string; rows: Grey[] }) => {
  queue = queue.then(() =>
    rowsHere(m.script, m.rows).then(
      (rows) => parentPort?.postMessage({ id: m.id, rows }),
      (error: unknown) => parentPort?.postMessage({ id: m.id, error: error instanceof Error ? error.message : String(error) })
    )
  );
});
