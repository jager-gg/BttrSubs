# Changelog

Each version is a tag (`v1.0.0`) with an image on GitHub's registry (`ghcr.io/jager-gg/bttrsubs:1.0.0`, `:1.0`, `:1` and `:latest`). Versions follow [semantic versioning](https://semver.org): a major version can need a step when upgrading, and its section says which.

## [1.6.6]

Ads and credits are taken out of subtitles, and several fixes for finding and timing them. Nothing to do when upgrading.

- **New switch, "Remove ads and credits":** on by default. Lines with a web address, lines that credit who made the subtitle, and watermarks are taken out. Credits are recognised in 34 languages. The timing stays the same.
- **OpenSubtitles:** a download that comes back empty is fetched from another source instead of failing. With an OpenSubtitles API key set, the key downloads it as a last resort; the dashboard has a switch for this and shows how many of the day's downloads are used.
- **Anime films and OVAs listed among a show's specials:** subtitles are now looked for under the film's own entry.
- **Anime:** a subtitle named for another season's entry is no longer taken for the playing episode.
- **Files whose subtitles can't be read from their index:** dub captions are now found and timed on them, songs are placed by the file's own lines, and a wrong subtitle is no longer accepted on a few chance matches.
- **Dub captions:** closer timing after a mid-episode break.
- **Songs:** syllable-by-syllable karaoke no longer runs past the end of the song.

## [1.6.5]

- **Smaller image:** ffmpeg and ffprobe are now built with only what BttrSubs uses. The image is about 300 MB smaller. Contributed by oOflyeyesOo.
- **Files with no subtitles of their own:** these are timed by their audio, and the first subtitle you load now waits a few seconds for that instead of arriving untimed.
- **MP4 files:** their header is read once, in one request, where it used to take ten or more. First plays start their sync several seconds sooner.
- **Sync:** on a file whose own subtitles are off its audio, the listed subtitle is no longer replaced by another one that follows those subtitles.

## [1.6.4]

Signs and songs arrive on the first play, songs can keep their own fonts, and several sync fixes. Nothing to do when upgrading.

- **Signs and songs, faster:** for dubbed anime, signs and songs are found in seconds on a first play, and the release that had them is tried first for the next episodes.
- **New switch, "Songs in their own fonts":** off by default. On, opening and ending songs are sent with the fonts they were made in, for players that read fonts carried in a subtitle.
- **Songs:** a dub's opening and ending lyrics are timed to your file's own song lines.
- **Sync:** the first minutes of a subtitle timed in parts no longer land seconds off. Another episode's subtitle is refused where it passed before. A subtitle that is on the voices is no longer swapped for one that follows a file's off-audio track.
- **Stability:** fixed a crash while reading a file's audio from hosts that close the connection after each answer.
- **Settings:** how long the cache and the file readings are kept can now be set.

## [1.6.3]

Nothing to do when upgrading.

- **Anime:** fixed subtitles not being found for titles whose catalog entry had been merged into another. These titles are now resolved to the correct entry.
- **Sync:** a file whose full subtitle track is wrongly marked as "forced" is now timed by that track, so subtitles sync on it.

## [1.6.2]

Subtitles stay in sync on files whose own subtitles are off the audio. Nothing to do when upgrading.

- **Sync:** some files carry subtitles that are off their own audio, and other subtitles were timed by them. BttrSubs now listens to a little of the audio when it sees a sign of this, and times your subtitles by the voices instead.
- **New switch, "Check the file's subtitles against its audio":** off by default. Turn it on if subtitles on your files are often a few seconds off: the audio is then checked more often, about 90 seconds of it per file.
- **Songs:** opening and ending songs in styled subtitles are timed to your file's own song lines.

## [1.6.1]

Nothing to do when upgrading.

- **Subtitles:** fixes for right-to-left punctuation and for first-play sync in Jellyfin apps.
- **Dashboard:** Setup and Activity say more about what was played and what couldn't be found.
- **Docs:** a new cache setting to turn on if you run your own AIOStreams.

## [1.6.0]

Subtitles sit closer on your file, picture subtitles can be read as text, and the dashboard checks your setup. Nothing to do when upgrading.

- **The closest subtitle:** when the best-ranked subtitle syncs but sits loosely on your file, the ones ranked after it are tried and the closest takes its place. What fitted is remembered for the season and tried first.
- **Picture subtitles as text:** with "Read picture subtitles when nothing else fits" on, a language your file has only as picture subtitles (PGS) is read into text when no subtitle syncs for it. Read once in the background, listed from the next time you open the file. Languages written in Latin letters. Off unless you turn it on.
- **Don't count picture subtitles:** a new switch for "Skip languages the file already has". On, a language the file has only as picture subtitles is still listed, so you get a text subtitle for it.
- **Setup:** a new dashboard section that names what in your setup works against what it is set to do, with the change that settles it: an addon timeout in AIOStreams too short, files that open too late for their first list, switches that cancel each other, a missing OpenSubtitles key or AniDB client, a key often refused. A badge counts what there is to look at. It takes number key `6`; Settings moves to `7`.

## [1.5.0]

More subtitles sync. Nothing to do when upgrading.

- **Other releases:** a subtitle made for another release is timed by the words it shares with one already synced.
- **Longer openings:** files with no subtitle track sync even when a subtitle is up to two minutes off.
- **Tracks off the voices:** when a file's own subtitle track is off the voices, every subtitle follows the voices.
- **Not synced:** tracks that can't be timed say so.
- **Fewer "Auto sync" labels:** a file whose audio was heard before is timed right away.
- **Dashboard:** cleared errors stay viewable, Activity fits more rows, and What's new shows the full notes.
- **Setup:** warns before dropping a look you didn't add.

## [1.4.0]

More subtitles sync, and timing is faster. Nothing to do when upgrading.

- **More subtitles sync:** subtitles made for another frame rate or another cut, and loose translations, are timed where they were refused.
- **Files whose own subtitle track is off the voices:** every language is timed to the voices, not to that track.
- **Faster:** timing a subtitle takes about half the time, and a first list for anime waits on fewer sources.
- **A subtitle site that stops answering** no longer leaves an empty track: the next subtitle takes its place, or the track says why.
- **Signs & songs:** found through TsukiHime first, and song lyrics no longer overlap.
- **Right-to-left subtitles:** punctuation stays on the correct side in styled tracks, and signs keep their order.
- **Skip languages the file already has** counts picture subtitles (Blu-ray PGS, DVD) too, not only text tracks.
- **Slow-opening files:** `FILE_WAIT_MS` lets a first list wait longer for the file, so its tracks show their real status. Off unless set.

## [1.3.0]

New: songs with English Dub from more releases, and karaoke that no longer runs together. Changed: which styling a subtitle gets when more than one applies. Fixed: an English Dub track left empty when its dub captions were another episode's, anime played through a Jellyfin server left unsynced, and files with a very long header. Nothing to do when upgrading: subtitles are timed again the next time they are played.

- **Songs set like dialogue:** a release that writes its opening and ending lyrics in a plain style, not a song style, has them shown with English Dub too, where the dub is quiet over them.
- **Karaoke that doesn't run together:** a song set syllable by syllable in a font your player doesn't have is laid out again in one it has, so the syllables no longer overlap or drift apart.
- **One order for styling:** a subtitle's own styling comes first (with Keep the subtitle's own styling), then your file's style, then your style's look, then the plain look. With Keep the subtitle's own styling off, a subtitle's lines take the next one down, where a height-only style left its own styling in place.
- **Dub captions that don't fit:** where the dub captions found for an episode aren't that episode's, English closed captions from another upload are tried in their place, and listed as English CC when they fit the voices. The track said no subtitle fits the file.
- **Anime through a Jellyfin server:** a server that lists an anime's streams by its Kitsu id and asks for subtitles by its IMDb id left the playing file unfound, and its subtitles untimed. The file is now looked for by the Kitsu id too, where the list by the IMDb id lacks it.
- **Files with a very long header** (hundreds of sign styles in their subtitle tracks) are read to where the header ends, where they went unsynced.
- **Add to AIOStreams** works only from the page that just saved the configuration, not from its install URL alone.

## [1.2.1]

Fixed: subtitles timed by the audio on a file whose own subtitle track is far off its voices, and Remove sound descriptions in captions that name every speaker. Nothing to do when upgrading: subtitles are timed again the next time they are played.

- **A file whose own subtitle track is far off its voices:** a subtitle timed by the audio there keeps that timing. It was then pulled toward the file's own lines, up to 0.9 s a line, and in the list a subtitle that fit those lines (and so was off the voices with them) could take its place.
- **Remove sound descriptions in captions that name every speaker** ("Mary: …", "Guard #2: …"): those names go too, and so do the sounds in parentheses at the start or end of a speaker's line. Every other subtitle is cleaned as before.

## [1.2.0]

New: two more places to find anime subtitles, and a bigger Style step. Fixed: a subtitle that holds two episodes. Nothing to do when upgrading. A configuration saved with the new style options doesn't open in 1.1.0, so going back means making it again.

- **TsukiHime and aninzb as sources:** the subtitle tracks anime releases carry, in every language you pick, and the dub's captions where a release has them. No key; both are on unless you turn them off.
- **A pace for each service:** requests to a service that limits how often one address may ask it wait their turn, and stop for as long as the service says when it answers that it was asked too often.
- **Style, more to change:** italics, letter spacing, the top or the bottom of the picture, how solid the box is, and any font by its name.
- **A style for one language:** a look can apply to one language only, beside the looks for everything, a series or one title.
- **Your file's subtitle style for every language,** where it was English only.
- **The Style step redrawn:** the preview stays in view with the looks under it, a light and a dark scene to check a look against, a line of your own to try, and Reset in the heading.
- **A subtitle that holds two episodes** is timed by the part that is the playing file's, where it was sent as it came.

## [1.1.0]

New: a check of a file's own subtitle track against its voices, timing that starts before the slowest source answers, and more languages to pick in Setup. Fixed: timing changes placed in too short a pause, lines shown together, and files and packs that weren't found or opened. Nothing to do when upgrading: subtitles are timed again the next time they are played.

- **A timing change in the right pause:** where a subtitle's shift changes mid-episode and the later lines move earlier, the change now sits in a pause long enough for it. In a shorter one, the lines after it landed on the lines before it and ran late for a scene.
- **No two lines on screen that weren't written so:** a line that would stay up into the next one after retiming ends where the next begins.
- **A file whose own subtitle track is off its voices:** a subtitle made for the playing release is checked against a little of the audio when the file's track moves it by a second or more, and is served as it came when that is what the voices say.
- **English Dub on a subtitle that steps:** the voices are heard in each stretch of the timing, so a stretch is no longer moved by another one's voices.
- **"Synced" on the first list more often:** timing starts 2 s before the list's time ends, on what has answered, so one slow source no longer leaves every track saying "Auto sync".
- **Usenet releases:** a release AIOStreams lists under the name of the file inside it, once opened, is found when the player still names it by its NZB.
- **Subtitle packs that list one file name twice** open, where the whole pack failed.
- **Setup's languages:** Portuguese (Brazil) beside Portuguese (Portugal), and Chinese (Simplified and Traditional), Hindi, Swedish, Danish, Finnish, Norwegian, Romanian, Greek, Hebrew, Hungarian, Czech, Ukrainian, Thai and Filipino as chips. Plain Spanish is no longer a chip beside its two kinds; a configuration that has it keeps it.
- **The Errors page** says in its own words when AIOStreams' list didn't hold the playing file, and when a subtitle pack couldn't be opened.

## [1.0.0]

The first release of BttrSubs: a self-hosted subtitle addon for AIOStreams that finds subtitles for the episode you're playing and retimes each one to your exact file.

- **Timed to your file:** by the file's own subtitle track where it has one and by its speech where it doesn't. Only the file's header and index are read, and what is read is kept, so a second play costs nothing.
- **Timing that changes mid-file:** a subtitle made for another cut (a broadcast's shorter opening and ad breaks, a different frame rate) is timed in stretches, each with its own shift.
- **The right subtitle:** one written in another language than it is listed under, made for another episode, or fitting nothing in the file is left out; a file that can't be found says so in one line instead of sending untimed subtitles.
- **One subtitle per language,** or two or three if you ask; the others stand behind the listed one and take its place when it can't be synced.
- **Sources:** SubSource, SubDL and Wyzie Subs with your keys; OpenSubtitles, TheSubtitleDB, Gestdown and Anime Tosho without one; Subtitle Cat if you turn it on; any subtitle addon you add; and a folder of your own subtitles on the server (`CAPTIONS_DIR`).
- **English Dub for anime:** the dub's captions are listed first for a file with English audio, with a release's signs & songs in the same track if you turn that on.
- **Anime numbering:** long shows numbered straight through, seasons filed under their own name, and season packs are matched to the episode playing, from the public anime lists and, as an option, AniDB.
- **Style:** keep a subtitle's own styling, pick a look, use the style of the subtitles inside your file, or remove sound descriptions.
- **A configure page** that saves everything into your install URL, encrypted, and can add it to your AIOStreams for you.
- **A dashboard** at `/dashboard`: whether it's doing its job this week, each API key against its limits, the activity and errors with how every sync was made, each configuration (rename, pause, configure, delete, copy its install URL), and server settings that change without a restart. It opens as an app from a phone's Home Screen.
- **Logs and diagnostics:** the server's log is kept a week in the cache volume, and Copy diagnostics copies a request in full for a bug report.
- **Updates:** the sidebar says what's new in the running version and when a newer one is out, from a once-a-day check of GitHub's releases that sends nothing about the server (`UPDATE_CHECK` turns it off).
- **Debug marking** (`dist/debugMark.js`), so testing stays out of the dashboard's numbers.
- **Images for amd64 and arm64** on GitHub's registry, so installing and updating need no build, and image updaters such as Watchtower work.
