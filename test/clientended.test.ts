/**
 * The HTTP client's own check failing as a socket ends (net.ts clientEndedPaused): told apart from
 * every other uncaught error, which still stops the server.
 */
import assert from "node:assert";
import { describe, expect, it } from "vitest";
import { clientEndedPaused } from "../src/net.js";

describe("an uncaught error from the HTTP client's parser", () => {
  const failed = (stack: string) => {
    let error: Error | undefined;
    try {
      assert(false);
    } catch (e) {
      error = e as Error;
    }
    error!.stack = stack;
    return error;
  };

  it("is the client's own check on a socket that ended while reading was stopped", () => {
    expect(clientEndedPaused(failed("AssertionError [ERR_ASSERTION]: The expression evaluated to a falsy value:\n\n  assert(!this.paused)\n\n    at Parser.finish (node:internal/deps/undici/undici:6229:9)\n    at Socket.<anonymous> (node:internal/deps/undici/undici:6563:36)"))).toBe(true);
  });

  it("isn't any other failed check, nor any other error", () => {
    expect(clientEndedPaused(failed("AssertionError [ERR_ASSERTION]: wrong\n    at somewhere (file:///app/dist/sync.js:10:5)"))).toBe(false);
    expect(clientEndedPaused(new Error("at Parser.finish (node:internal/deps/undici/undici:1:1)"))).toBe(false);
    expect(clientEndedPaused("Parser.finish undici")).toBe(false);
    expect(clientEndedPaused(undefined)).toBe(false);
  });
});
