<p align="center">
  <img src="assets/bttr-subs-logo-512.png" alt="" width="104" height="104">
</p>

<h1 align="center">BttrSubs</h1>

<p align="center"><b>Smooth, buttery subtitles. Synced better.</b></p>

<p align="center">
  <a href="https://github.com/jager-gg/BttrSubs/actions/workflows/test.yml"><img alt="Tests" src="https://github.com/jager-gg/BttrSubs/actions/workflows/test.yml/badge.svg"></a>
  <a href="https://github.com/jager-gg/BttrSubs/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/jager-gg/BttrSubs?label=release&color=e3b440"></a>
  <a href="https://github.com/jager-gg/BttrSubs/pkgs/container/bttrsubs"><img alt="Image on ghcr.io" src="https://img.shields.io/badge/image-ghcr.io%2Fjager--gg%2Fbttrsubs-15171b"></a>
  <a href="LICENSE"><img alt="License: AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-e3b440"></a>
</p>

<p align="center">
  <img src="docs/images/configure.png" alt="Setup: its first step, with a subtitle sliding into line with the voices" width="49%">
  <img src="docs/images/dashboard.png" alt="The dashboard's Activity: a downloaded subtitle's record, with how it was timed and how well it fits" width="49%">
</p>

BttrSubs is a self-hosted subtitle addon for [AIOStreams](https://github.com/Viren070/AIOStreams). It finds subtitles for what you're playing and retimes each one to your exact file. It was built for anime watched in English dub, and it works for any film or series.

## Features

- **Synced to your file.** BttrSubs reads the timing of the subtitles inside the file you're playing and moves each subtitle it downloads to match. A file with no subtitles of its own is timed by the speech in its audio.
- **English Dub captions.** Written from the English dub, so the words match the voices. When none exist, BttrSubs uses official English closed captions, and when the captions found don't fit your file, it takes closed captions from another upload instead.
- **Regular English.** A separate choice, for watching in the original language.
- **Other languages.** For any other language you pick, you get its best subtitle. Official translations rank first, and machine translations are left out unless you allow them.
- **Many sources.** Subtitles come from SubSource, SubDL, Wyzie Subs, OpenSubtitles, TheSubtitleDB, Gestdown, Anime Tosho, TsukiHime, aninzb and Subtitle Cat, plus up to 3 other Stremio subtitle addons, all ranked together.
- **Your own subtitles.** A subtitle no site has can go in a folder on the server, and it is offered like the rest.
- **A configuration per person.** Each person has their own configuration, with their own keys, encrypted into their install URL.
- **Dashboard.** It shows what was played, errors, API limits per key and each configuration, and lets you change settings without a restart. It works on a phone.

How matching, ranking and syncing work is in [docs/how-it-works.md](docs/how-it-works.md).

## Requirements

- Docker with Compose.
- AIOStreams, your own or a public instance. BttrSubs uses it to find the file you're playing, so each person needs an AIOStreams configuration.
- An address that AIOStreams and your players can reach. Use HTTPS if Stremio apps will use it: Stremio's web app only loads subtitles over HTTPS.
- Optional: a free [SubSource](https://subsource.net/api), [SubDL](https://subdl.com/panel/api) or [Wyzie Subs](https://sub.wyzie.io/redeem) key per person. The other sources need no key.

BttrSubs uses about 30 MB of memory when idle. Most .mkv files are timed from their index, which is about 1 MB and takes about a second. Other files take about 10 seconds of CPU and a read of roughly 14% of the file.

BttrSubs has no telemetry: it reports nothing about your server, its configurations or what was played. ONNX Runtime, the library that runs the speech model and the one that reads picture subtitles, sends usage data to Microsoft by default. BttrSubs turns that off (`ORT_DISABLE_TELEMETRY=1`) in its image and in its code, so it is off however you run it.

## Installation

BttrSubs is published as an image (`ghcr.io/jager-gg/bttrsubs`, amd64 and arm64). You need the compose file and the settings file:

```bash
git clone https://github.com/jager-gg/BttrSubs.git
cd BttrSubs
cp .env.example .env
cp docker-compose.example.yml docker-compose.yml
```

Edit `.env`:

```bash
CONFIG_SECRET=        # openssl rand -hex 32
PUBLIC_BASE_URL=https://subs.example.com
OWN_AIOSTREAMS=https://aiostreams.example.com
ADMIN_PASSWORD=       # required, for the dashboard
ADDON_PASSWORD=       # optional, for /configure
```

Start it:

```bash
docker compose up -d
```

Then open `<PUBLIC_BASE_URL>/configure`.

To build it yourself, swap `image` for `build: .` in `docker-compose.yml` (both lines are there) and run `docker compose up -d --build`. The tests run during the build, so a broken build never starts.

## Setting up a configuration

Open `/configure` and follow its six steps.

### 1. Connect AIOStreams

Enter three things:

| Field | What to enter |
|---|---|
| Address | The address you open AIOStreams at |
| UUID | In AIOStreams: **Save & Install → Your UUID** |
| Password | The password of that AIOStreams configuration |

BttrSubs signs in when you leave a field, then shows what each kind of app needs:

| Where you watch | What it needs |
|---|---|
| The AIOStreams app, or Jellyfin apps connected to AIOStreams | Nothing more |
| Stremio, or apps that use Stremio addons | A linked account. In AIOStreams: **Save & Install → Linked accounts → Link an account → Stremio**, then **Push** |
| Jellyfin apps connected to AIOMetadata | The URL from AIOMetadata: **Jellyfin → Make titles play → Stream addon for everyone** |

BttrSubs keeps the password encrypted inside your install URL and sends it only to your AIOStreams. It changes nothing in AIOStreams unless you press **Add to AIOStreams** on the last step, and only the page that just saved the configuration can do that, so someone who has only your install URL can't.

If you run your own AIOStreams, set **Pipeline cache TTL** and **Stream cache TTL** to `60` in its admin settings: the first gets BttrSubs the list your player chose from, the second keeps its lookup from searching your addons and indexers a second time. [docs/aiostreams.md](docs/aiostreams.md) explains why each of these is needed.

### 2. Choose your sources

OpenSubtitles, TheSubtitleDB, Gestdown, Anime Tosho, TsukiHime and aninzb need no key and start switched on. BttrSubs asks the last three for anime only. Add a SubSource, SubDL or Wyzie Subs key to search those too, and paste the manifest URL of any other subtitle addon you use.

Subtitle Cat starts switched off. It finds uploads the other sites lack, such as fan translations, but only by name, so one of its subtitles is listed only after it has synced to your file.

### 3. Pick your languages

- **English Dub:** captions written from the English dub, for watching dubbed.
- **English:** regular subtitles, for watching in the original language.
- **Any other language:** its best subtitle.

### 4. Set your filters

| Switch | Starts | When it's on |
|---|---|---|
| Skip languages the file already has | On | A language the file already has full subtitles in is left out. English Dub is always listed |
| Don't count picture subtitles | Off | For the switch above: a language the file has only as picture subtitles (PGS, VobSub) is still listed |
| Read picture subtitles when nothing else fits | Off | Where no subtitle syncs for a language and the file has it only as picture subtitles (PGS), they are read into text once and listed from the next time the file is opened. Languages written in Latin letters |
| Check the file's subtitles against its audio | Off | Some releases carry subtitles that are off the audio themselves, and time every other subtitle off it. On: whenever the file's subtitles move a listed subtitle by a second or more, about 90 seconds of its audio is heard, once per file, and subtitles are timed by the voices where the file's own are off them. Off: only where a subtitle named for your release is moved, or a file of the same release was found off before |
| Machine and AI translations | Off | They can be picked too, ranked below every other subtitle |
| Only subtitles that sync | Off | A subtitle that can't be synced to your file is left out, instead of listed as not synced. One still being checked when the list goes out stays listed |

You also choose whether hearing-impaired subtitles are included, left out or the only ones picked, and how many subtitles each language lists.

### 5. Choose how they look

| Switch | Starts | When it's on |
|---|---|---|
| Keep the subtitle's own styling | On | A subtitle uploaded as ASS keeps its fonts, colours and positions, before the file's style or a style. Off sends it as plain text, in the file's style or a style when one applies |
| Remove ads and credits | On | Lines with a web address, lines that credit who made the subtitle, and watermarks are taken out. The timing stays the same |
| Remove sound descriptions | Off | [door creaks], (laughs), sung ♪ lines and speaker names like JOHN: are taken out, and Mary: too in captions that name every speaker. The timing stays the same |
| Signs & songs with English Dub | Off | Anime only. The on-screen text and song lines a fan release typesets are shown with English Dub, timed to your file. Needs a player that shows ASS |
| Use your file's subtitle style | Off | Subtitles take the font, size and colours of the subtitles inside your file, in place of a style's look. One that keeps its own styling keeps it |

Below the switches you can add **styles**: a look, a height on screen, or both, for all subtitles, anime, series, films or one show.

[docs/configuration.md](docs/configuration.md#switches-in-detail) describes each switch in full.

### 6. Name it and create

Create the configuration, then press **Add to AIOStreams**: BttrSubs adds itself to your AIOStreams as a subtitle addon. To do it by hand instead, open **Addons → Add addon → Custom** in AIOStreams, paste the install URL as the Manifest URL, tick **Subtitles** under Resources, and set **Timeout** to the number the configure page names (11,000 ms unless `LIST_BUDGET_MS` is changed). AIOStreams drops a list that takes longer than its timeout.

To change settings later, click **Reconfigure** on BttrSubs in AIOStreams. Saved keys are kept unless you replace them, and the install URL stays the same.

To share the server, give people `<PUBLIC_BASE_URL>/configure`, and the `ADDON_PASSWORD` if you set one. Each person uses their own keys and their own AIOStreams.

## Track names

Each track's name in the player says how it is timed:

| Label | Meaning |
|---|---|
| Synced | Timed to the file you're playing |
| Auto sync | Its timing wasn't finished when the list was sent. It is timed by the time it downloads, and says Synced from the next list on |
| Synced by audio | Timed by the voices in the audio, for a file with no subtitles of its own |
| Audio sync | That timing by the voices is still under way |
| Not synced | It couldn't be timed to this file and is sent as it came: it may be made for another cut, or be another episode's |
| No timing word | No playing file was named, so nothing was timed |

`Dub` marks captions of the English dub, `CC` marks official English captions standing in for them, and `Signs` means signs & songs are in the track.

## Settings

Set these in `.env`. Most can also be changed on the dashboard without a restart; the last column says which.

| Variable | Default | What it does | Dashboard |
|---|---|---|---|
| `CONFIG_SECRET` | required | Encrypts each person's configuration into their install URL. 32 or more characters. Changing it breaks every install URL | No |
| `PUBLIC_BASE_URL` | required | The addon's address as AIOStreams and players reach it, without a trailing slash | No |
| `ADMIN_PASSWORD` | required | Password for the dashboard, 8 or more characters. It opens the configure page too | No |
| `ADDON_PASSWORD` | none | Password for the configure page. Without one, anyone who can reach the page can create a configuration | Yes |
| `OWN_AIOSTREAMS` | none | Your AIOStreams' public address | Yes |
| `AIOSTREAMS_BASE` | `OWN_AIOSTREAMS` | Where this container reaches your AIOStreams, if not at its public address. For example `http://aiostreams:3000` on a shared Docker network | Yes |
| `ALLOWED_AIOSTREAMS` | public instances | The other AIOStreams instances accepted, as comma-separated origins. Set it to your own to accept only that one | Yes |
| `OPENSUBTITLES_API_KEY` | none | OpenSubtitles' own API key, one for the whole server. With it, machine translations from OpenSubtitles are recognised and can be left out | Yes |
| `OPENSUBTITLES_API_DOWNLOADS` | `on` | With a key, download a subtitle from OpenSubtitles' own API when nothing else has its file (5 a day, or 100 with the key marked as under development) | Yes |
| `LIST_BUDGET_MS` | `8000` | How long a subtitle list may take before it answers with what it has, in ms | Yes |
| `FILE_WAIT_MS` | `1500` | How much longer a list may wait for a slow-opening file to be read and its tracks timed, in ms | No |
| `MAX_SUBTITLES_PER_LANGUAGE` | `3` | The most subtitles a configuration may list for one language, 1 to 3 | Yes |
| `DAILY_READ_GB` | `20` | The most data read from playing files in a day, across everyone. `0` for no limit | Yes |
| `PRIVATE_STREAM_HOSTS` | none | Hosts on a private network that playing files may be read from, such as a stream proxy on your LAN | Yes |
| `RESULT_CACHE_TTL_SECONDS` | `21600` | How long subtitle search results are cached | Yes |
| `ANIDB_CLIENT`, `ANIDB_CLIENT_VER` | none | An AniDB HTTP API client, used to tell an anime's seasons apart by title | Yes |
| `ANIME_TITLES_DATASET` | `on` | Without an AniDB client, read season titles from the anime-offline-database instead | Yes |
| `CAPTIONS_DIR` | `captions` | The folder of subtitles kept on the server (see [below](#subtitles-kept-on-your-server)) | No |
| `CACHE_DIR` | `cache` in the image, `.cache` outside it | The folder the cache is kept in | No |
| `TIME_ZONE` | `UTC` | The time zone the dashboard shows times in, as an IANA name | Yes |
| `UPDATE_CHECK` | `on` | Once a day, ask GitHub whether a newer release is out, so the dashboard can say so | Yes |
| `LOG_DAYS` | `7` | Days of log files kept in the cache volume. `0` keeps none | Yes |
| `LOG_MAX_MB` | `50` | The most the log files take together | Yes |
| `CACHE_DAYS` | `14` | Days a saved file is kept without use: downloaded and synced subtitles, search results, signs and songs | Yes |
| `READINGS_DAYS` | `60` | Days what was read from a video file is kept without use | Yes |
| `PORT` | `7000` | The port inside the container | No |

[docs/configuration.md](docs/configuration.md) has longer notes on these, including the limits BttrSubs keeps with AniDB and the timeout AIOStreams needs for `LIST_BUDGET_MS`.

## Exposing it

| Path | Used by | Protect it |
|---|---|---|
| `/manifest.json`, `/<token>/manifest.json`, `/<token>/subtitles/…`, `/<token>/download/…`, `/logo.png` | AIOStreams and players | No. These must stay open. An install URL's token is long and encrypted, so it can't be guessed |
| `/configure`, `/<token>/configure` | People creating or editing a configuration | Yes, with `ADDON_PASSWORD` or your proxy's login |
| `/dashboard` | You | Always, with `ADMIN_PASSWORD`. It shows what was played and changes settings |

Signing in lasts 30 days. After 5 wrong passwords from one address, sign-in waits 15 minutes. A reverse proxy is trusted for the visitor's address only when it runs on the same machine or a private network.

With an SSO proxy such as Pangolin or Authelia, you can leave `ADDON_PASSWORD` unset. Let the addon's paths bypass the login and keep the login on everything else. These five path rules are all it needs (in Pangolin: Access Rules, action Bypass Auth, match type Path):

```text
manifest.json
*/manifest.json
*/subtitles/*
*/download/*
/logo.png
```

To keep BttrSubs off the internet, run it on the same Docker network as AIOStreams and set `PUBLIC_BASE_URL=http://bttr-subs:7000`. This works for players that fetch subtitles through a server, such as AIOMetadata for Jellyfin apps. It doesn't work for Stremio apps.

## Subtitles kept on your server

For a subtitle no site has, put the file in the folder the server reads (`CAPTIONS_DIR`). In Docker, mount it read-only: the commented `./captions:/app/captions:ro` line in `docker-compose.example.yml` does that. BttrSubs offers them to every configuration and syncs them to the playing file like any other.

Use one folder per title, named by its IMDb id, and one file per episode or film:

```
captions/tt0000001/S03E02.en.dub.srt   English captions of the dub, season 3 episode 2
captions/tt0000001/S03E02.es.ass       a Spanish subtitle for the same episode
captions/tt0000002/film.en.srt         a film's English subtitle
```

The language is a two or three letter code, and English when left out. `.dub` marks captions that follow the dub's words, which English Dub lists. When you replace a file, the next list picks up the new one. Back this folder up yourself: nothing else holds these files.

## Dashboard

<img src="docs/images/phone.png" alt="The dashboard's Activity on a phone" width="240" align="right">

`/dashboard` needs `ADMIN_PASSWORD`. It has seven sections (keys `1` to `7`):

- **Overview:** a verdict on the last 24 hours, each configuration's requests, the week's figures, CPU and data per day, and each source's week.
- **Keys:** each SubSource, SubDL and Wyzie Subs key against its free plan. Keys show as short hashes.
- **Activity:** every list and subtitle asked for in the last 7 days, with a find box (`/`). Open a row to see how a subtitle was timed and how well it fits the file.
- **Configurations:** each one's languages, sources, AIOStreams, switches and week.
- **Errors:** what failed in plain words, what to do about it, and whether the request still answered with the other sources. Cleared errors stay listed apart for the rest of their week.
- **Setup:** anything in the server's setup, or in a configuration, that works against what it is set to do, with the one change that fixes it. It finds an addon timeout in AIOStreams too short for the list's time, files that often open too late for their first list, switches that cancel each other, a missing OpenSubtitles key where machine translations are left out, a missing AniDB client where anime is played, and keys that are often refused. A badge counts the findings, and you can set one aside.
- **Settings:** the settings marked Yes in the table above, the logs, and clearing the errors or the activity (with Undo).

From **Configurations**, you can:

- Open a configuration in configure to change its settings. Its install URL stays the same.
- Copy its install URL to the clipboard with **Copy install URL**. The page fetches the URL when you press the button, so the URL is never written into the page.
- Rename it. Its install URL stays the same.
- Pause it. Its subtitle lists are empty and its downloads refused until you resume it.
- Delete it, after a confirm step that names it. Its install URL stops working for good, and its usage history stays.

The dashboard never shows an install URL's token or keys. A configuration appears there once it has been used.

The dashboard saves the settings changed on it in the cache volume (`settings.json`). Each one shows whether its value comes from the dashboard, `.env` or the default, and can be reset. A password set there is stored as a hash. Changing it signs out everyone who used the old one, except you. Removing an AIOStreams instance stops the configurations that use it until it's added back.

**What's new and updates.** The sidebar shows what's new in the running version. When a newer release is out, it shows an **Update available** card with the release notes. BttrSubs learns of a release by asking GitHub's public API once a day, and that request sends nothing about your server, its configurations or what was played. Turn it off in Settings or with `UPDATE_CHECK=off`. BttrSubs never updates itself.

**On a phone's home screen.** Add the dashboard or the setup page to the home screen and it opens as an app.

**Testing without skewing the numbers.** Mark a configuration, or all of them, as debug while you test. Marked plays stay out of the dashboard's numbers, and **Include the test plays** shows them:

```sh
docker exec bttr-subs node dist/debugMark.js start <configuration name or id> [note]
docker exec bttr-subs node dist/debugMark.js stop
docker exec bttr-subs node dist/debugMark.js status
```

`mark <from> <to> <configuration|all>` marks a stretch that already happened (ISO times), and `unmark <id>` removes a mark.

**Changes are protected.** Every change needs the admin session, must come from the dashboard itself (same origin, with the page's CSRF token), and is limited to 30 a minute per address. Five refused changes from one address lock it out of changes for 15 minutes. Logs name the setting or configuration that changed, never a value.

## Backups and updates

- Back up `CONFIG_SECRET`. Without it, every install URL stops working.
- Back up `links/` and `settings.json` in the cache volume. `links/` holds settings edited from the configure page and the configurations paused or deleted on the dashboard. `settings.json` holds settings changed on the dashboard. `stats/` holds the dashboard's history, and everything else rebuilds itself. Compose names the volume `<folder>_bttr-subs-cache`:

  ```bash
  docker run --rm -v "$(docker volume ls -q --filter label=com.docker.compose.volume=bttr-subs-cache)":/c:ro -v "$PWD":/out alpine sh -c 'cd /c && tar -czf /out/bttr-subs-backup.tgz $(ls -d links stats settings.json 2>/dev/null)'
  ```

- Update with `docker compose pull && docker compose up -d`, or let an image updater such as Watchtower or Diun do it. The image tag `:1` follows every 1.x release, `:latest` follows everything, and an exact version such as `:1.0.0` stays put. What changed in each version is in [CHANGELOG.md](CHANGELOG.md).
- If you build from source, update with `git pull && docker compose up -d --build`. If the build fails, the running container keeps running.

## Troubleshooting

`docker compose logs` shows the container's log since it last started, and an update replaces the container. BttrSubs also keeps its log in the cache volume (`logs`, one file per UTC day), so it survives updates, and **Settings → Data → Download logs** gives it as one file. Addresses in it keep only their host and long tokens are cut, but it names what was played, so read it before you share it.

- **A subtitle opens with "the file playing isn't in your AIOStreams list any more".** BttrSubs couldn't find the file you played, usually because a release failed and AIOStreams switched to another one. Pick the stream again, or another one. If you watch in Stremio, link your account in AIOStreams (step 1 above): BttrSubs can then ask for the same list Stremio was given.
- **A track shows only the line "this subtitle's source didn't answer".** The subtitle site gave no answer in time. Pick the track again in a minute.
- **A track shows only the line "no subtitle found for this track fits this file", once a minute.** None of the subtitles found for that language could be matched to your file, for example because they were timed to a different cut of it.
- **`the file's host refused reads` in the logs.** The debrid or usenet host answered 429, or 403 three times in a row. Reads from that host pause for 5 minutes, doubling up to an hour if it keeps refusing. Subtitles are listed unsynced in the meantime.
- **Changes don't show up.** AIOStreams caches subtitle lists. Clear its `subtitles` cache. If you use AIOMetadata, restart it too: it caches them for an hour.

## Development

```bash
npm ci
npm test
npm run typecheck
npm run dev        # needs a .env
```

See [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request.

## Credits

- Built for [AIOStreams](https://github.com/Viren070/AIOStreams) by Viren070, which it uses to find the file being played.
- Speech detection by [Silero VAD](https://github.com/snakers4/silero-vad) (MIT).
- Picture subtitles read by [PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR)'s PP-OCRv5 line recognition model (Apache-2.0), in the ONNX form [RapidOCR](https://github.com/RapidAI/RapidOCR) publishes.

## License

[AGPL-3.0](LICENSE). Bundled third-party files: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
