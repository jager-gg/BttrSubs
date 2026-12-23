/**
 * Ads and credits taken out of what is sent (ads.ts): lenient at a subtitle's ends, where such lines
 * are put, and strict between them, where a character may read out an address or say who translated
 * something.
 */
import { describe, expect, it } from "vitest";
import { adsIn, withoutAds } from "../src/ads.js";

const at = (s: number) => `00:${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")},000`;
/** An SRT of lines four seconds apart from ten seconds in; a line may give its own start and end in seconds. */
const srt = (lines: Array<string | [string, number, number]>) =>
  lines.map((line, i) => (typeof line === "string" ? `${i + 1}\n${at(10 + i * 4)} --> ${at(12 + i * 4)}\n${line}` : `${i + 1}\n${at(line[1])} --> ${at(line[2])}\n${line[0]}`)).join("\n\n") + "\n";
const said = Array.from({ length: 12 }, (_, i) => `Something said, line ${i + 1}.`);

describe("ads and credits at a subtitle's ends", () => {
  it("go: an address, a site's name, a credit by its words", () => {
    const text = srt(["Watch more at www.example-subs.org", "Subtitles by: Someone", ...said, "Translated By : Someone Else", "example-subs.com"]);
    expect(adsIn(text, ".srt")).toEqual(["Watch more at www.example-subs.org", "Subtitles by: Someone", "Translated By : Someone Else", "example-subs.com"]);
    const out = withoutAds(text, ".srt");
    // What is said stays, numbered again, with its own times.
    expect(out.startsWith(`1\n${at(18)} --> ${at(20)}\nSomething said, line 1.`)).toBe(true);
    expect((out.match(/-->/g) ?? []).length).toBe(12);
    expect(out).not.toContain("example-subs");
  });

  it("go in other languages and scripts, stretched letters and all", () => {
    const text = srt(["ترجمة: فلان الفلاني", ...said, "Traduzione: Tizio, Caio", "تـــرجــمـــة : فلان"]);
    expect(adsIn(text, ".srt")).toHaveLength(3);
  });

  it("stay when nothing in them is an ad: a subtitle with none comes back as it was", () => {
    const text = srt(said);
    expect(withoutAds(text, ".srt")).toBe(text);
    expect(adsIn(text, ".srt")).toEqual([]);
  });
});

describe("between the ends, where things are said", () => {
  const within = (line: string | [string, number, number]) => srt([...said.slice(0, 6), line, ...said.slice(6)]);

  it("leaves an address or a credit a character says", () => {
    for (const line of ["Go to www.example.com and sign the petition.", "It was translated by my father.", "Write to me at someone@example.com tonight.", "Who was it corrected by?", "أحتاج إلى ترجمة هذا النص", "Just order it from example.com."]) {
      expect(adsIn(within(line), ".srt"), line).toEqual([]);
    }
  });

  it("takes a stamp: an address alone or opening the cue, credit words that open it, close it after a name, or come twice", () => {
    for (const line of ["www.example-subs.org", "== www.example-subs.org ==", "www.example-subs.org : visit our forum", "Ripped By someone", "== sync, corrected by someone ==", "SOMEONE : ترجمة وإعداد", "A Title ((ترجمة: فلان)) Re-Synced By: someone", "Traduzione: Tizio, Caio!"]) {
      expect(adsIn(within(line), ".srt"), line).toEqual([line]);
    }
  });

  it("takes an address a line there shares with an end of the same subtitle", () => {
    const text = srt(["Subtitles from www.example-subs.org", ...said.slice(0, 6), "Thanks to everyone at www.example-subs.org for the help", ...said.slice(6)]);
    expect(adsIn(text, ".srt")).toHaveLength(2);
    // The same line with no such end is left.
    expect(adsIn(within("Thanks to everyone at www.example-subs.org for the help"), ".srt")).toEqual([]);
  });

  it("takes a cue that stays up half the subtitle: a watermark", () => {
    const text = srt([...said.slice(0, 6), ["a name", 0, 600], ...said.slice(6), ["The last line.", 1190, 1195]]);
    expect(adsIn(text, ".srt")).toEqual(["a name"]);
  });
});

describe("credits in each language's own words", () => {
  const credits: Array<[language: string, line: string]> = [
    ["Spanish", "Subtítulos por: Alguien"],
    ["Portuguese", "Tradução e sincronia: Fulano"],
    ["French", "Sous-titrage : Quelqu'un"],
    ["German", "Übersetzung: Jemand"],
    ["Italian", "Sottotitoli, traduzione e sync by Qualcuno"],
    ["Dutch", "Nederlandse vertaling door: Iemand"],
    ["Swedish", "Översättning: Någon"],
    ["Danish", "Tekster af: Nogen"],
    ["Norwegian", "Rippet og synket av: Noen"],
    ["Finnish", "Suomennos: Joku"],
    ["Polish", "Napisy: Ktoś"],
    ["Czech", "Překlad: Někdo"],
    ["Slovak", "Slovenské titulky od Niekto"],
    ["Hungarian", "A feliratot fordította: Valaki"],
    ["Romanian", "Traducerea: Cineva"],
    ["Croatian", "Prijevod i obrada: Netko"],
    ["Bulgarian", "Превод и субтитри: Някой"],
    ["Russian", "Перевод субтитров: Кто-то"],
    ["Greek", "Υποτιτλισμός: Κάποιος"],
    ["Turkish", "Çeviri: Biri"],
    ["Hebrew", "סונכרן על-ידי מישהו"],
    ["Persian", "ترجمه و تنظیم: کسی"],
    ["Indonesian", "Alih bahasa oleh Seseorang"],
    ["Malay", "Sarikata oleh Seseorang"],
    ["Vietnamese", "Biên dịch: Ai đó"],
    ["Japanese", "日本語字幕：だれか"]
  ];

  it("are taken at an end of the subtitle", () => {
    for (const [language, line] of credits) expect(adsIn(srt([line, ...said]), ".srt"), language).toEqual([line]);
  });

  it("are taken between the ends when they open the cue", () => {
    const within = (line: string) => srt([...said.slice(0, 6), line, ...said.slice(6)]);
    for (const [language, line] of credits.filter(([language]) => !["Dutch", "Slovak", "Hungarian"].includes(language))) expect(adsIn(within(line), ".srt"), language).toEqual([line]);
  });

  it("leaves the same words where they are part of something said", () => {
    const within = (line: string) => srt([...said.slice(0, 6), line, ...said.slice(6)]);
    for (const line of ["La traducción de la carta está lista.", "ترجمة هذا النص صعبة جداً", "Die Untertitel sind zu klein.", "Napisy są za małe.", "Bu çeviri çok kötü.", "Он сделал перевод вчера."]) expect(adsIn(within(line), ".srt"), line).toEqual([]);
  });

  it("takes a cue at an end that only names the subtitle's language", () => {
    for (const label of ["[FRENCH]", "German - SDH", "Polish", "[Portuguese (BR)]"]) expect(adsIn(srt([label, ...said]), ".srt"), label).toEqual([label]);
    // Between the ends it may be an answer.
    expect(adsIn(srt([...said.slice(0, 6), "Polish", ...said.slice(6)]), ".srt")).toEqual([]);
    expect(adsIn(srt(["French toast, please.", ...said]), ".srt")).toEqual([]);
  });
});

describe("in each format", () => {
  it("keeps a VTT's header and an ASS script's other rows", () => {
    const vtt = `WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nwww.example-subs.org\n\n${said.map((line, i) => `00:00:${String(10 + i * 4).padStart(2, "0")}.000 --> 00:00:${String(12 + i * 4).padStart(2, "0")}.000\n${line}`).join("\n\n")}\n`;
    const cleanVtt = withoutAds(vtt, ".vtt");
    expect(cleanVtt.startsWith("WEBVTT\n\n00:00:10.000")).toBe(true);
    expect(cleanVtt).not.toContain("example-subs");

    const event = (start: string, end: string, style: string, words: string) => `Dialogue: 0,${start},${end},${style},,0,0,0,,${words}`;
    const ass = ["[Script Info]", "ScriptType: v4.00+", "", "[Events]", "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text", event("0:00:00.00", "0:20:00.00", "Mark", "{\\an7}a name"), ...said.map((line, i) => event(`0:00:${String(10 + i * 4).padStart(2, "0")}.00`, `0:00:${String(12 + i * 4).padStart(2, "0")}.00`, "Default", line)), event("0:00:40.00", "0:00:43.00", "Copyright", "{\\fad(500,500)}someone.com"), event("0:19:50.00", "0:19:58.00", "Default", "The last line.")].join("\n");
    const cleanAss = withoutAds(ass, ".ass");
    expect(adsIn(ass, ".ass")).toEqual(["a name", "someone.com"]);
    expect(cleanAss).toContain("[Script Info]");
    expect((cleanAss.match(/^Dialogue:/gm) ?? []).length).toBe(13);
  });
});
