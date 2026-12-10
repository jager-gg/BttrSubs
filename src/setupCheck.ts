/**
 * What in a server's setup, or a configuration's, works against what it is set to do: each finding
 * a fact this server can see for itself, with what it costs and the one change that settles it.
 */

/** One thing found. `link`: the configuration it is about, when it is one's; `go`: where it is changed. */
export interface SetupFinding {
  /** What kind it is, and of which configuration: the same finding keeps its id, so one set aside stays set aside. */
  id: string;
  link?: string;
  level: "warn" | "note";
  title: string;
  /** What was found, with its numbers. */
  found: string;
  /** The change that settles it. */
  fix: string;
  /** The dashboard's page it is changed on; unset for a change made in the server's own environment. */
  go?: "settings" | "configs" | "keys";
}

export interface SetupFacts {
  listBudgetMs: number;
  fileWaitMs: number;
  defaultFileWaitMs: number;
  maxFileWaitMs: number;
  /** The week's lists for a playing file with tracks, and those of them that went out before the file was read. */
  listsWithFile: number;
  listsFileLate: number;
  /** The server has OpenSubtitles' own API key (OPENSUBTITLES_API_KEY). */
  openSubtitlesKey: boolean;
  /** The week's calls to the sources that only anime is looked up in: more than none means anime is played here. */
  animeLookups: number;
  /** The AniDB client: set or not, and for how long AniDB has stopped answering it (0: it answers). */
  anidb: { configured: boolean; stoppedForMs: number };
  configs: Array<{
    id: string;
    name: string | null;
    sync: boolean;
    /** Its AIOStreams password is kept here, so this server can read and set its own entry there. */
    syncPassword: boolean;
    /** The timeout of this server's entry in its AIOStreams, as last read; undefined when not read. */
    entryTimeoutMs?: number;
    hideUnsynced: boolean;
    readPictures: boolean;
    /** The file's own track is checked against its audio whenever it moves a listed subtitle, and the week's played files whose track was found off its voices. */
    verifyTrack: boolean;
    trackOffFiles?: number;
    skipEmbedded: boolean;
    textEmbeddedOnly: boolean;
    /** OpenSubtitles is among its sources, and whether machine translations may be picked. */
    openSubtitles: boolean;
    allowMachine: boolean;
    /** The week's playing files looked for in its AIOStreams, and those of them no list named. */
    fileLookups?: number;
    inNoList?: number;
    /** Of those, the ones looked for with no ID and password kept, and the ones with nothing but its own install URL to ask with (no linked app, no other URL saved). */
    inNoListNoSignIn?: number;
    inNoListNoOtherUrl?: number;
  }>;
  keys: Array<{ id: string; service: string; weekCalls: number; refused: number }>;
}

/** The entry's timeout must be this much over the list's time and its wait for the file (AIOStreams drops a whole list that answers past it). */
const ENTRY_MARGIN_MS = 1000;
/**
 * Lists that went out before their file was read are worth a longer wait from this share of at least
 * this many. Calibration (a week of one server's lists, 172 with a playing file): 47 went out with a
 * track still unchecked, on files that took 7.8 to 15.6 s to open against a wait of 1.5 s.
 */
const LATE_SHARE = 0.1;
const LATE_LISTS = 20;
/** A key refused in this share of at least this many of the week's calls. */
const REFUSED_SHARE = 0.2;
const REFUSED_CALLS = 10;

/**
 * A configuration with this many of the week's played files carrying a track off its voices plays such
 * releases: one file can be a one-off, a second says there are more that show no sign.
 */
const TRACK_OFF_FILES = 2;

/** The sources' names as the dashboard writes them, by the service a key is counted under. */
const SERVICES: Record<string, string> = { subsource: "SubSource", subdl: "SubDL", wyzie: "Wyzie Subs", opensubtitles: "OpenSubtitles" };

const seconds = (ms: number) => `${Math.round(ms / 100) / 10} s`;

export function setupFindings(facts: SetupFacts): SetupFinding[] {
  const out: SetupFinding[] = [];
  const longerWait = facts.fileWaitMs > facts.defaultFileWaitMs;
  const lateShare = facts.listsWithFile ? facts.listsFileLate / facts.listsWithFile : 0;
  const filesLate = facts.listsWithFile >= LATE_LISTS && lateShare >= LATE_SHARE && facts.fileWaitMs < facts.maxFileWaitMs;
  if (filesLate) {
    out.push({
      id: "files-late",
      level: "warn",
      title: "Files often open too late for their first list",
      found: `${facts.listsFileLate} of this week's ${facts.listsWithFile} lists went out before the playing file could be read, so their tracks couldn't say whether they sync. A list waits ${seconds(facts.fileWaitMs)} for a slow file.`,
      fix: `Set FILE_WAIT_MS in the server's environment (${facts.maxFileWaitMs} ms at most) and restart it, then press Add to AIOStreams on each configuration so its timeout there follows.`
    });
  }
  // OpenSubtitles marks its machine translations only in its own API's answers: without the server's key
  // they come through other routes unmarked, and "left out" can't leave them out.
  const unmarked = facts.configs.filter((c) => c.openSubtitles && !c.allowMachine);
  if (unmarked.length && !facts.openSubtitlesKey) {
    out.push({
      id: "opensubtitles-key",
      level: "note",
      title: "Machine translations from OpenSubtitles can't be told apart",
      found: `${unmarked.length === 1 ? `${unmarked[0].name ?? unmarked[0].id} leaves` : `${unmarked.length} configurations leave`} machine translations out and ${unmarked.length === 1 ? "uses" : "use"} OpenSubtitles, but this server has no OpenSubtitles API key: without it OpenSubtitles' machine translations aren't marked, and can be listed.`,
      fix: "Add OpenSubtitles' own API key under Settings (OPENSUBTITLES_API_KEY). One key serves the whole server.",
      go: "settings"
    });
  }
  if (facts.anidb.configured && facts.anidb.stoppedForMs > 0) {
    out.push({
      id: "anidb-stopped",
      level: "warn",
      title: "AniDB has stopped answering this server",
      found: `Its client is refused for another ${Math.ceil(facts.anidb.stoppedForMs / 3_600_000)} h, so anime seasons aren't told apart by AniDB's titles meanwhile.`,
      fix: "Check the client's name and version under Settings against the ones registered at AniDB.",
      go: "settings"
    });
  } else if (!facts.anidb.configured && facts.animeLookups > 0) {
    out.push({
      id: "anidb-missing",
      level: "note",
      title: "Anime is played here without an AniDB client",
      found: `Anime was looked up ${facts.animeLookups} ${facts.animeLookups === 1 ? "time" : "times"} this week. With an AniDB client its seasons are told apart by their titles; without one a later season's subtitle is more often missed or another season's taken.`,
      fix: "Register a client at AniDB and set its name and version under Settings (ANIDB_CLIENT, ANIDB_CLIENT_VER).",
      go: "settings"
    });
  }
  for (const c of facts.configs) {
    const who = c.name ?? c.id;
    const need = facts.listBudgetMs + facts.fileWaitMs + ENTRY_MARGIN_MS;
    // A player's own list is reached with what the configuration holds for it: a file in no list this
    // server got, in a configuration that lacks one of those, names the one to add.
    const missed = c.inNoList ?? 0;
    const unsigned = c.inNoListNoSignIn ?? 0;
    const unlinked = c.inNoListNoOtherUrl ?? 0;
    if (c.sync && missed > 0 && (unsigned > 0 || unlinked > 0)) {
      const looked = Math.max(c.fileLookups ?? 0, missed);
      const share = `${missed} of the ${looked} ${looked === 1 ? "file" : "files"} played this week ${missed === 1 ? "was" : "were"} in none of the lists AIOStreams gave this server, so nothing could be synced to ${missed === 1 ? "it" : "them"}.`;
      out.push({
        id: `file-in-no-list:${c.id}`,
        link: c.id,
        level: "warn",
        title: `${who}: some played files aren't found`,
        found: unsigned > 0
          ? `${share} No AIOStreams ID and password are kept for this configuration, so only its own install URL's list is asked for.`
          : `${share} Its AIOStreams account has no linked app and no other install URL is saved here, so the list a player chose from can't be asked for.`,
        fix: unsigned > 0
          ? "Open the configuration, enter the AIOStreams ID and password on the Sync step and save."
          : "If it is played from Stremio, link the account in AIOStreams: Save & Install, Linked accounts, Link an account, Stremio, then Push. If it is played through AIOMetadata's Jellyfin server, paste that server's stream addon URL on the configuration's Sync step.",
        go: "configs"
      });
    }
    if (c.sync && c.entryTimeoutMs !== undefined && c.entryTimeoutMs < need) {
      out.push({
        id: `entry-timeout:${c.id}`,
        link: c.id,
        level: "warn",
        title: `${who}: the addon's timeout in AIOStreams is too short`,
        found: `Its timeout there is ${seconds(c.entryTimeoutMs)}; a list here can take ${seconds(need - ENTRY_MARGIN_MS)}. AIOStreams drops a whole list that answers past its timeout${longerWait ? ", so the longer wait for slow files isn't used for this configuration" : ""}.`,
        fix: `Open the configuration and press Add to AIOStreams, or set the addon's Timeout there to ${need + 500} ms.`,
        go: "configs"
      });
    }
    if (c.sync && !c.syncPassword && longerWait) {
      out.push({
        id: `no-password:${c.id}`,
        link: c.id,
        level: "note",
        title: `${who}: the longer wait for slow files isn't used`,
        found: `FILE_WAIT_MS is ${seconds(facts.fileWaitMs)}, but no AIOStreams password is kept for this configuration, so this server can't see that its timeout there allows it.`,
        fix: "Open the configuration, enter the AIOStreams password on the Sync step and save.",
        go: "configs"
      });
    }
    if (c.sync && c.hideUnsynced && !longerWait && !filesLate) {
      out.push({
        id: `synced-only-wait:${c.id}`,
        link: c.id,
        level: "note",
        title: `${who}: a track can be listed before it is known not to sync`,
        found: `Only subtitles that sync is on, and a list waits ${seconds(facts.fileWaitMs)} for a slow file. A file that opens later has its tracks listed unchecked; one that then fits nothing says so when picked.`,
        fix: `Set FILE_WAIT_MS in the server's environment (${facts.maxFileWaitMs} ms at most) and restart it, then press Add to AIOStreams on this configuration.`
      });
    }
    const off = c.trackOffFiles ?? 0;
    if (c.sync && !c.verifyTrack && off >= TRACK_OFF_FILES) {
      out.push({
        id: `track-off:${c.id}`,
        link: c.id,
        level: "note",
        title: `${who}: some files' own subtitles are off their audio`,
        found: `The subtitles inside ${off} of the files played this week were off the audio, so they timed other subtitles off it too. Each was caught by a sign: a subtitle named for the release that didn't fit, or audio already heard. A file of the kind with no such sign goes unchecked.`,
        fix: `Open the configuration and turn on "Check the file's subtitles against its audio". It reads about 90 seconds of a file's audio, once per file.`,
        go: "configs"
      });
    }
    if (c.readPictures && c.skipEmbedded && !c.textEmbeddedOnly) {
      out.push({
        id: `pictures-skipped:${c.id}`,
        link: c.id,
        level: "warn",
        title: `${who}: picture subtitles are never read`,
        found: "Read picture subtitles when nothing else fits is on, but a language the file has as pictures is left out of its lists, so no read starts for it.",
        fix: "Turn on Don't count picture subtitles, or turn off Skip languages the file already has.",
        go: "configs"
      });
    }
  }
  for (const key of facts.keys) {
    if (key.weekCalls >= REFUSED_CALLS && key.refused / key.weekCalls >= REFUSED_SHARE) {
      out.push({
        id: `key-refused:${key.id}`,
        level: "warn",
        title: `A ${SERVICES[key.service] ?? key.service} key is often refused`,
        found: `${key.refused} of its ${key.weekCalls} calls this week were refused.`,
        fix: "See its limits under Keys: a key shared by several configurations runs out sooner.",
        go: "keys"
      });
    }
  }
  return out;
}
