/**
 * The time two sets of lines fill together at every shift (overlapAtShifts): read off the pairs'
 * turns in one pass, it must be the very totals that measuring each shift by itself gives.
 */
import { describe, expect, it } from "vitest";
import { overlapAtShifts } from "../src/sync.js";

type Line = { start: number; end: number };

/** Lines that don't overlap one another, sorted, from a seed. */
function lines(seed: number, count: number, from: number, gap: number, length: number): Line[] {
  let state = seed;
  const next = () => ((state = (state * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const out: Line[] = [];
  let at = from;
  for (let i = 0; i < count; i++) {
    at += Math.round(next() * gap);
    const end = at + 1 + Math.round(next() * length);
    out.push({ start: at, end });
    at = end;
  }
  return out;
}

/** Shift by shift, pair by pair: what the one pass must equal. */
function measured(moving: Line[], fixed: Line[], first: number, step: number, steps: number): number[] {
  return Array.from({ length: steps }, (_, k) => {
    const shift = first + k * step;
    let total = 0;
    for (const m of moving) for (const f of fixed) total += Math.max(0, Math.min(m.end + shift, f.end) - Math.max(m.start + shift, f.start));
    return total;
  });
}

describe("the time two sets of lines fill together, at every shift", () => {
  it("is what measuring each shift by itself gives, to the millisecond", () => {
    for (let seed = 1; seed <= 40; seed++) {
      const moving = lines(seed, 60 + (seed % 7) * 20, -30_000, 4000, 3500);
      const fixed = lines(seed + 100, 5 + (seed % 9) * 3, 60_000 + seed * 700, 3000, 4000);
      const [first, step, steps] = [-20_000 - (seed % 3) * 13, [100, 40, 7][seed % 3], 300 + seed * 11];
      expect([...overlapAtShifts(moving, fixed, first, step, steps)], `seed ${seed}`).toEqual(measured(moving, fixed, first, step, steps));
    }
  });

  it("is nothing where no line can reach another, and holds lines that touch or share an edge", () => {
    expect([...overlapAtShifts([{ start: 0, end: 1000 }], [{ start: 500_000, end: 501_000 }], -1000, 100, 21)]).toEqual(new Array(21).fill(0));
    expect([...overlapAtShifts([], [{ start: 0, end: 1000 }], 0, 100, 3)]).toEqual([0, 0, 0]);
    const moving = [{ start: 0, end: 1000 }, { start: 1000, end: 2500 }];
    const fixed = [{ start: 1000, end: 2000 }, { start: 2000, end: 2600 }];
    expect([...overlapAtShifts(moving, fixed, -3000, 250, 25)]).toEqual(measured(moving, fixed, -3000, 250, 25));
  });
});
