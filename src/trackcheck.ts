/**
 * Whether a file's own subtitle track is on its voices.
 *
 * A translation is timed by the file's own subtitle track, which is right when the subtitle was made
 * for another cut of the title. A track that is itself off the audio (a release whose subtitles were
 * taken from another cut) moves a subtitle made for the playing release away from the voices, by the
 * same kind of steps. From the lines alone the two can't be told apart; the voices tell them apart.
 *
 * So when the track moves a subtitle made for the playing release by a second or more, a little of
 * the audio is heard where the two timings differ, and the subtitle's line starts are held against
 * where voices start, once as it came and once as timed by the track. The timing that meets the
 * voices clearly more often than chance, while the other doesn't, is the one served. What was heard
 * is kept with the file, so every other subtitle for it is judged by the same audio with nothing
 * more read.
 *
 * A subtitle that fits nothing in the track is timed by the voices instead. Where the voices that
 * timed it also show the track to be off them (trackOffVoices), the track's lines don't refine that
 * timing, and a subtitle that fits the track doesn't take its place.
 */
import type { Cue } from "./sync.js";

export const TRACK_CHECK = {
  /** A line the track moves less than this is where it was either way. */
  movedMs: 1000,
  /** Stretches of the file heard, and how long each is. */
  spots: 3,
  spanMs: 30_000,
  /** The most a file's check may read: its bit rate over the stretches heard. Heavier files hear two, or none. */
  maxBytes: 160e6,
  /** Connections each stretch is read over: a download waits for the check, so it is read as fast as its host gives. */
  readParts: 3,
  /**
   * The longest a download waits for a check under way, inside its own budget; past it the subtitle
   * goes out as the track times it, synced all the same.
   * Calibration (one file, each step timed apart): the audio index 1.0 s, three stretches read and
   * decoded at once 2.5 s, the voices found in 0.5 s.
   */
  downloadWaitMs: 5000,
  /** A line start this near a voice starting has met it. */
  meetMs: 150,
  /** A line shows about this long before its voice. */
  leadMs: 200,
  /** Lines moved by the track a stretch must hold, in both timings, to be worth hearing. */
  spotLines: 4,
  /** Line starts on a voice a timing needs before it counts as on the voices, and how far over chance. */
  minMet: 8,
  overChance: 2.5,
  /** And how many times the other timing's count. */
  overOther: 2,
  /** The least of a track's lines inside the stretches heard for it to be judged off the voices (trackOffVoices). */
  trackLines: 30
};

export interface VoiceSpot {
  from: number;
  to: number;
  speech: Cue[];
}

/** Where voices start in a stretch of speech: a stretch that follows another within a quarter second is the same voice. */
function onsets(speech: Cue[]): number[] {
  const out: number[] = [];
  let last = -Infinity;
  for (const c of [...speech].sort((a, b) => a.start - b.start)) {
    if (c.start - last >= 250) out.push(c.start);
    last = Math.max(last, c.end);
  }
  return out;
}

/**
 * Where to hear the file (file time, the start of each stretch): where the lines the track moves by
 * TRACK_CHECK.movedMs or more are thickest in both timings, the stretches kept apart so one scene
 * doesn't decide. Empty when fewer than two stretches hold enough of those lines.
 */
export function trackCheckSpots(came: number[], shift: (start: number) => number, duration: number, most = TRACK_CHECK.spots): number[] {
  const moved = came.map((start) => ({ came: start, served: start + shift(start) })).filter((l) => Math.abs(l.served - l.came) >= TRACK_CHECK.movedMs);
  if (moved.length < TRACK_CHECK.spotLines * 2) return [];
  const cameAt = moved.map((l) => l.came).sort((a, b) => a - b);
  const servedAt = moved.map((l) => l.served).sort((a, b) => a - b);
  const inside = (sorted: number[], from: number) => {
    let n = 0;
    for (const t of sorted) {
      if (t >= from + TRACK_CHECK.spanMs) break;
      if (t >= from) n++;
    }
    return n;
  };
  const latest = Math.max(0, duration - TRACK_CHECK.spanMs);
  const candidates = moved
    .flatMap((l) => [l.came - 1000, l.served - 1000])
    .filter((from) => from >= 0 && from <= latest)
    .map((from) => ({ from, both: Math.min(inside(cameAt, from), inside(servedAt, from)) }))
    .filter((c) => c.both >= TRACK_CHECK.spotLines)
    .sort((a, b) => b.both - a.both || a.from - b.from);
  const apart = Math.max(TRACK_CHECK.spanMs * 2, duration / 8);
  const picked: number[] = [];
  for (const c of candidates) {
    if (picked.length >= most) break;
    if (picked.every((from) => Math.abs(from - c.from) >= apart)) picked.push(c.from);
  }
  return picked.length >= 2 ? picked.sort((a, b) => a - b) : [];
}

export interface VoicesSaid {
  /** Which timing is on the voices; undefined when they don't say clearly. */
  verdict?: "as it came" | "the track";
  /** Line starts on a voice, and the lines counted, for each timing. */
  came: { met: number; lines: number };
  served: { met: number; lines: number };
  /** The share of lines that would meet a voice by chance, from how many voices were heard. */
  chance: number;
}

/**
 * Which of a subtitle's two timings is on the voices heard: as it came, or as the track times it.
 * Only the lines the track moves by TRACK_CHECK.movedMs or more are counted, in each timing, where
 * they fall inside a stretch heard. A timing is on the voices when at least TRACK_CHECK.minMet of
 * its line starts meet a voice, TRACK_CHECK.overChance times what chance gives, and
 * TRACK_CHECK.overOther times the other timing's count; a verdict needs one of them on the voices
 * and the other not.
 *
 * Calibration (one episode whose track is off its voices, 3 stretches of 30 s): the subtitle named for
 * the release met a voice with 14 of 39 lines as it came and 3 of 39 as timed by the track, where
 * chance gives 3 or 4; an official translation, 8 of 31 and 4 of 30; a subtitle for another cut, 3 of
 * 28 either way. Heard for 15 s a stretch, the first gave 6 of 18 and 2 of 19: too few to rest on.
 */
export function voicesSay(came: number[], shift: (start: number) => number, spots: VoiceSpot[]): VoicesSaid {
  const { voices, chance } = heardVoices(spots);
  const tally = (starts: number[]) => onVoices(starts, spots, voices);
  const moved = came.filter((start) => Math.abs(shift(start)) >= TRACK_CHECK.movedMs);
  const asCame = tally(moved);
  const asServed = tally(moved.map((start) => start + shift(start)));
  const clear = (mine: { met: number; lines: number }, other: { met: number }) => onTheVoices(mine, chance) && mine.met >= TRACK_CHECK.overOther * other.met;
  const cameClear = clear(asCame, asServed);
  const servedClear = clear(asServed, asCame);
  const verdict = cameClear && !servedClear ? ("as it came" as const) : servedClear && !cameClear ? ("the track" as const) : undefined;
  return { ...(verdict ? { verdict } : {}), came: asCame, served: asServed, chance };
}

export interface TrackOff {
  /** The file's own track is off the voices heard, and the subtitle as they time it is on them. */
  off: boolean;
  /** Line starts on a voice, and the lines counted, for the subtitle and for the track. */
  subtitle: { met: number; lines: number };
  track: { met: number; lines: number };
  /** The share of lines that would meet a voice by chance, from how many voices were heard. */
  chance: number;
}

/**
 * Whether the voices heard put a subtitle on them and the file's own subtitle track off them.
 * `placed`: the subtitle's line starts as the voices time it; `track`: the track's line starts; both
 * in file time, counted where they fall inside a stretch heard.
 *
 * The subtitle is on the voices as in voicesSay (TRACK_CHECK.minMet line starts on a voice, and
 * TRACK_CHECK.overChance times chance). The track is off them when, over at least
 * TRACK_CHECK.trackLines of its lines, it meets a voice no more often than chance: a track taken
 * from another cut lands where the voices fall at random. A track made for another language's audio
 * (the original's timing, a dub's voices heard) still meets them more often than chance, so it is
 * never judged off.
 *
 * Calibration (86 stored files with a track and audio heard, 2 to 5 stretches each): the three tracks
 * off their voices met a voice 0.2 to 0.7 times what chance gives; every other track 1.1 times or
 * more, the lowest two timed to the original audio with a dub's voices heard. On one of the three, the
 * subtitle the voices timed met a voice with 30 of 60 lines (5.6 times chance), the track 1 of 73.
 */
export function trackOffVoices(placed: number[], track: number[], spots: VoiceSpot[]): TrackOff {
  const { voices, chance } = heardVoices(spots);
  const subtitle = onVoices(placed, spots, voices);
  const own = onVoices(track, spots, voices);
  const off = onTheVoices(subtitle, chance) && own.lines >= TRACK_CHECK.trackLines && own.met <= chance * own.lines;
  return { off, subtitle, track: own, chance };
}

/** Stretches heard keep this far from their edges, where a voice may have started before the stretch. */
const EDGE_MS = 300;

/** Where voices start in each stretch heard, and the share of line starts that meet one by chance. */
function heardVoices(spots: VoiceSpot[]): { voices: number[][]; chance: number } {
  const heardMs = spots.reduce((n, s) => n + Math.max(0, s.to - s.from - 2 * EDGE_MS), 0);
  const voices = spots.map((s) => onsets(s.speech).filter((v) => v >= s.from && v < s.to));
  const voiceCount = voices.reduce((n, v) => n + v.length, 0);
  return { voices, chance: heardMs > 0 ? Math.min(1, (voiceCount * 2 * TRACK_CHECK.meetMs) / heardMs) : 1 };
}

/** Of these line starts, those inside a stretch heard, and how many of them meet a voice starting. */
function onVoices(starts: number[], spots: VoiceSpot[], voices: number[][]): { met: number; lines: number } {
  let met = 0;
  let lines = 0;
  for (const start of starts) {
    const at = start + TRACK_CHECK.leadMs;
    const i = spots.findIndex((s) => at >= s.from + EDGE_MS && at <= s.to - EDGE_MS);
    if (i < 0) continue;
    lines++;
    if (voices[i].some((v) => Math.abs(v - at) <= TRACK_CHECK.meetMs)) met++;
  }
  return { met, lines };
}

/** Enough line starts on a voice, far enough over chance, for a timing to count as on the voices. */
function onTheVoices(counted: { met: number; lines: number }, chance: number): boolean {
  return counted.met >= TRACK_CHECK.minMet && counted.met >= TRACK_CHECK.overChance * chance * counted.lines;
}

/**
 * Whether the voices heard put a subtitle on them as it came and the file's own track beside them:
 * every line start inside a stretch heard counts, the track's own and the subtitle's. The subtitle is
 * on the voices as in voicesSay. The track is beside them when it isn't on them by the same measure,
 * over at least TRACK_CHECK.trackLines of its lines, and the subtitle's lines meet a voice
 * TRACK_CHECK.overOther times as often as the track's do.
 *
 * voicesSay holds a subtitle's two timings against each other and counts only the lines the track
 * moves, so a stretch heard where the track moves nothing leaves it too few lines to say; and it
 * can't speak for a subtitle the track fits nowhere. This asks the voices about the track itself.
 * A subtitle on the voices is where the speech is, so timing the others by its lines is right
 * whether the track was off them or only looked so in the stretches heard.
 *
 * Calibration (11 files heard for a check, 3 stretches of 30 s each, every cached subtitle of the
 * episode as it came): on 6 the track met a voice 0.7 to 2.2 times what chance gives and a subtitle
 * 4.4 to 6.2 times, 2.1 to 6.9 times the track's rate; on 2 the track met them 2.5 and 3.6 times
 * chance with a subtitle at 1.8 and 1.5 times its rate, and stays; on 3 no subtitle was on the voices.
 */
export function trackBesideVoices(came: number[], track: number[], spots: VoiceSpot[]): TrackOff {
  const { voices, chance } = heardVoices(spots);
  const subtitle = onVoices(came, spots, voices);
  const own = onVoices(track, spots, voices);
  const off =
    onTheVoices(subtitle, chance) &&
    own.lines >= TRACK_CHECK.trackLines &&
    !onTheVoices(own, chance) &&
    subtitle.met * own.lines >= TRACK_CHECK.overOther * own.met * subtitle.lines;
  return { off, subtitle, track: own, chance };
}
