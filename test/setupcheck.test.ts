/**
 * The dashboard's setup check: what it finds, each from facts the server sees, and what it leaves
 * alone.
 */
import { describe, expect, it } from "vitest";
import { setupFindings, type SetupFacts } from "../src/setupCheck.js";

const config = (over: Partial<SetupFacts["configs"][number]> = {}): SetupFacts["configs"][number] => ({
  id: "1a2b3c4d/aaaaaa",
  name: "Living room",
  sync: true,
  syncPassword: true,
  entryTimeoutMs: 11_000,
  hideUnsynced: false,
  readPictures: false,
  verifyTrack: false,
  skipEmbedded: true,
  textEmbeddedOnly: false,
  openSubtitles: false,
  allowMachine: false,
  ...over
});
const facts = (over: Partial<SetupFacts> = {}): SetupFacts => ({
  listBudgetMs: 8000,
  fileWaitMs: 1500,
  defaultFileWaitMs: 1500,
  maxFileWaitMs: 10_000,
  listsWithFile: 0,
  listsFileLate: 0,
  openSubtitlesKey: false,
  animeLookups: 0,
  anidb: { configured: false, stoppedForMs: 0 },
  configs: [config()],
  keys: [],
  ...over
});
const ids = (f: SetupFacts) => setupFindings(f).map((x) => x.id);

describe("the setup check", () => {
  it("finds nothing in a setup as it ships, with its addon's timeout as Add to AIOStreams sets it", () => {
    expect(setupFindings(facts())).toEqual([]);
    // A configuration without sync, or one whose settings aren't known, has nothing to check.
    expect(setupFindings(facts({ configs: [config({ sync: false, syncPassword: false, entryTimeoutMs: undefined, hideUnsynced: true })] }))).toEqual([]);
  });

  it("says when files often open too late for their first list, with the week's own numbers", () => {
    const found = setupFindings(facts({ listsWithFile: 40, listsFileLate: 9 }));
    expect(found.map((x) => x.id)).toEqual(["files-late"]);
    expect(found[0].found).toContain("9 of this week's 40 lists");
    expect(found[0].found).toContain("1.5 s");
    // Changed in the server's environment: no page of the dashboard to send to.
    expect(found[0].go).toBeUndefined();
    expect(found[0].fix).toContain("server's environment");
    // Too few lists to go by, too small a share, or the wait already at its most: nothing.
    expect(ids(facts({ listsWithFile: 12, listsFileLate: 9 }))).toEqual([]);
    expect(ids(facts({ listsWithFile: 200, listsFileLate: 9 }))).toEqual([]);
    expect(ids(facts({ listsWithFile: 40, listsFileLate: 9, fileWaitMs: 10_000, configs: [config({ entryTimeoutMs: 19_500 })] }))).toEqual([]);
  });

  it("says when the addon's timeout in AIOStreams is under what a list here can take", () => {
    // The wait raised to 6 s, the entry left at the 11 s it was added with.
    const found = setupFindings(facts({ fileWaitMs: 6000 }));
    expect(found.map((x) => x.id)).toEqual(["entry-timeout:1a2b3c4d/aaaaaa"]);
    expect(found[0]).toMatchObject({ link: "1a2b3c4d/aaaaaa", level: "warn", go: "configs" });
    expect(found[0].found).toContain("11 s");
    expect(found[0].found).toContain("14 s");
    expect(found[0].fix).toContain("15500 ms");
    // Raised to match, or not read yet: nothing.
    expect(ids(facts({ fileWaitMs: 6000, configs: [config({ entryTimeoutMs: 15_500 })] }))).toEqual([]);
    expect(ids(facts({ fileWaitMs: 6000, configs: [config({ entryTimeoutMs: undefined })] }))).toEqual([]);
  });

  it("says when a longer wait can't be used for want of a saved password, only once the wait is raised", () => {
    const noPassword = config({ syncPassword: false, entryTimeoutMs: undefined });
    expect(ids(facts({ configs: [noPassword] }))).toEqual([]);
    expect(ids(facts({ fileWaitMs: 6000, configs: [noPassword] }))).toEqual(["no-password:1a2b3c4d/aaaaaa"]);
  });

  it("says that Only subtitles that sync can list a track unchecked while the wait is the default one", () => {
    const strict = config({ hideUnsynced: true });
    expect(ids(facts({ configs: [strict] }))).toEqual(["synced-only-wait:1a2b3c4d/aaaaaa"]);
    // The wait raised (and the entry with it): settled.
    expect(ids(facts({ fileWaitMs: 6000, configs: [config({ hideUnsynced: true, entryTimeoutMs: 15_500 })] }))).toEqual([]);
    // Where the week's numbers already say so for the whole server, it is said once.
    expect(ids(facts({ listsWithFile: 40, listsFileLate: 9, configs: [strict] }))).toEqual(["files-late"]);
  });

  it("names the audio check's switch once two of the week's files carried subtitles off their audio, where it is off", () => {
    expect(ids(facts({ configs: [config({ trackOffFiles: 1 })] }))).toEqual([]);
    expect(ids(facts({ configs: [config({ trackOffFiles: 2 })] }))).toEqual(["track-off:1a2b3c4d/aaaaaa"]);
    expect(ids(facts({ configs: [config({ trackOffFiles: 5, verifyTrack: true })] }))).toEqual([]);
    expect(ids(facts({ configs: [config({ trackOffFiles: 5, sync: false })] }))).toEqual([]);
    const [finding] = setupFindings(facts({ configs: [config({ trackOffFiles: 3 })] }));
    expect(finding.found).toContain("3 of the files played this week");
    expect(finding.go).toBe("configs");
  });

  it("says when picture subtitles would never be read: the switch on while the file's languages are left out", () => {
    expect(ids(facts({ configs: [config({ readPictures: true })] }))).toEqual(["pictures-skipped:1a2b3c4d/aaaaaa"]);
    expect(ids(facts({ configs: [config({ readPictures: true, textEmbeddedOnly: true })] }))).toEqual([]);
    expect(ids(facts({ configs: [config({ readPictures: true, skipEmbedded: false })] }))).toEqual([]);
  });

  it("says when a key is refused in a fifth of its week's calls, and not for a few", () => {
    const key = { id: "subdl:ab12", service: "subdl", weekCalls: 50, refused: 12 };
    expect(ids(facts({ keys: [key] }))).toEqual(["key-refused:subdl:ab12"]);
    expect(setupFindings(facts({ keys: [key] }))[0].title).toBe("A SubDL key is often refused");
    expect(ids(facts({ keys: [{ ...key, refused: 5 }] }))).toEqual([]);
    expect(ids(facts({ keys: [{ ...key, weekCalls: 6, refused: 4 }] }))).toEqual([]);
  });

  it("says when OpenSubtitles' machine translations can't be left out for want of the server's key", () => {
    const uses = config({ openSubtitles: true });
    const found = setupFindings(facts({ configs: [uses] }));
    expect(found.map((x) => x.id)).toEqual(["opensubtitles-key"]);
    expect(found[0].found).toContain("Living room leaves machine translations out and uses OpenSubtitles");
    expect(found[0].go).toBe("settings");
    // Said once for the server, however many configurations it is true of.
    expect(setupFindings(facts({ configs: [uses, config({ id: "9z8y7x6w/bbbbbb", name: "Phone", openSubtitles: true })] }))[0].found).toContain("2 configurations leave");
    // The key set, machine translations allowed, or OpenSubtitles not among the sources: nothing.
    expect(ids(facts({ openSubtitlesKey: true, configs: [uses] }))).toEqual([]);
    expect(ids(facts({ configs: [config({ openSubtitles: true, allowMachine: true })] }))).toEqual([]);
    expect(ids(facts())).toEqual([]);
  });

  it("says when anime is played without an AniDB client, and when AniDB has stopped answering one", () => {
    expect(ids(facts({ animeLookups: 14 }))).toEqual(["anidb-missing"]);
    expect(setupFindings(facts({ animeLookups: 1 }))[0].found).toContain("looked up 1 time this week");
    // No anime played, or a client that answers: nothing.
    expect(ids(facts({ animeLookups: 0 }))).toEqual([]);
    expect(ids(facts({ animeLookups: 14, anidb: { configured: true, stoppedForMs: 0 } }))).toEqual([]);
    const stopped = setupFindings(facts({ animeLookups: 14, anidb: { configured: true, stoppedForMs: 5 * 3_600_000 + 1 } }));
    expect(stopped.map((x) => [x.id, x.level])).toEqual([["anidb-stopped", "warn"]]);
    expect(stopped[0].found).toContain("another 6 h");
  });

  it("names a configuration without a name by its id, and keeps one id a finding and configuration", () => {
    const found = setupFindings(facts({ configs: [config({ name: null, readPictures: true }), config({ id: "9z8y7x6w/bbbbbb", name: "Phone", readPictures: true })] }));
    expect(found.map((x) => x.title)).toEqual(["1a2b3c4d/aaaaaa: picture subtitles are never read", "Phone: picture subtitles are never read"]);
    expect(new Set(found.map((x) => x.id)).size).toBe(2);
  });

  it("names what a configuration lacks when a played file was in none of its lists", () => {
    // Nothing missed, or missed with everything in place: nothing to say.
    expect(ids(facts({ configs: [config({ fileLookups: 40 })] }))).toEqual([]);
    expect(ids(facts({ configs: [config({ fileLookups: 40, inNoList: 3 })] }))).toEqual([]);
    const unsigned = setupFindings(facts({ configs: [config({ syncPassword: false, fileLookups: 40, inNoList: 3, inNoListNoSignIn: 3 })] }));
    expect(unsigned.map((x) => [x.id, x.level, x.go])).toEqual([["file-in-no-list:1a2b3c4d/aaaaaa", "warn", "configs"]]);
    expect(unsigned[0].found).toContain("3 of the 40 files played this week were in none of the lists");
    expect(unsigned[0].fix).toContain("ID and password");
    const alone = setupFindings(facts({ configs: [config({ fileLookups: 12, inNoList: 1, inNoListNoOtherUrl: 1 })] }));
    expect(alone[0].found).toContain("1 of the 12 files played this week was in none");
    expect(alone[0].found).toContain("no other install URL is saved here");
    // Which app played it isn't known, so each step is named for the app it serves.
    expect(alone[0].fix).toContain("If it is played from Stremio");
    expect(alone[0].fix).toContain("If it is played through AIOMetadata");
    // Without sync there is no list to be in.
    expect(ids(facts({ configs: [config({ sync: false, syncPassword: false, inNoList: 2, inNoListNoSignIn: 2 })] }))).toEqual([]);
  });
});
