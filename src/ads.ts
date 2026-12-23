/**
 * Ads and credits taken out of a subtitle's text: the lines a site, a group or a translator put in
 * beside what is said. Done to what is sent, after the timing, so the sync never sees the difference.
 *
 * Where a line stands decides how much it has to show. Among the first or last EDGE_CUES cues, where
 * such lines are put, a cue goes when it carries a web address or a handle, a site's name, words
 * that credit the making of the subtitle (CREDIT, in the languages of VOCABULARY), or nothing but
 * the name of the subtitle's language. Between them stands what is said, and a character
 * can read out an address or say who translated a book, so there a cue goes only when it is plainly
 * no line of speech:
 *
 * - an address that is all the cue holds or that opens it, or that an end of this same subtitle
 *   carries too, or that stands beside credit words;
 * - credit words that open the cue, or close it after a separator, or come twice;
 * - any of these in an ASS style named for credits.
 *
 * A cue on screen for half the subtitle or more is a watermark, wherever it starts.
 *
 * Calibration (1,077 kept subtitles of real plays, 998,238 lines): 672 carry such a cue, 946 cues in
 * all, 191 different texts, each one read: none a line of speech. Of the lines left in that hold an
 * address or credit words, 33 in 12 texts, one is speech and the rest are credits worded as asides.
 * Words that also mean something said (to raise, to carry out) aren't on the list: alone they matched
 * speech far more often than credits. It takes about 4 ms a subtitle, 165 ms for a script of 14 MB.
 *
 * Calibration (422 subtitles of six films in 36 languages): 215 carry such a cue, 480 cues in all,
 * each text read, the 43 between the ends too: none a line of speech.
 */

import { LANGUAGE_CODES } from "./langcodes.js";

interface Cue {
  start: number;
  end: number;
  /** The text as shown: no override tags, line breaks as spaces. */
  text: string;
  style?: string;
}

/** Cues at either end of a subtitle among which a credit is taken as one. */
const EDGE_CUES = 3;
/** A credit away from the ends is a short line of its own. */
const CREDIT_LINE_MOST = 80;
/** One at an end may run longer: a list of names. */
const EDGE_LINE_MOST = 160;
/** A watermark stays up this share of the subtitle, and never less than this long. */
const WATERMARK_SHARE = 0.5;
const WATERMARK_LEAST_MS = 5 * 60_000;

/** A web address or a handle: a scheme, `www.` before a name and an ending, a name with a path, an email or an @name. */
const ADDRESS = /https?:\/\/\S+|(?<![\p{L}\p{N}])www\.[a-z0-9-]+\.[a-z]{2,}\S*|(?<![\w@.])[a-z0-9][a-z0-9-]*\.[a-z]{2,6}\/\S+|[\w.+-]+@[a-z0-9-]+\.[a-z]{2,}|(?<![\w.])@[a-z0-9_]{3,}/giu;
/** A site named without an address (`name.com`). */
const SITE_NAME = /(?<![\w@.])[a-z0-9][a-z0-9-]{2,}\.(?:com|net|org|link|me|tv|io|co|cc|to|xyz|info|club|site|online)\b/giu;
/** A word's edges where its letters may be any script's: `\b` knows only unaccented Latin letters. */
const B = "(?<![\\p{L}\\p{N}])";
const E = "(?![\\p{L}\\p{N}])";
/** What joins one credited job to the next ("Subtitles, translation and sync by"), and one word more that says of what ("translation of the subtitles:"). */
const JOINED = "(?:\\s*(?:&|\\+|/|,|and|e|y|et|und|en|och|og|i|a|și|si|ve|и|και)\\s*[\\p{L}-]+){0,3}(?:\\s+[\\p{L}-]+)?";
/**
 * Each language's words for a subtitle and for the making of one (subtitled, translated, synced,
 * corrected), and its words for "by". A credit is such a word, more of them joined to it or not, and
 * then a colon, that language's "by" or the English one.
 *
 * Calibration (422 subtitles of six films in 36 languages): each word here stands at an end of a
 * subtitle in its language, before a name; words for "by" that are everyday words elsewhere in a
 * sentence (Spanish and Romanian "de") are left to the colon.
 */
const VOCABULARY: Array<[words: string[], by: string[]]> = [
  // English
  [["sub(?:title)?s?", "subbed", "captions?", "caption(?:ed|ing)", "translat(?:ed|ion|or)", "sync(?:ed|hroni[sz](?:ed|ation))?", "re-?sync(?:ed)?", "correct(?:ed|ions?)", "encod(?:ed|ing)", "ripp?ed", "transcri(?:bed|ption|pt)", "typeset(?:ting)?", "proofread(?:ing)?"], ["by"]],
  // Spanish
  [["subt[ií]tulos?", "subtitulad[oa]s?", "traducci[oó]n", "traducid[oa]s?", "sincroniz(?:ad[oa]s?|aci[oó]n)", "correcci[oó]n", "corregid[oa]s?"], ["por"]],
  // Portuguese
  [["legendas?", "legendad[oa]s?", "tradu[cç][aã]o", "traduzid[oa]s?", "sincroni(?:a|zad[oa]s?|za[cç][aã]o)", "revis[aã]o"], ["por"]],
  // French
  [["sous-titres?", "sous-titrage", "traduction", "traduit", "adaptation", "synchro(?:nisation|nis[ée]e?s?)?", "relecture"], ["par"]],
  // German
  [["untertitel", "untertitelung", "übersetzung", "übersetzt"], ["von"]],
  // Italian
  [["sottotitoli", "traduzione", "tradotto", "revisione", "sincronizzazione"], ["di", "da", "a cura di"]],
  // Dutch
  [["ondertitel(?:s|ing)?", "vertaling", "vertaald", "bewerk(?:t|ing)", "controle"], ["door"]],
  // Swedish, Danish, Norwegian
  [["undertext(?:er)?", "undertekst(?:er)?", "tekst(?:er|ing|et)?", "översättning", "översatt", "oversættelse", "oversettelse", "oversat", "oversatt", "synk(?:et|ad)?", "rippet", "rippad"], ["av", "af"]],
  // Finnish
  [["suomennos", "tekstitys", "käännös", "tekstit"], []],
  // Polish
  [["napisy", "tłumaczenie", "tłumaczył[a]?", "korekta", "synchro(?:nizacja)?"], ["przez"]],
  // Czech, Slovak
  [["titulky", "překlad", "preklad", "přeložil[a]?", "preložil[a]?", "korekce", "korekcia", "časování", "časovanie"], ["od"]],
  // Hungarian
  [["felirat(?:ok)?", "fordít(?:otta|ás|ó)"], []],
  // Romanian
  [["subtitrare[a]?", "traducere[a]?", "tradus[ăa]?", "adaptare[a]?", "sincronizare[a]?"], []],
  // Croatian, Serbian, Bosnian, Slovenian
  [["titlovi?", "prijevod", "prevod", "preveo", "prevela", "obrad(?:a|io|ila)", "podnapisi", "prevedel"], []],
  // Bulgarian, Russian, Ukrainian, Serbian in Cyrillic
  [["субтитр(?:ы|и|ов)", "превод", "перевод", "переклад", "переведено", "тайминг", "синхронизация", "титлови"], ["от"]],
  // Greek
  [["υπότιτλοι", "υποτιτλισμός", "μετάφραση", "απόδοση", "επιμέλεια", "συγχρονισμός"], []],
  // Turkish
  [["çeviri", "ceviri", "çeviren", "ceviren", "altyazı", "alt yazı"], []],
  // Hebrew
  [["תרגום", "תורגם", "כתוביות", "סונכרן", "סנכרון", "הגהה"], ['ע"י', "על ידי", "על-ידי"]],
  // Persian (its word for translation is ARABIC_CREDIT's)
  [["زیرنویس", "زيرنويس", "تنظیم", "تنظيم", "ویرایش"], []],
  // Indonesian, Malay
  [["sub(?:title)?s?", "alih bahasa", "diterjemahkan", "terjemahan", "penerjemah", "sarikata"], ["oleh"]],
  // Vietnamese
  [["dịch", "biên dịch", "phụ đề"], ["bởi"]]
];
/** "Translation" in Arabic and Persian, with what goes with it. */
const ARABIC_CREDIT = "(?:ترجمة|ترجمه|تمت الترجمة)(?:\\s*و\\s*(?:إعداد|اعداد|إنتاج|تنفيذ|تدقيق|توقيت|تنظیم|تنظيم))?";
/** Credits that carry their own sign of being one: a vocabulary's word before a colon or a "by", Arabic's words for checking and preparing before a colon, and the words for subtitles, translation and timing in Chinese, Japanese and Korean before one. */
const MARKED_CREDITS = [
  // English "by" is written after any language's words.
  ...VOCABULARY.map(([words, by]) => `${B}(?:${words.join("|")})${E}${JOINED}\\s*(?:[:：]|${B}(?:${[...new Set([...by, "by"])].join("|")})${E})`),
  "(?:تدقيق|تعديل التوقيت|إعداد|اعداد)\\s*[:：]",
  // Written without spaces, a word of what language may stand before ("Japanese subtitles:").
  "[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}]{0,4}(?:字幕|翻译|翻譯|校对|校對|时间轴|時間軸|자막|번역|싱크)\\s*[:：]"
];
/** Words that credit the making of a subtitle. Arabic's word for translation counts bare: it is how its credits are written, with a name and no sign. */
const CREDIT = new RegExp([...MARKED_CREDITS, ARABIC_CREDIT].join("|"), "giu");
/**
 * Credit words that open a cue, after signs that only dress it. Arabic's bare word opens one only
 * behind such signs or before one (a colon, a bar, a quote), since a sentence can begin with it.
 */
const OPENS = new RegExp(`^[^\\p{L}\\p{N}]*(?:${MARKED_CREDITS.join("|")})|^[^\\p{L}\\p{N}]+${ARABIC_CREDIT}|^${ARABIC_CREDIT}\\s*[:：|"«(]`, "iu");
/**
 * Arabic credit words that close a cue after a name and a separator ("NAME : translation"); a few
 * letters more may follow, where the credit is typed out letter by letter over several cues.
 */
const CLOSES = new RegExp(`[:：|]\\s*${ARABIC_CREDIT}[\\s\\u0600-\\u06ff]{0,8}[^\\p{L}\\p{N}]*$`, "u");
/** An address that opens a cue, after signs that only dress it: a stamp, with whatever it says after. */
const OPENS_WITH_ADDRESS = /^[^\p{L}\p{N}]*(?:https?:\/\/|www\.[a-z0-9-]+\.[a-z]{2,})/iu;
/** A cue that only names the subtitle's language ("[FRENCH]", "German - SDH"): a label a ripper left at an end. */
const LANGUAGE_LABEL = new RegExp(
  `^[\\[(]?\\s*(?:${Object.keys(LANGUAGE_CODES)
    .filter((name) => name !== "users" && name !== "all")
    .map((name) => name.replace(/[()]/g, "\\$&"))
    .join("|")})(?:\\s*[-–/]\\s*(?:sdh|cc|hi|forced))?\\s*[\\])]?$`,
  "iu"
);
/** A dot inside a name, a sign that sets a credit off, or Arabic's word for translation. */
const SIGN = /[a-z0-9]\.[a-z]{2}|[@:：|]|ترجم/iu;
const BY_WORDS = [...new Set(["by", ...VOCABULARY.flatMap(([, by]) => by)])].join("|");
/** The letters of a word for "by", wherever they stand: asked first, since it needs no look around each letter. */
const BY_LETTERS = new RegExp(BY_WORDS, "iu");
const BY_WORD = new RegExp(`${B}(?:${BY_WORDS})${E}`, "iu");
/** What an address, a site's name or a credit between a subtitle's ends holds one of: a line with none is read no further. */
const mayBe = (text: string) => SIGN.test(text) || (BY_LETTERS.test(text) && BY_WORD.test(text));
/** An ASS style a script keeps its credits in. */
const CREDIT_STYLE = /credit|copyright|توقيع|حقوق/iu;

const shown = (text: string) =>
  text
    .replace(/\{[^}]*\}/g, "")
    .replace(/<[^>]+>/g, "")
    .replace(/\\[Nnh]/g, " ")
    // Direction marks, and the stroke Arabic letters are stretched with.
    .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069\u0640]/g, "")
    .replace(/\s+/g, " ")
    .trim();

const found = (pattern: RegExp, text: string) => [...text.matchAll(pattern)].map((m) => m[0].toLowerCase().replace(/[.,;:!?)\]]+$/, ""));

/** Which cues are ads, credits or a watermark, by their index. */
export function adCues(cues: Cue[]): Set<number> {
  const out = new Set<number>();
  if (cues.length === 0) return out;
  const order = cues.map((_, i) => i).sort((a, b) => cues[a].start - cues[b].start || a - b);
  const span = Math.max(...cues.map((c) => c.end)) - Math.min(...cues.map((c) => c.start));
  const watermark = (cue: Cue) => cue.end - cue.start >= Math.max(WATERMARK_LEAST_MS, span * WATERMARK_SHARE);
  const atEdge = (at: number) => at < EDGE_CUES || at >= order.length - EDGE_CUES;
  // The ends first: what they carry is known for an ad's, and marks the same thing between them.
  const known = new Set<string>();
  order.forEach((i, at) => {
    const cue = cues[i];
    if (!atEdge(at) || watermark(cue)) return;
    const text = shown(cue.text);
    if (!text || text.length > EDGE_LINE_MOST) return;
    const named = [...found(ADDRESS, text), ...found(SITE_NAME, text)];
    if (named.length === 0 && found(CREDIT, text).length === 0 && !LANGUAGE_LABEL.test(text)) return;
    out.add(i);
    for (const name of named) known.add(name);
  });
  order.forEach((i, at) => {
    const cue = cues[i];
    if (out.has(i)) return;
    if (watermark(cue)) return void out.add(i);
    if (atEdge(at) || !mayBe(cue.text)) return;
    const text = shown(cue.text);
    // Asked again of the words alone: a typeset line's tags hold colons and bars of their own.
    if (!text || text.length > CREDIT_LINE_MOST || !mayBe(text)) return;
    const credits = found(CREDIT, text).length;
    const styled = CREDIT_STYLE.test(cue.style ?? "");
    const addresses = found(ADDRESS, text);
    const sites = found(SITE_NAME, text);
    if (addresses.length > 0) {
      // All the cue holds, once the address and the signs around it are taken away.
      const alone = !/[\p{L}\p{N}]/u.test(text.replace(ADDRESS, ""));
      if (alone || credits > 0 || styled || OPENS_WITH_ADDRESS.test(text) || addresses.some((a) => known.has(a))) out.add(i);
      return;
    }
    if (sites.length > 0 && (styled || sites.some((s) => known.has(s)))) return void out.add(i);
    if (credits === 0) return;
    // Said, not credited: a question or a cry with no colon in it.
    if (/[?!؟]\s*$/u.test(text) && !/[:：]/u.test(text) && !styled) return;
    if (styled || credits >= 2 || OPENS.test(text) || CLOSES.test(text)) out.add(i);
  });
  return out;
}

const stamp = (h: string, m: string, s: string, f: string) => ((Number(h) * 60 + Number(m)) * 60 + Number(s)) * 1000 + Number(f.padEnd(3, "0").slice(0, 3));

interface Cleaned {
  text: string;
  /** Each cue taken out, as it was shown. */
  removed: string[];
}

/** An SRT's or VTT's cues without the ads among them; an SRT's are numbered again. */
function withoutAdBlocks(text: string, vtt: boolean): Cleaned {
  const blocks = text.replace(/\r\n?/g, "\n").split(/\n{2,}/);
  const TIMES = /(?:(\d+):)?(\d{2}):(\d{2})[.,](\d{1,3})\s*-->\s*(?:(\d+):)?(\d{2}):(\d{2})[.,](\d{1,3})/;
  const parsed = blocks.map((block) => {
    const rows = block.split("\n");
    const at = rows.findIndex((r) => r.includes("-->"));
    const m = at === -1 ? null : TIMES.exec(rows[at]);
    return m ? { rows, at, cue: { start: stamp(m[1] ?? "0", m[2], m[3], m[4]), end: stamp(m[5] ?? "0", m[6], m[7], m[8]), text: rows.slice(at + 1).join(" ") } } : { rows, at: -1 };
  });
  const timed = parsed.flatMap((p, i) => (p.cue ? [{ i, cue: p.cue }] : []));
  const ads = adCues(timed.map((t) => t.cue));
  if (ads.size === 0) return { text, removed: [] };
  const gone = new Set([...ads].map((n) => timed[n].i));
  const out: string[] = [];
  let n = 0;
  parsed.forEach((p, i) => {
    if (gone.has(i)) return;
    if (!p.cue) {
      if (p.rows.join("\n").trim()) out.push(p.rows.join("\n")); // a VTT header or note, kept as it is
      return;
    }
    n++;
    out.push((vtt ? p.rows : [String(n), ...p.rows.slice(p.at)]).join("\n"));
  });
  return { text: `${out.join("\n\n")}\n`, removed: [...ads].map((n) => shown(timed[n].cue.text)) };
}

/** An ASS or SSA script without the ads among its events. */
function withoutAdEvents(text: string): Cleaned {
  const rows = text.split(/\r?\n/);
  const EVENT = /^Dialogue:[^,]*,(\d+):(\d{2}):(\d{2})\.(\d{1,3}),(\d+):(\d{2}):(\d{2})\.(\d{1,3}),([^,]*),(?:[^,]*,){5}(.*)$/;
  const events = rows.flatMap((row, i) => {
    const m = EVENT.exec(row);
    return m ? [{ i, cue: { start: stamp(m[1], m[2], m[3], m[4]), end: stamp(m[5], m[6], m[7], m[8]), style: m[9], text: m[10] } }] : [];
  });
  const ads = adCues(events.map((e) => e.cue));
  if (ads.size === 0) return { text, removed: [] };
  const gone = new Set([...ads].map((n) => events[n].i));
  return { text: rows.filter((_, i) => !gone.has(i)).join("\n"), removed: [...ads].map((n) => shown(events[n].cue.text)) };
}

/** The subtitle without ads, credits and watermarks, in its own format (by extension). */
export function withoutAds(text: string, ext: string): string {
  return cleaned(text, ext).text;
}

/** The ads, credits and watermarks a subtitle carries, each as shown: what withoutAds takes out. */
export function adsIn(text: string, ext: string): string[] {
  return cleaned(text, ext).removed;
}

function cleaned(text: string, ext: string): Cleaned {
  const kind = ext.toLowerCase();
  if (kind === ".ass" || kind === ".ssa") return withoutAdEvents(text);
  return withoutAdBlocks(text, kind === ".vtt");
}
