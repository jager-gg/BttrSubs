/**
 * A run of windows read at a shift none of them measured (src/sync.ts ownFitsEarned): it takes one of
 * its windows' own first fits where the file's line starts meet the captions clearly better there,
 * and keeps what it was read at otherwise.
 */
import { describe, expect, it } from "vitest";
import { ownFitsEarned, type Anchor, type Cue } from "../src/sync.js";

/** A dialogue's line starts, irregular like real speech (a seeded random walk). */
function dialogue(seed: number, until = 20 * 60000): Cue[] {
  let s = seed;
  const random = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out: Cue[] = [];
  for (let t = 5000; t < until - 5000; ) {
    const length = 900 + Math.round(random() * 2600);
    out.push({ start: t, end: t + length });
    t += length + 150 + Math.round(random() * (random() < 0.15 ? 6000 : 1500));
  }
  return out;
}

/** A translation of the file's lines: each `early(t)` ms earlier than the file's (moved by that much, it lands on them), a beat off. */
const translationOf = (lines: Cue[], early: (t: number) => number): Cue[] =>
  lines.map((c, i) => ({ start: c.start - early(c.start) + ((i * 53) % 160) - 80, end: c.end - early(c.start) }));

const MINUTE = 60_000;
/** Minute-long windows: each read at `read`, its own first fit `first`. */
const windowsOf = (rows: Array<{ read: number; first: number }>) => ({
  anchors: rows.map((row, k) => ({ from: k * MINUTE, to: (k + 1) * MINUTE, offset: row.read }) as Anchor),
  windows: rows.map((row, k) => ({ from: k * MINUTE, to: (k + 1) * MINUTE, measured: { offset: row.first, score: 1, alternatives: [] } }))
});

describe("a run of windows read at a shift none of them measured", () => {
  const lines = dialogue(11);
  // The file runs 300 ms later than the subtitle for three minutes, then 2.3 s earlier.
  const captions = translationOf(lines, (t) => (t < 3 * MINUTE ? 300 : -2300));
  const rest = Array.from({ length: 17 }, () => ({ read: -2300, first: -2300 }));

  it("takes its windows' own fit where the file's line starts meet the captions clearly better there", () => {
    // The first three windows were read 13 s off, to agree with each other; the third measured 300 ms itself.
    const { anchors, windows } = windowsOf([{ read: -13_000, first: -13_400 }, { read: -13_000, first: 13_700 }, { read: -13_000, first: 300 }, ...rest]);
    const earned = ownFitsEarned(anchors, windows, captions, lines);
    expect(earned.slice(0, 3).every((a) => Math.abs(a.offset - 300) <= 200)).toBe(true);
    expect(earned.slice(3)).toEqual(anchors.slice(3));
  });

  it("keeps a run whose windows were read at their own fits, and one whose own fit meets no better", () => {
    const asMeasured = windowsOf([{ read: 300, first: 300 }, { read: 300, first: 300 }, { read: 300, first: 300 }, ...rest]);
    expect(ownFitsEarned(asMeasured.anchors, asMeasured.windows, captions, lines)).toBe(asMeasured.anchors);
    // Read right; a window's own first fit is elsewhere and meets by chance alone.
    const readRight = windowsOf([{ read: 300, first: 300 }, { read: 300, first: 9_000 }, { read: 300, first: 300 }, ...rest]);
    expect(ownFitsEarned(readRight.anchors, readRight.windows, captions, lines)).toBe(readRight.anchors);
  });

  it("keeps a run whose shift creeps from window to window: each window is judged at its own", () => {
    // Six minutes drifting from 1.0 s to 3.0 s, read as they drift; one window's first fit is the run's early value.
    const creeping = translationOf(lines, (t) => 1000 + Math.round((2000 * Math.min(t, 6 * MINUTE)) / (6 * MINUTE)));
    const rows = Array.from({ length: 20 }, (_, k) => ({ read: 1000 + Math.round((2000 * Math.min(k + 0.5, 6)) / 6), first: 1000 + Math.round((2000 * Math.min(k + 0.5, 6)) / 6) }));
    rows[5] = { read: rows[5].read, first: 1100 };
    const { anchors, windows } = windowsOf(rows);
    expect(ownFitsEarned(anchors, windows, creeping, lines)).toBe(anchors);
  });
});
