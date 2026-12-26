// Daily harvest (Digest v2, 2g): pull every RSS feed and one Exa query set
// once a day into a rolling 7-day pool, drop noise, and let Jev decide keep and
// beat for each new article. During the shadow week (RETRIEVAL unset or
// "legacy") the pool is only recorded and compared against what the legacy
// per-beat path publishes (`npm run harvest:report`). Nothing here changes the
// live digest.
//
// KV layout (one key per harvest day keeps every value well under Upstash's
// request limit):
//   harvest:pool:YYYY-MM-DD  PoolEntry[] first seen that day, 9-day TTL
//   harvest:run:YYYY-MM-DD   HarvestRunSummary, 30-day TTL

import { kv } from "@vercel/kv";
import type { Beat } from "./beats";
import { buildTrustedJobs, fetchHarvestNews, normalizeUrl, type ExaArticle } from "./exa";
import { fetchAllRssArticles, fetchTrustedFeeds } from "./rss";
import { harvestNoiseReason, isExcludedContent } from "./filters";
import { sanitizeUntrusted } from "./summarize";
import { classifyWithJev, harvestWouldKeep, pMeaningfulOf, type ClassifyInput, type HarvestVerdict } from "./jev-classify";
import { KV_CONFIGURED } from "./kv-config";
import { sendOpsAlert } from "./alerts";
import { isDealHeadline, judgeSource, trustedSourcesOn, type SourceVerdict } from "./source-policy";

export const POOL_DAYS = 7;
const POOL_TTL_SECONDS = 9 * 24 * 60 * 60;
const RUN_TTL_SECONDS = 30 * 24 * 60 * 60;
const WINDOW_HOURS = 72;
const COLD_START_WINDOW_HOURS = POOL_DAYS * 24;
const TEXT_CHARS = 800;
const MAX_RETRIES_PER_RUN = 80;
const CLASSIFY_BUDGET_MS = 150_000;
const BLOCKED_SITES_LOGGED = 40;
const FAILED_FEEDS_ALERT = 30; // of about 130
export const WIRE_EVIDENCE = "wire-untracked";
/** Kept needs 0.7; below this a story can never be published, not even to fill a quiet section. */
export const NEAR_MISS_MIN = 0.5;

export const poolKey = (day: string) => `harvest:pool:${day}`;
export const runKey = (day: string) => `harvest:run:${day}`;

export interface PoolEntry {
  key: string; // normalized URL
  url: string;
  title: string;
  source: string;
  publishedAt: string;
  text?: string; // up to 800 chars; omitted for filtered entries
  ogImage: string | null;
  origin: "rss" | "exa";
  hint: Beat; // which query or feed found it; never used for routing
  firstSeen: string; // ISO
  filtered?: string; // noise or excluded-industry reason; never classified
  jev?: HarvestVerdict;
  jevError?: string;
  keep: boolean;
  beat: Beat | null; // Jev's beat, null until classified or when unrelated
}

export interface HarvestRunSummary {
  day: string;
  startedAt: string;
  durationMs: number;
  mode: string; // RETRIEVAL value at run time
  coldStart: boolean;
  windowHours: number;
  rssItems: number;
  exaItems: number;
  exaSearches: number;
  exaFailures: number;
  alreadyInPool: number;
  tooOld: number;
  newEntries: number;
  filtered: number;
  classified: number;
  retried: number;
  jevFailures: number;
  jevCost: number;
  kept: number;
  keptByBeat: Record<string, number>;
  poolSize: number;
  // Trusted sources only: stories refused for their source, and the sites behind them.
  blocked?: number;
  blockedSites?: Record<string, number>;
  failedFeeds?: string[]; // an outlet with a feed gets no search, so its stories are missing that day
}

export function utcDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function poolDays(now: Date, days = POOL_DAYS): string[] {
  return Array.from({ length: days }, (_, i) => utcDay(new Date(now.getTime() - i * 24 * 60 * 60 * 1000)));
}

export interface PoolStore {
  get<T>(key: string): Promise<T | null>;
  setex(key: string, ttlSeconds: number, value: unknown): Promise<unknown>;
}

const kvStore: PoolStore = {
  get: <T,>(key: string) => kv.get<T>(key),
  setex: (key, ttl, value) => kv.setex(key, ttl, value),
};

export async function readPool(now = new Date(), days = POOL_DAYS, store: PoolStore = kvStore): Promise<Map<string, PoolEntry[]>> {
  const out = new Map<string, PoolEntry[]>();
  if (store === kvStore && !KV_CONFIGURED) return out;
  const keys = poolDays(now, days);
  const values = await Promise.all(keys.map(day => store.get<PoolEntry[]>(poolKey(day))));
  keys.forEach((day, i) => {
    if (values[i]) out.set(day, values[i]!);
  });
  return out;
}

function toEntry(a: ExaArticle, origin: "rss" | "exa", now: Date): PoolEntry {
  return {
    key: normalizeUrl(a.url),
    url: a.url,
    title: (a.title ?? "Untitled").slice(0, 300),
    source: a.source ?? "unknown",
    publishedAt: a.publishedAt,
    text: a.text ? a.text.slice(0, TEXT_CHARS) : undefined,
    ogImage: a.ogImage ?? null,
    origin,
    hint: a.beatHint,
    firstSeen: now.toISOString(),
    keep: false,
    beat: null,
  };
}

function toClassifyInput(e: PoolEntry): ClassifyInput {
  return {
    url: e.key,
    title: sanitizeUntrusted(e.title, 300) || "Untitled",
    source: sanitizeUntrusted(e.source, 120) || "unknown",
    publishedAt: e.publishedAt,
    excerpt: sanitizeUntrusted(e.text, TEXT_CHARS),
  };
}

/** Decide which fresh items enter the pool. Pure, for tests. */
export function admitNewItems(
  items: Array<{ article: ExaArticle; origin: "rss" | "exa" }>,
  existingKeys: Set<string>,
  now: Date,
  judge?: (article: ExaArticle) => SourceVerdict,
): { entries: PoolEntry[]; alreadyInPool: number; tooOld: number; blocked: Array<{ host: string; reason: string }> } {
  const cutoff = now.getTime() - POOL_DAYS * 24 * 60 * 60 * 1000;
  const seen = new Set(existingKeys);
  const entries: PoolEntry[] = [];
  const blocked: Array<{ host: string; reason: string }> = [];
  let alreadyInPool = 0;
  let tooOld = 0;
  for (const { article, origin } of items) {
    const key = normalizeUrl(article.url);
    if (seen.has(key)) {
      alreadyInPool++;
      continue;
    }
    const published = Date.parse(article.publishedAt);
    if (Number.isFinite(published) && published < cutoff) {
      tooOld++;
      continue;
    }
    seen.add(key);
    const verdict = judge?.(article);
    if (verdict?.role === "blocked") {
      // A small company's own deal release is never published, but it can back
      // up a supporting outlet's story (lib/harvest-score.ts).
      if (verdict.reason === "wire-untracked" && isDealHeadline(article.title ?? "")) {
        const evidence = { ...toEntry(article, origin, now), filtered: WIRE_EVIDENCE };
        delete evidence.text;
        entries.push(evidence);
        continue;
      }
      blocked.push({ host: verdict.host, reason: verdict.reason ?? "blocked" });
      continue;
    }
    const entry = toEntry(article, origin, now);
    const noise = harvestNoiseReason(entry.title);
    const excluded = isExcludedContent({ title: entry.title, text: entry.text, source: entry.source, url: entry.url });
    if (noise || excluded.excluded) {
      entry.filtered = noise ?? excluded.reason ?? "excluded";
      delete entry.text;
    }
    entries.push(entry);
  }
  return { entries, alreadyInPool, tooOld, blocked };
}

export function applyVerdict(entry: PoolEntry, result: { verdict: HarvestVerdict } | { error: string }): void {
  if ("error" in result) {
    entry.jevError = result.error;
    entry.keep = false;
    entry.beat = null;
    return;
  }
  delete entry.jevError;
  entry.jev = result.verdict;
  entry.beat = result.verdict.beat;
  entry.keep = harvestWouldKeep(result.verdict);
}

export interface HarvestDeps {
  fetchRss: (reportFailed?: (domains: string[]) => void) => Promise<ExaArticle[]>;
  fetchExa: (windowHours: number, includeVcBlogs: boolean) => ReturnType<typeof fetchHarvestNews>;
  classify: typeof classifyWithJev;
  store: PoolStore;
  alert: typeof sendOpsAlert;
}

const TRUSTED_FETCHERS: Pick<HarvestDeps, "fetchRss" | "fetchExa"> = {
  fetchRss: reportFailed => fetchTrustedFeeds(fetch, { onFailed: reportFailed }),
  fetchExa: (windowHours, includeVcBlogs) => fetchHarvestNews(windowHours, includeVcBlogs, buildTrustedJobs),
};

function topSites(blocked: Array<{ host: string }>): Record<string, number> {
  const counts = new Map<string, number>();
  for (const { host } of blocked) counts.set(host, (counts.get(host) ?? 0) + 1);
  return Object.fromEntries([...counts].sort((a, b) => b[1] - a[1]).slice(0, BLOCKED_SITES_LOGGED));
}

const defaultDeps: HarvestDeps = {
  fetchRss: () => fetchAllRssArticles(),
  fetchExa: (windowHours, includeVcBlogs) => fetchHarvestNews(windowHours, includeVcBlogs),
  classify: classifyWithJev,
  store: kvStore,
  alert: sendOpsAlert,
};

export async function runHarvest(
  opts: { now?: Date; forceBackfill?: boolean; trusted?: boolean; deps?: Partial<HarvestDeps> } = {},
): Promise<HarvestRunSummary> {
  const trusted = opts.trusted ?? trustedSourcesOn();
  const deps = { ...defaultDeps, ...(trusted ? TRUSTED_FETCHERS : {}), ...opts.deps };
  if (deps.store === kvStore && !KV_CONFIGURED) throw new Error("KV is not configured; the harvest pool needs KV");
  const now = opts.now ?? new Date();
  const started = Date.now();
  const today = utcDay(now);

  const pool = await readPool(now, POOL_DAYS, deps.store);
  const priorDays = [...pool.keys()].filter(d => d !== today);
  const coldStart = opts.forceBackfill === true || priorDays.length === 0;
  const windowHours = coldStart ? COLD_START_WINDOW_HOURS : WINDOW_HOURS;
  const weekday = now.getUTCDay();
  const includeVc = coldStart || weekday === 2 || weekday === 4; // same Tue/Thu cadence as the legacy VC query

  let failedFeeds: string[] = [];
  const [rss, exa] = await Promise.all([
    deps.fetchRss(domains => { failedFeeds = domains; }),
    deps.fetchExa(windowHours, includeVc),
  ]);

  const existingKeys = new Set<string>();
  for (const entries of pool.values()) for (const e of entries) existingKeys.add(e.key);

  // RSS first: a story both sources found keeps its feed copy (fuller text, real date).
  const { entries: fresh, alreadyInPool, tooOld, blocked } = admitNewItems(
    [
      ...rss.map(article => ({ article, origin: "rss" as const })),
      ...exa.articles.map(article => ({ article, origin: "exa" as const })),
    ],
    existingKeys,
    now,
    trusted ? judgeSource : undefined,
  );

  // Retry earlier entries whose Jev call failed, oldest first, capped per run.
  const retries: PoolEntry[] = [];
  for (const day of [...pool.keys()].sort()) {
    for (const e of pool.get(day)!) {
      if (retries.length >= MAX_RETRIES_PER_RUN) break;
      if (!e.filtered && e.jevError) retries.push(e);
    }
  }

  const toClassify = [...fresh.filter(e => !e.filtered), ...retries];
  const remainingMs = 270_000 - (Date.now() - started);
  const results = await deps.classify(toClassify.map(toClassifyInput), {
    budgetMs: Math.max(10_000, Math.min(CLASSIFY_BUDGET_MS, remainingMs)),
  });

  let jevFailures = 0;
  let jevCost = 0;
  for (const e of toClassify) {
    const r = results.get(e.key) ?? { error: "not called" };
    if ("error" in r) jevFailures++;
    else jevCost += r.cost;
    applyVerdict(e, r);
    // The feeds bring in several times more stories, and a day's key has to stay
    // under KV's 1 MB request limit. Clear rejects are only kept so they aren't
    // judged twice, so they don't need their text, image or beat scores.
    if (trusted && e.jev && pMeaningfulOf(e.jev) < NEAR_MISS_MIN && !e.keep) {
      delete e.text;
      e.ogImage = null;
      e.jev = { ...e.jev, shiftProbs: e.jev.shiftProbs.map(p => Math.round(p * 100) / 100), beatProbs: {} };
    }
  }

  // Write back: today's key gets the fresh entries; days holding a retried entry are rewritten.
  const touched = new Set<string>([today]);
  const retriedKeys = new Set(retries.map(r => r.key));
  for (const [day, entries] of pool) {
    if (entries.some(e => retriedKeys.has(e.key))) touched.add(day);
  }
  // On the day the list is switched on, today's key still holds stories from blocked sites.
  const earlierToday = (pool.get(today) ?? []).filter(e => !trusted || e.filtered || judgeSource(e).role !== "blocked");
  pool.set(today, [...earlierToday, ...fresh]);
  await Promise.all([...touched].map(day => deps.store.setex(poolKey(day), POOL_TTL_SECONDS, pool.get(day) ?? [])));

  const all = [...pool.values()].flat();
  const keptByBeat: Record<string, number> = {};
  for (const e of all) if (e.keep && e.beat) keptByBeat[e.beat] = (keptByBeat[e.beat] ?? 0) + 1;

  const summary: HarvestRunSummary = {
    day: today,
    startedAt: now.toISOString(),
    durationMs: Date.now() - started,
    mode: process.env.RETRIEVAL ?? "legacy",
    coldStart,
    windowHours,
    rssItems: rss.length,
    exaItems: exa.articles.length,
    exaSearches: exa.searches,
    exaFailures: exa.failures,
    alreadyInPool,
    tooOld,
    newEntries: fresh.length,
    filtered: fresh.filter(e => e.filtered).length,
    classified: toClassify.length - jevFailures,
    retried: retries.length,
    jevFailures,
    jevCost: Math.round(jevCost * 1e6) / 1e6,
    kept: all.filter(e => e.keep).length,
    keptByBeat,
    poolSize: all.length,
    ...(trusted ? { blocked: blocked.length, blockedSites: topSites(blocked), failedFeeds } : {}),
  };
  await deps.store.setex(runKey(today), RUN_TTL_SECONDS, summary);
  console.log(`[harvest] ${JSON.stringify(summary)}`);

  if (rss.length + exa.articles.length === 0) {
    await deps.alert("harvest-empty", "Harvest pulled 0 articles", [
      `Day: ${today}`,
      `Exa searches: ${exa.searches}, failures: ${exa.failures}`,
      "RSS and Exa both returned nothing. The pool keeps the previous days.",
    ]);
  } else if (exa.searches > 0 && exa.failures === exa.searches) {
    await deps.alert("harvest-exa-down", "Harvest: every Exa search failed", [
      `Day: ${today}`,
      `Searches: ${exa.searches}, RSS items: ${rss.length}`,
      "The pool only grew from RSS today, so the shadow comparison is skewed until Exa recovers.",
    ]);
  }
  if (failedFeeds.length >= FAILED_FEEDS_ALERT) {
    await deps.alert("harvest-feeds-down", `Harvest: ${failedFeeds.length} outlet feeds failed`, [
      `Day: ${today}`,
      `Feeds: ${failedFeeds.slice(0, 40).join(", ")}`,
      "Those outlets have no other route into the digest, so sections may run short.",
    ]);
  }
  if (toClassify.length > 0 && jevFailures === toClassify.length) {
    await deps.alert("harvest-jev-down", "Harvest classifier failed on every article", [
      `Day: ${today}`,
      `Articles: ${toClassify.length}`,
      `First error: ${(results.values().next().value as { error?: string } | undefined)?.error ?? "unknown"}`,
      "They stay in the pool and are retried on the next run.",
    ]);
  }

  return summary;
}
