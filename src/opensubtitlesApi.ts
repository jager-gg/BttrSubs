/**
 * OpenSubtitles' own download, the last place an upload's file is asked for: when OpenSubtitles V3+
 * answers with nothing to show and TheSubtitleDB doesn't hold the upload (downloads.ts). A key
 * downloads without a login where its consumer allows anonymous downloads: 5 per address in 24 hours,
 * or 100 while the consumer is marked as under development. So nothing else is fetched this way.
 * Each answer says how many were made and how many are left, and when the count starts again: once
 * none are left, nothing is asked until then. A download now and then also keeps the key, which
 * OpenSubtitles removes after 60 days without one.
 */
import { cacheKey, readJsonCache, writeJsonCache } from "./cache.js";
import { config } from "./config.js";
import { fetchPublic, readCapped } from "./net.js";
import { count, noteError } from "./stats.js";

export const OPENSUBTITLES_API = "https://api.opensubtitles.com/api/v1";

/** The most uploads whose file ids are remembered, newest kept. */
const FILE_IDS_KEPT = 5000;
const FILE_IDS_TTL_S = 30 * 24 * 3600;
/** How long nothing is asked after a refusal that names no time. */
const REFUSED_FOR_MS = 3600_000;

/** An upload's file id at OpenSubtitles by its legacy id: the download asks by file, the lists by upload. */
let fileIds: Map<number, number> | undefined;
let loading: Promise<Map<number, number>> | undefined;
const fileIdsKey = () => cacheKey({ kind: "opensubtitles-file-ids" });

function loaded(): Promise<Map<number, number>> {
  if (fileIds) return Promise.resolve(fileIds);
  return (loading ??= readJsonCache<Array<[number, number]>>("results", fileIdsKey())
    .catch(() => undefined)
    .then((kept) => (fileIds = new Map(kept ?? []))));
}

/** File ids a search gave, kept for a download that may need one; the oldest give way past FILE_IDS_KEPT. */
export async function rememberFileIds(pairs: Array<[legacy: number, file: number]>): Promise<void> {
  if (!pairs.length) return;
  const ids = await loaded();
  let changed = false;
  for (const [legacy, file] of pairs) {
    if (ids.get(legacy) === file) continue;
    ids.delete(legacy);
    ids.set(legacy, file);
    changed = true;
  }
  if (!changed) return;
  while (ids.size > FILE_IDS_KEPT) ids.delete(ids.keys().next().value as number);
  await writeJsonCache("results", fileIdsKey(), [...ids], FILE_IDS_TTL_S).catch(() => undefined);
}

/** The day's count as the last answer gave it: how many are left, of how many where the answer said, and when it starts again. */
export interface ApiDay {
  remaining: number;
  total?: number;
  resetAt: number;
}
let day: ApiDay | undefined;
/** How many the key is allowed a day, as the last answer that said so gave it: it holds from day to day. */
let allowed: number | undefined;
const dayKey = () => cacheKey({ kind: "opensubtitles-api-day" });
const allowedKey = () => cacheKey({ kind: "opensubtitles-api-allowed" });
const ALLOWED_TTL_S = 90 * 24 * 3600;

/** The count is kept past a restart, until its day is over; the day's allowance for longer. */
function heard(next: ApiDay): void {
  day = next;
  void writeJsonCache("results", dayKey(), next, Math.max(1, Math.ceil((next.resetAt - Date.now()) / 1000))).catch(() => undefined);
  if (next.total !== undefined && next.total !== allowed) {
    allowed = next.total;
    void writeJsonCache("results", allowedKey(), allowed, ALLOWED_TTL_S).catch(() => undefined);
  }
}

/** What an earlier run kept, read when the server starts and when the dashboard has nothing to show. */
export async function recallApiDay(): Promise<void> {
  const [keptDay, keptAllowed] = await Promise.all([readJsonCache<ApiDay>("results", dayKey()).catch(() => undefined), readJsonCache<number>("results", allowedKey()).catch(() => undefined)]);
  if (keptDay && !apiDownloadsLeft()) day = keptDay;
  if (keptAllowed !== undefined && allowed === undefined) allowed = keptAllowed;
}

/**
 * Today's downloads for the dashboard, whether or not one was made today: how many were made, how
 * many the key is allowed where an answer has said, and when the count starts again (midnight UTC,
 * as OpenSubtitles counts). Before the day's first download nothing was made.
 */
export function apiUsage(now = Date.now()): { used: number; total?: number; resetAt: number } {
  const today = apiDownloadsLeft(now);
  if (today) return { used: today.total !== undefined ? today.total - today.remaining : 0, ...(today.total !== undefined ? { total: today.total } : {}), resetAt: today.resetAt };
  const midnight = new Date(now);
  midnight.setUTCHours(24, 0, 0, 0);
  return { used: 0, ...(allowed !== undefined ? { total: allowed } : {}), resetAt: midnight.getTime() };
}

/** The day's downloads as last heard, for the dashboard; undefined before any answer, or once that day is over. */
export function apiDownloadsLeft(now = Date.now()): ApiDay | undefined {
  return day && day.resetAt > now ? day : undefined;
}

/** Whether a download may be asked for now: a key, the switch on, and the day's count not spent. */
export function apiDownloadsOn(now = Date.now()): boolean {
  return Boolean(config.openSubtitlesApiKey) && config.openSubtitlesApiDownloads && (apiDownloadsLeft(now)?.remaining ?? 1) > 0;
}

/**
 * An upload's file from OpenSubtitles' own API, by its legacy id. Undefined when it can't be asked for
 * (no key, switched off, the day's count spent, a file id no search gave) or the API refuses; the
 * caller then has no file for the upload.
 */
export async function fromOpenSubtitlesApi(legacyId: number, agent: string): Promise<Buffer | undefined> {
  const apiKey = config.openSubtitlesApiKey;
  if (!apiKey || !apiDownloadsOn()) return undefined;
  const fileId = (await loaded()).get(legacyId);
  if (!fileId) return undefined;
  count("downloads.apiAsked");
  count("api.opensubtitles.download");
  try {
    const response = await fetch(`${OPENSUBTITLES_API}/download`, {
      method: "POST",
      headers: { "Api-Key": apiKey, "User-Agent": agent, Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({ file_id: fileId }),
      signal: AbortSignal.timeout(8000)
    });
    const body = (await response.json().catch(() => ({}))) as { link?: string; requests?: number; remaining?: number; reset_time_utc?: string };
    const resetAt = Date.parse(body.reset_time_utc ?? "");
    if (!response.ok) {
      // Refused: the day's count is spent, or the key may not download without a login. Nothing more is asked until the time it names.
      heard({ remaining: 0, resetAt: Number.isFinite(resetAt) && resetAt > Date.now() ? resetAt : Date.now() + REFUSED_FOR_MS });
      throw new Error(`HTTP ${response.status}`);
    }
    if (typeof body.remaining === "number" && Number.isFinite(resetAt)) {
      heard({ remaining: body.remaining, ...(typeof body.requests === "number" ? { total: body.requests + body.remaining } : {}), resetAt });
    }
    if (!body.link) throw new Error("no link in the answer");
    const file = await fetchPublic(body.link, 20000, { headers: { "user-agent": agent } });
    if (!file.ok) throw new Error(`its file: HTTP ${file.status}`);
    const bytes = await readCapped(file, 10_000_000);
    count("downloads.fromApi");
    return bytes;
  } catch (error) {
    // The key is in a header, never in the message.
    noteError("opensubtitles", error);
    console.error(`opensubtitles: its own download failed: ${error instanceof Error ? error.message : error}`);
    return undefined;
  }
}

/** For tests: what is remembered and heard is forgotten. */
export function forgetApiDownloads(): void {
  fileIds = undefined;
  loading = undefined;
  day = undefined;
  allowed = undefined;
}
