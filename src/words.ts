/**
 * Timing a subtitle by the words it shares with one already timed to the playing file.
 *
 * Two subtitles of one episode in one language, made for different releases, say the same words in
 * the same order. When one of them is timed to the file (its own track timed it, see the "fitting"
 * lines in sync.ts), the other is timed by it: each of its lines takes the shift at which its words
 * are said there. A release cut differently moves the lines in stretches (a longer opening, a break
 * of another length), and those show as runs of shared words at one shift each.
 *
 * Words are matched four at a time, and only a run of four found once in each subtitle counts: a
 * phrase said again and again (a catchphrase, a chorus) pairs nothing, and neither does a line both
 * subtitles render in their own words. Another episode's subtitle shares almost no such runs; a recap
 * of it shares a minute or two of them, far too few lines of the whole to time it.
 *
 * This needs both subtitles' words, so it only times one subtitle by another, never by the file's
 * own track, whose words aren't read.
 */

/** A line as written: its times and its text. */
export interface SaidLine {
  start: number;
  end: number;
  text: string;
}

/** A run of four words found once in each subtitle: where it is said in the one being timed, and how much later in the other. */
export interface SharedRun {
  at: number;
  offset: number;
  /** The line of the subtitle being timed it starts in. */
  line: number;
}

/** A stretch of the subtitle being timed that moves by one shift. */
export interface WordStretch {
  from: number;
  to: number;
  offset: number;
  runs: number;
}

/** How many words make a run. */
const RUN_WORDS = 4;

/**
 * The words a line says: letters and digits in any script, lower case. Formatting tags, sound
 * descriptions in brackets or parentheses, music marks and a speaker's name before a colon are left
 * out: one subtitle has them where the other doesn't.
 */
export function wordsOf(text: string): string[] {
  const said = text
    .replace(/\{[^}]*\}|<[^>]*>/g, " ")
    .replace(/\[[^\]]*\]|\([^)]*\)|♪/g, " ")
    .replace(/^\s*[-–]?\s*[\p{Lu}][\p{Lu}\p{N} .'-]*:/gmu, " ")
    .toLowerCase();
  return said.match(/[\p{L}\p{N}]+(?:'[\p{L}]+)?/gu) ?? [];
}

/**
 * The most a word takes to say. People speak about 2.5 to 3.5 words a second; a line on screen for
 * longer than its words take holds a pause after them (captions written to stay up until the next
 * line), so its words are placed from its start at this pace at most.
 */
const WORD_MS = 400;

/** Every run of four words found once in these lines, with where it is said (its line's start, and the words before it in the line). */
function runsOf(lines: SaidLine[]): Map<string, { at: number; line: number } | null> {
  const seq: Array<{ word: string; at: number; line: number }> = [];
  lines.forEach((l, i) => {
    const words = wordsOf(l.text);
    const pace = Math.min(Math.max(0, l.end - l.start) / Math.max(1, words.length), WORD_MS);
    words.forEach((word, k) => seq.push({ word, at: l.start + Math.round(pace * k), line: i }));
  });
  const runs = new Map<string, { at: number; line: number } | null>();
  for (let i = 0; i + RUN_WORDS <= seq.length; i++) {
    const key = seq
      .slice(i, i + RUN_WORDS)
      .map((s) => s.word)
      .join(" ");
    runs.set(key, runs.has(key) ? null : { at: seq[i].at, line: seq[i].line });
  }
  return runs;
}

/** The runs of four words the two subtitles share, each found once in each, in the order of the subtitle being timed. */
export function sharedRuns(captions: SaidLine[], reference: SaidLine[]): SharedRun[] {
  const theirs = runsOf(reference);
  const out: SharedRun[] = [];
  for (const [key, here] of runsOf(captions)) {
    const there = theirs.get(key);
    if (!here || !there) continue;
    out.push({ at: here.at, offset: there.at - here.at, line: here.line });
  }
  return out.sort((a, b) => a.at - b.at);
}

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[sorted.length >> 1];
};

/** Runs either side of a run whose offsets set its local shift. */
const LOCAL_RUNS = 6;
/** How far a run may sit from its stretch's shift and belong to it; and how far apart two stretches' shifts must be. */
const STRETCH_MS = 1000;
/**
 * Runs a stretch needs to stand, about five lines' worth: fewer is a line or two said alike by
 * chance, or a short stretch inside a long line, whose words' places are only estimated.
 */
const STRETCH_MIN_RUNS = 20;

/**
 * The stretches the shared runs fall into: consecutive runs whose local shift (the median of the
 * runs around them) stays within STRETCH_MS of the stretch's own. Stretches of fewer than
 * STRETCH_MIN_RUNS runs are left out, and neighbours left at one shift by that are joined.
 */
export function wordStretches(runs: SharedRun[]): WordStretch[] {
  if (runs.length === 0) return [];
  const local = runs.map((_, i) => median(runs.slice(Math.max(0, i - LOCAL_RUNS), i + LOCAL_RUNS + 1).map((r) => r.offset)));
  const groups: SharedRun[][] = [];
  let shift = local[0];
  for (let i = 0; i < runs.length; i++) {
    const last = groups[groups.length - 1];
    if (last && Math.abs(local[i] - shift) <= STRETCH_MS) {
      last.push(runs[i]);
      continue;
    }
    groups.push([runs[i]]);
    shift = local[i];
  }
  const kept = groups.filter((g) => g.length >= STRETCH_MIN_RUNS);
  const joined: SharedRun[][] = [];
  for (const g of kept) {
    const last = joined[joined.length - 1];
    if (last && Math.abs(median(last.map((r) => r.offset)) - median(g.map((r) => r.offset))) <= STRETCH_MS) last.push(...g);
    else joined.push([...g]);
  }
  return joined.map((g) => ({ from: g[0].at, to: g[g.length - 1].at, offset: median(g.map((r) => r.offset)), runs: g.length }));
}

/** What a timing by words rests on, for its tests and the log. */
export interface WordTiming {
  /** A shift for each caption start. */
  shifts: Map<number, number>;
  stretches: WordStretch[];
  /** Shared runs, and the share of them within STRETCH_MS of their stretch's shift. */
  runs: number;
  agree: number;
  /** The share of the captions' lines that hold the start of a shared run. */
  placed: number;
}

/** What the timing is measured as, before its tests: also for the calibration. */
export function measureByWords(captions: SaidLine[], reference: SaidLine[]): WordTiming | undefined {
  const runs = sharedRuns(captions, reference);
  const stretches = wordStretches(runs);
  if (stretches.length === 0) return undefined;
  // Each line takes the shift of the stretch it lies in, else of the nearer stretch's end.
  const shiftAt = (at: number): number => {
    let best = stretches[0];
    let gap = Infinity;
    for (const s of stretches) {
      const d = at < s.from ? s.from - at : at > s.to ? at - s.to : 0;
      if (d < gap) (gap = d), (best = s);
    }
    return best.offset;
  };
  const shifts = new Map<number, number>();
  for (const c of captions) shifts.set(c.start, shiftAt(c.start));
  const agree = runs.filter((r) => Math.abs(r.offset - shiftAt(r.at)) <= STRETCH_MS).length / runs.length;
  const placed = new Set(runs.map((r) => r.line)).size / captions.length;
  return { shifts, stretches, runs: runs.length, agree: Math.round(agree * 1000) / 1000, placed: Math.round(placed * 1000) / 1000 };
}

/**
 * The share of the captions' lines that must hold a shared run, and of the runs that must sit on
 * their stretch's shift. Calibration (23 stored files with a subtitle kept as fitting, each with every
 * cached subtitle): of 13,531 pairs with another episode's, show's or film's subtitle, none places
 * more than 0.119 of its lines (another episode's recap), and those placing 0.09 or more agree 0.843 at
 * most; the 23 pairs of the same episode in the same language place 0.571 to 0.998 and agree 0.943 or
 * more.
 */
const WORDS_MIN_PLACED = 0.3;
const WORDS_MIN_AGREE = 0.9;

/**
 * The captions timed by the words they share with a subtitle timed to the file, or undefined when
 * they don't say the same thing clearly enough: at least WORDS_MIN_PLACED of their lines hold a run
 * they share, and WORDS_MIN_AGREE of those runs sit on the shift of their stretch.
 */
export function timingByWords(captions: SaidLine[], reference: SaidLine[]): WordTiming | undefined {
  const timed = measureByWords(captions, reference);
  if (!timed || timed.placed < WORDS_MIN_PLACED || timed.agree < WORDS_MIN_AGREE) return undefined;
  return timed;
}
