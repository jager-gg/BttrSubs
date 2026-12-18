/**
 * A read of the playing file (src/reads.ts fetchFile) from a host that ends each response by closing
 * its connection, taken by a reader that is behind what has arrived: every byte comes, and nothing
 * fails outside the read.
 */
import { createServer, type AddressInfo, type Server } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fetchFile } from "../src/reads.js";

let server: Server;
let base = "";
let failed: unknown;
const note = (error: unknown) => (failed = error);
beforeAll(async () => {
  // "/<bytes>": that many bytes, the connection closed after them. "/gone": a redirect. "/cut/<bytes>": half of them, then the close.
  server = createServer((socket) => {
    socket.on("error", () => undefined);
    socket.once("data", (asked) => {
      const path = /^GET (\S+)/.exec(asked.toString("latin1"))?.[1] ?? "";
      if (path === "/gone") return socket.end("HTTP/1.1 302 Found\r\nLocation: /1000\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
      const size = Number(path.split("/").pop());
      const body = Buffer.alloc(path.startsWith("/cut/") ? size / 2 : size, 65);
      socket.end(Buffer.concat([Buffer.from(`HTTP/1.1 206 Partial Content\r\nContent-Length: ${size}\r\nConnection: close\r\n\r\n`), body]));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.on("uncaughtException", note);
});
afterAll(() => {
  process.off("uncaughtException", note);
  server.close();
});

const later = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("a file read from a host that closes the connection after each response", () => {
  it("gives every byte to a reader that starts late and reads slowly, at each size", async () => {
    const sizes = [70_000, 100_000, 131_072, 150_000, 400_000, 800_000, 2_000_000];
    const got = await Promise.all(
      sizes.map(async (size) => {
        const response = await fetchFile(`${base}/${size}`, { headers: { Range: `bytes=0-${size - 1}` } });
        expect(response.status).toBe(206);
        const reader = response.body!.getReader();
        await later(300);
        let bytes = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          bytes += value.length;
          await later(20);
        }
        return bytes;
      })
    );
    await later(100);
    expect(got).toEqual(sizes);
    expect(failed).toBeUndefined();
  }, 30000);

  it("follows a redirect, gives the answer's headers, and stops a read its caller stops", async () => {
    const response = await fetchFile(`${base}/gone`, { headers: { Range: "bytes=0-999" } });
    expect(response.status).toBe(206);
    expect(response.headers.get("content-length")).toBe("1000");
    expect((await response.arrayBuffer()).byteLength).toBe(1000);
    const hop = await fetchFile(`${base}/gone`, { headers: { Range: "bytes=0-0" }, redirect: "manual" });
    expect(hop.status).toBe(302);
    expect(hop.headers.get("location")).toBe("/1000");
    await hop.body?.cancel();
    const controller = new AbortController();
    const long = await fetchFile(`${base}/2000000`, { headers: { Range: "bytes=0-1999999" }, signal: controller.signal });
    const reader = long.body!.getReader();
    await reader.read();
    controller.abort();
    await expect(
      (async () => {
        for (;;) if ((await reader.read()).done) break;
      })()
    ).rejects.toBeDefined();
    await expect(fetchFile(`${base}/1000`, { headers: {}, signal: AbortSignal.abort() })).rejects.toBeDefined();
    expect(failed).toBeUndefined();
  }, 30000);

  it("fails the read alone when the host closes before the bytes it announced", async () => {
    const response = await fetchFile(`${base}/cut/200000`, { headers: { Range: "bytes=0-199999" } });
    await expect(response.arrayBuffer()).rejects.toBeDefined();
    await later(100);
    expect(failed).toBeUndefined();
  }, 30000);
});
