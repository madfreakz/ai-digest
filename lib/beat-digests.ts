import { kv } from "@vercel/kv";
import type { Beat } from "./companies";
import { BEAT_NAMES } from "./beats";
import type { DigestArticle, Digest, DigestSynthesis, DiscoveredCompanyResult } from "./summarize";
import { generateDigest as generateBeatDigest, generateEditorialSynthesis } from "./summarize";
import { carryStaleMarks, chooseVerifiedLead } from "./lead-check";
import { fetchAllNews, fetchBeatNews, fetchStoryCoverage, fetchVcBlogArticles, normalizeUrl } from "./exa";
import type { DiscoveredCompany } from "./companies";
import { isBlockedDiscovery, isPlausibleDomain } from "./companies";
import { KV_CONFIGURED, DISCOVERED_INDEX_KEY } from "./kv-config";
import { getEffectivePriority } from "./sources";
import { dropBrokenOgImages } from "./og-images";
import { fetchBeatRssArticles } from "./rss";
import { sendOpsAlert } from "./alerts";
import { groupEvents, sharedHeadlineWords } from "./event-groups";
import { recordPublished } from "./published-index";
import { judgeSource, trustedSourcesOn } from "./source-policy";
import { buildBeatFromPool } from "./harvest-score";
import type { LeadExclusion } from "./summarize";

interface BeatCacheMetadata {
  timestamp: string;
  articleCount: number;
}

export interface RecentLeadEntry {
  date: string;
  url: string;
  storyId: string;
  title: string;
}

export interface ArchiveEntry {
  date: string;
  articleCount: number;
  emailSubject?: string;
  leadTitle?: string;
}

const BEAT_CACHE_TTL = 24 * 60 * 60;
// Long enough for a missed run to fall back on yesterday's section.
const TRUSTED_BEAT_CACHE_TTL = 48 * 60 * 60;
const SYNTHESIS_KEY = "digest:synthesis";
const SYNTHESIS_TTL = 24 * 60 * 60;
const PUBLISHED_DIGEST_KEY = "digest:published";
const PREVIOUS_DIGEST_KEY = "digest:previous";
const RECENT_LEADS_KEY = "digest:recent-leads";
const ARCHIVE_INDEX_KEY = "digest:archive:index";
const ARCHIVE_TTL = 90 * 24 * 60 * 60;
const ARCHIVE_MAX_DAYS = 90;
const RECENT_LEADS_MAX = 14;

export function ptDateKey(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return new Date().toISOString().slice(0, 10);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

// Freshness sentinel — written on every successful beat refresh, lives well past
// the cache TTL so we can distinguish "expired cache" from "never refreshed".
const BEAT_FRESHNESS_TTL = 7 * 24 * 60 * 60;
const BEAT_STALE_AFTER_HOURS = 25;

function beatCacheKey(beat: Beat): string {
  return `beat:${beat}:articles`;
}

function beatMetadataKey(beat: Beat): string {
  return `beat:${beat}:metadata`;
}

function beatFreshnessKey(beat: Beat): string {
  return `beat:${beat}:lastSuccess`;
}

const DISCOVERED_TTL = 30 * 24 * 60 * 60;
const VC_ARTICLES_KEY = "vc-articles:latest";

async function mergeVcArticles(beat: Beat): Promise<import("./exa").ExaArticle[]> {
  const day = new Date().getUTCDay();
  const isTueOrThu = day === 2 || day === 4;

  if (!KV_CONFIGURED) return [];

  if (isTueOrThu) {
    try {
      const cached = await kv.get<import("./exa").ExaArticle[]>(VC_ARTICLES_KEY);
      if (!cached) {
        console.log("[beat-digests] VC blog query running (Tue/Thu)");
        const vcArticles = await fetchVcBlogArticles();
        console.log(`[beat-digests] VC blog query returned ${vcArticles.length} articles`);
        if (vcArticles.length > 0) {
          await kv.setex(VC_ARTICLES_KEY, BEAT_CACHE_TTL, vcArticles);
        }
        return vcArticles;
      }
      return cached;
    } catch (err) {
      console.warn("[beat-digests] VC blog fetch failed:", err instanceof Error ? err.message : String(err));
      return [];
    }
  }

  try {
    return await kv.get<import("./exa").ExaArticle[]>(VC_ARTICLES_KEY) ?? [];
  } catch {
    return [];
  }
}

async function storeDiscoveredCompanies(discovered: DiscoveredCompanyResult[]): Promise<void> {
  if (!KV_CONFIGURED || discovered.length === 0) return;
  const filtered = discovered.filter(dc => !isBlockedDiscovery(dc.name));
  if (filtered.length < discovered.length) {
    console.log(`[discovered] Filtered ${discovered.length - filtered.length} blocked entries`);
  }
  if (filtered.length === 0) return;
  const now = new Date().toISOString();
  const addedNames: string[] = [];
  let phantomCandidates = 0; // first-seen discoveries whose inferredDomain is implausible
  for (const dc of filtered) {
    const key = `discovered:${dc.name.toLowerCase().replace(/\s+/g, "-")}`;
    try {
      const existing = await kv.get<DiscoveredCompany>(key);
      const domainOK = isPlausibleDomain(dc.inferredDomain);
      if (!existing && !domainOK) phantomCandidates++;
      console.log(`[discovered:quality] ${dc.name} | ${existing ? "recurring" : "new"} | domainOK=${domainOK} | ${dc.suggestedBeat}`);
      if (existing) {
        const newDomain = dc.inferredDomain.includes(".") && !dc.inferredDomain.includes(" ")
          ? dc.inferredDomain : existing.domain;
        await kv.setex(key, DISCOVERED_TTL, { ...existing, domain: newDomain, lastSeen: now, count: existing.count + 1 });
      } else {
        await kv.setex(key, DISCOVERED_TTL, {
          name: dc.name,
          domain: dc.inferredDomain,
          beat: dc.suggestedBeat,
          firstSeen: now,
          lastSeen: now,
          count: 1,
        });
      }
      addedNames.push(dc.name);
    } catch (err) {
      console.warn(`[discovered] Failed to store ${dc.name}:`, err instanceof Error ? err.message : String(err));
    }
  }
  if (addedNames.length > 0) {
    try {
      const existingIndex = (await kv.get<string[]>(DISCOVERED_INDEX_KEY)) ?? [];
      const merged = Array.from(new Set([...existingIndex, ...addedNames]));
      await kv.set(DISCOVERED_INDEX_KEY, merged);
    } catch (err) {
      console.warn("[discovered] Failed to update index:", err instanceof Error ? err.message : String(err));
    }
  }
  console.log(`[discovered] Stored ${filtered.length} discovered companies (${phantomCandidates} phantom-candidate, implausible domain)`);
}

// Legacy retrieval: per-beat Exa search + VC + RSS, then pre-screen and score.
async function buildBeatLegacy(beat: Beat): Promise<{
  beatDigest: Digest;
  discoveredCompanies: DiscoveredCompanyResult[];
  fallbackUsed: boolean;
}> {
  const [beatArticles, vcArticles, rssArticles] = await Promise.all([
    fetchBeatNews(beat),
    mergeVcArticles(beat),
    fetchBeatRssArticles(beat),
  ]);

  const seenUrls = new Set(beatArticles.map(a => normalizeUrl(a.url)));
  const mergedArticles = [...beatArticles];
  for (const vc of vcArticles) {
    const normalized = normalizeUrl(vc.url);
    if (!seenUrls.has(normalized)) {
      seenUrls.add(normalized);
      mergedArticles.push({ ...vc, beatHint: beat });
    }
  }
  let rssAdded = 0;
  for (const rss of rssArticles) {
    const normalized = normalizeUrl(rss.url);
    if (!seenUrls.has(normalized)) {
      seenUrls.add(normalized);
      mergedArticles.push({ ...rss, beatHint: beat });
      rssAdded++;
    }
  }
  console.log(`[beat-digests] ${beat} - fetched ${beatArticles.length} beat + ${vcArticles.length} VC + ${rssAdded} unique RSS articles`);

  const { digest: beatDigest, discoveredCompanies, fallbackUsed } = await generateBeatDigest(mergedArticles, beat);
  console.log(`[beat-digests] ${beat} - generateBeatDigest returned ${beatDigest.articles.length} articles`);
  return { beatDigest, discoveredCompanies, fallbackUsed: Boolean(fallbackUsed) };
}

// RETRIEVAL=harvest reads the beat from the harvest pool (lib/harvest-score.ts).
// Any other value, or unset, keeps the legacy path. If the pool has nothing for
// the beat (harvest down for a week), fall back to legacy and alert.
export function retrievalMode(env: Record<string, string | undefined> = process.env): "harvest" | "legacy" {
  return (env.RETRIEVAL ?? "").trim().toLowerCase() === "harvest" ? "harvest" : "legacy";
}

async function buildBeat(beat: Beat): Promise<{
  beatDigest: Digest;
  discoveredCompanies: DiscoveredCompanyResult[];
  fallbackUsed: boolean;
}> {
  if (retrievalMode() !== "harvest") return buildBeatLegacy(beat);
  try {
    const r = await buildBeatFromPool(beat);
    return {
      beatDigest: { articles: r.articles, generatedAt: new Date().toISOString() },
      discoveredCompanies: r.discoveredCompanies,
      fallbackUsed: r.fallbackUsed,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!/no classified pool entries/.test(msg)) throw err;
    // Legacy retrieval searches the open web. With trusted sources on, keep the
    // previous section instead (cacheBeatArticles alerts and leaves it alone).
    if (trustedSourcesOn()) throw err;
    void sendOpsAlert(`harvest-empty-beat-${beat}`, `Harvest pool empty for ${beat}; used legacy retrieval`, [
      `Beat: ${beat}`,
      `Error: ${msg}`,
      "Check /api/harvest. RETRIEVAL=legacy in Vercel rolls back fully.",
    ]);
    return buildBeatLegacy(beat);
  }
}

export async function cacheBeatArticles(beat: Beat): Promise<DigestArticle[]> {
  try {
    const { beatDigest, discoveredCompanies, fallbackUsed } = await buildBeat(beat);
    console.log(`[beat-digests] ${beat} - ${retrievalMode()} path returned ${beatDigest.articles.length} articles`);
    if (fallbackUsed) {
      void sendOpsAlert(
        `beat-fallback-${beat}`,
        `Beat scoring fell back to flash-lite (${beat})`,
        [
          `Beat: ${beat}`,
          `Recovered articles: ${beatDigest.articles.length}`,
          "Primary gemini-2.5-flash scoring hit 503/errors and recovered on gemini-2.5-flash-lite.",
        ],
      );
    }

    if (discoveredCompanies.length > 0) {
      await storeDiscoveredCompanies(discoveredCompanies);
    }

    if (KV_CONFIGURED) {
      try {
        const now = new Date().toISOString();
        const ttl = trustedSourcesOn() ? TRUSTED_BEAT_CACHE_TTL : BEAT_CACHE_TTL;
        await Promise.all([
          kv.setex(beatCacheKey(beat), ttl, beatDigest.articles),
          kv.setex(beatMetadataKey(beat), ttl, {
            timestamp: now,
            articleCount: beatDigest.articles.length,
          }),
          kv.setex(beatFreshnessKey(beat), BEAT_FRESHNESS_TTL, now),
        ]);
        console.log(`[beat-digests] Cached ${beatDigest.articles.length} articles for ${beat}`);
      } catch (cacheErr) {
        console.warn(`[beat-digests] Cache write failed for ${beat}:`, cacheErr instanceof Error ? cacheErr.message : String(cacheErr));
      }
    }

    return beatDigest.articles;
  } catch (err) {
    // LOAD-BEARING: generateBeatDigest throws when scoring totally fails (e.g. a
    // Gemini 503 spike across flash + flash-lite). The throw lands HERE, BEFORE
    // the KV write above, so the previous good beat cache is left intact and the
    // freshness sentinel is NOT stamped; the stale-beat detector in
    // aggregateDigestFromBeats will then correctly flag the overdue beat. Re-throw
    // so /api/beat returns HTTP 500 rather than silently reporting success, and do
    // NOT "recover" by writing [] into the cache or moving the KV write below
    // this catch. See feedback_gemini_503_resilience.
    console.error(`[beat-digests] Failed to fetch/generate articles for ${beat}:`, err);
    await sendOpsAlert(
      `beat-failed-${beat}`,
      `Beat refresh failed (${beat})`,
      [
        `Beat: ${beat}`,
        `Error: ${err instanceof Error ? err.message : String(err)}`,
        "Previous beat cache was preserved.",
      ],
    );
    throw err;
  }
}

export async function getBeatArticles(beat: Beat): Promise<DigestArticle[]> {
  if (!KV_CONFIGURED) return [];
  try {
    const cached = await kv.get<DigestArticle[]>(beatCacheKey(beat));
    if (cached) {
      console.log(`[beat-digests] Cache HIT for ${beat}`);
      return cached;
    }
    console.log(`[beat-digests] Cache MISS: ${beat}`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[kv-err:${beat}] ${msg}`);
  }
  return [];
}

async function generateFreshAllBeats(beats: Beat[]): Promise<DigestArticle[]> {
  console.log("[beat-digests] KV not configured — fetching fresh (single Exa pass)");

  let allNews: Awaited<ReturnType<typeof fetchAllNews>>;
  try {
    allNews = await fetchAllNews();
    console.log(`[beat-digests] fetchAllNews returned ${allNews.length} raw articles`);
  } catch (err) {
    console.error("[beat-digests] fetchAllNews threw:", err instanceof Error ? err.message : String(err));
    return [];
  }

  const beatResults = await Promise.allSettled(
    beats.map(async beat => {
      const beatArticles = allNews.filter(a => a.beatHint === beat);
      console.log(`[beat-digests] ${beat}: ${beatArticles.length} raw articles to process`);
      const { digest: beatDigest } = await generateBeatDigest(beatArticles, beat);
      console.log(`[beat-digests] ${beat}: ${beatDigest.articles.length} articles after Gemini scoring`);
      return beatDigest.articles;
    })
  );

  const articles: DigestArticle[] = [];
  for (const result of beatResults) {
    if (result.status === "fulfilled") {
      articles.push(...result.value);
    } else {
      console.error("[beat-digests] Beat digest generation failed:", result.reason instanceof Error ? result.reason.message : String(result.reason));
    }
  }
  console.log(`[beat-digests] generateFreshAllBeats complete: ${articles.length} articles total`);
  return articles;
}

export async function getRecentLeads(): Promise<RecentLeadEntry[]> {
  if (!KV_CONFIGURED) return [];
  try {
    return (await kv.get<RecentLeadEntry[]>(RECENT_LEADS_KEY)) ?? [];
  } catch {
    return [];
  }
}

export async function getArchiveIndex(): Promise<ArchiveEntry[]> {
  if (!KV_CONFIGURED) return [];
  try {
    return (await kv.get<ArchiveEntry[]>(ARCHIVE_INDEX_KEY)) ?? [];
  } catch {
    return [];
  }
}

export async function getArchivedDigest(date: string): Promise<Digest | null> {
  if (!KV_CONFIGURED || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  try {
    return (await kv.get<Digest>(`digest:archive:${date}`)) ?? null;
  } catch {
    return null;
  }
}

export async function publishFinalDigest(digest: Digest): Promise<void> {
  if (!KV_CONFIGURED) {
    console.warn("[beat-digests] KV not configured — skipping publish");
    return;
  }
  try {
    // Rotate the currently published digest into digest:previous, but only when
    // the new publish is from a different UTC calendar date. This protects the
    // previous snapshot from being clobbered by same-day re-runs (manual
    // retries, cron retries, the second daily refresh).
    const existing = await kv.get<Digest>(PUBLISHED_DIGEST_KEY);
    if (existing && existing.generatedAt.slice(0, 10) !== digest.generatedAt.slice(0, 10)) {
      await kv.set(PREVIOUS_DIGEST_KEY, existing);
      console.log(`[beat-digests] Rotated previous digest (${existing.articles.length} articles, ${existing.generatedAt.slice(0, 10)})`);
    }

    await kv.set(PUBLISHED_DIGEST_KEY, digest);
    console.log(`[beat-digests] Published final digest (${digest.articles.length} articles)`);

    // Save daily archive snapshot + recent lead history (best-effort)
    const todayPt = ptDateKey(digest.generatedAt);
    const leadUrl = digest.synthesis?.featuredArticleUrl;
    const leadArticle = (leadUrl ? digest.articles.find(a => a.url === leadUrl) : undefined) ?? digest.articles[0];

    const writes: Promise<unknown>[] = [
      kv.setex(`digest:archive:${todayPt}`, ARCHIVE_TTL, digest),
    ];

    try {
      const existingArchive = (await kv.get<ArchiveEntry[]>(ARCHIVE_INDEX_KEY)) ?? [];
      const nextEntry: ArchiveEntry = {
        date: todayPt,
        articleCount: digest.articles.length,
        emailSubject: digest.synthesis?.emailSubject,
        leadTitle: leadArticle?.title,
      };
      const nextArchive = [nextEntry, ...existingArchive.filter(e => e.date !== todayPt)]
        .sort((a, b) => b.date.localeCompare(a.date))
        .slice(0, ARCHIVE_MAX_DAYS);
      writes.push(kv.set(ARCHIVE_INDEX_KEY, nextArchive));
    } catch {}

    if (leadArticle) {
      try {
        const existingLeads = (await kv.get<RecentLeadEntry[]>(RECENT_LEADS_KEY)) ?? [];
        const leadEntry: RecentLeadEntry = {
          date: todayPt,
          url: normalizeUrl(leadArticle.url),
          storyId: leadArticle.storyId.toLowerCase(),
          title: leadArticle.title,
        };
        const nextLeads = [leadEntry, ...existingLeads.filter(e => e.date !== todayPt)]
          .slice(0, RECENT_LEADS_MAX);
        writes.push(kv.set(RECENT_LEADS_KEY, nextLeads));
      } catch {}
    }

    if (trustedSourcesOn()) {
      writes.push(
        recordPublished(digest.articles, todayPt, new Date(digest.generatedAt)).catch(err =>
          console.warn("[beat-digests] Published index not updated:", err instanceof Error ? err.message : String(err)),
        ),
      );
    }

    await Promise.all(writes);
  } catch (err) {
    console.error("[beat-digests] Failed to publish final digest:", err instanceof Error ? err.message : String(err));
  }
}

export async function getPublishedDigest(): Promise<Digest | null> {
  if (!KV_CONFIGURED) return null;
  try {
    const digest = await kv.get<Digest>(PUBLISHED_DIGEST_KEY);
    if (digest) {
      console.log(`[beat-digests] Published digest HIT (${digest.articles.length} articles)`);
      return digest;
    }
    console.log("[beat-digests] Published digest MISS");
  } catch (err) {
    console.error("[beat-digests] Failed to read published digest:", err instanceof Error ? err.message : String(err));
  }
  return null;
}

export async function getPreviousDigest(): Promise<Digest | null> {
  if (!KV_CONFIGURED) return null;
  try {
    return (await kv.get<Digest>(PREVIOUS_DIGEST_KEY)) ?? null;
  } catch (err) {
    console.error("[beat-digests] Failed to read previous digest:", err instanceof Error ? err.message : String(err));
    return null;
  }
}

const STOP_WORDS = new Set([
  "a", "an", "the", "and", "or", "but", "in", "on", "at", "to", "for",
  "of", "with", "by", "from", "is", "are", "was", "were", "be", "been",
  "its", "it", "as", "that", "this", "new", "has", "have", "had", "not",
  "will", "can", "may", "into", "up", "out", "more", "than", "says",
]);

function titleWords(title: string): Set<string> {
  return new Set(
    title
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, "")
      .split(/\s+/)
      .filter(w => w.length > 1 && !STOP_WORDS.has(w)),
  );
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  let intersection = 0;
  for (const word of a) {
    if (b.has(word)) intersection++;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

// Pre-pass: collapse exact-URL duplicates regardless of beat. The same article
// can land in multiple beat caches because Gemini's `beat` field is an LLM
// reassignment, not the cache-key origin — e.g. a Hark TC article surfaces in
// 4 beat-query passes and Gemini tags all of them as "AI Labs", so they all
// look same-beat to the title-similarity dedup below and slip through.
function deduplicateByUrl(articles: DigestArticle[]): DigestArticle[] {
  const byUrl = new Map<string, DigestArticle[]>();
  for (const article of articles) {
    const key = normalizeUrl(article.url);
    if (!byUrl.has(key)) byUrl.set(key, []);
    byUrl.get(key)!.push(article);
  }
  const result: DigestArticle[] = [];
  for (const [, group] of byUrl) {
    if (group.length === 1) {
      result.push(group[0]);
      continue;
    }
    group.sort((a, b) => {
      const prioA = getEffectivePriority(a.source);
      const prioB = getEffectivePriority(b.source);
      if (prioA !== prioB) return prioA - prioB;
      if (a.relevanceScore !== b.relevanceScore) return b.relevanceScore - a.relevanceScore;
      return b.impactScore - a.impactScore;
    });
    console.log(
      `[url-dedup] "${group[0].url}" - ${group.length} copies across beats [${group.map(a => a.beat).join(", ")}] -> kept beat=${group[0].beat}`,
    );
    result.push(group[0]);
  }
  return result;
}

/**
 * Sections are built one at a time, so the same event can land in two of them.
 * Keep it in one: best source, then higher impact, then the shorter section.
 * Stories sharing a section were already told apart once, so there a repeat
 * goes only when its headline clearly matches as well.
 */
export async function oneStoryPerEvent(articles: DigestArticle[], group: typeof groupEvents = groupEvents): Promise<DigestArticle[]> {
  const size = (beat: Beat) => articles.filter(a => a.beat === beat).length;
  const removed = new Set<DigestArticle>();
  for (const { members } of await group(articles.map(a => ({ title: a.title, source: a.source })))) {
    if (members.length < 2) continue;
    const [keep, ...others] = members
      .map(i => articles[i])
      .sort(
        (a, b) =>
          getEffectivePriority(a.source) - getEffectivePriority(b.source) ||
          b.impactScore - a.impactScore ||
          size(a.beat) - size(b.beat),
      );
    for (const other of others) {
      if (other.beat === keep.beat && sharedHeadlineWords(other.title, keep.title) < SAME_HEADLINE_WORDS) continue;
      removed.add(other);
      console.log(`[event-dedup] "${other.title.slice(0, 80)}" (${other.beat}) already in ${keep.beat}`);
    }
  }
  return articles.filter(a => !removed.has(a));
}

export function deduplicateAcrossBeats(articles: DigestArticle[]): DigestArticle[] {
  if (articles.length <= 1) return articles;

  const titleSets = articles.map(a => titleWords(a.title));
  const removed = new Set<number>();

  for (let i = 0; i < articles.length; i++) {
    if (removed.has(i)) continue;
    for (let j = i + 1; j < articles.length; j++) {
      if (removed.has(j) || removed.has(i)) continue;
      const idI = articles[i].storyId?.trim().toLowerCase();
      const idJ = articles[j].storyId?.trim().toLowerCase();
      const sameStoryId = !!idI && idI === idJ;
      const sim = jaccardSimilarity(titleSets[i], titleSets[j]);
      const sharedTag = articles[i].companyTags.some(t => articles[j].companyTags.includes(t));
      if (sameStoryId || sim >= 0.5 || (sim >= 0.40 && sharedTag)) {
        const prioI = getEffectivePriority(articles[i].source);
        const prioJ = getEffectivePriority(articles[j].source);
        const loser = prioI <= prioJ ? j : i;
        console.log(
          `[cross-beat-dedup] "${articles[loser].title}" (${articles[loser].source}) ` +
          `removed in favor of "${articles[loser === j ? i : j].title}" (${articles[loser === j ? i : j].source})`,
        );
        removed.add(loser);
      }
    }
  }

  if (removed.size > 0) {
    console.log(`[cross-beat-dedup] removed ${removed.size} cross-beat duplicate(s)`);
  }
  return articles.filter((_, idx) => !removed.has(idx));
}

const BEATS: Beat[] = [...BEAT_NAMES];
const SAME_HEADLINE_WORDS = 3;

export interface BeatFreshness {
  beat: Beat;
  lastSuccess: string | null; // ISO timestamp of last successful refresh, null if never recorded
  ageHours: number | null;    // hours since lastSuccess, null if never recorded
  stale: boolean;             // overdue (> BEAT_STALE_AFTER_HOURS), never recorded, or read error
  error?: string;
}

// Per-beat refresh freshness, derived from the lastSuccess sentinel (written on
// every successful refresh with a 7d TTL, so it outlives the 24h cache and lets
// us distinguish "expired" from "never ran"). Shared by aggregateDigestFromBeats'
// stale logging, the /api/health endpoint, and the send-digest email banner so
// the stale-beat signal is surfaced, not just written to server logs.
export async function getBeatFreshness(): Promise<BeatFreshness[]> {
  if (!KV_CONFIGURED) {
    // No KV -> digests are generated on demand; staleness doesn't apply.
    return BEATS.map(beat => ({ beat, lastSuccess: null, ageHours: null, stale: false }));
  }
  return Promise.all(
    BEATS.map(async (beat): Promise<BeatFreshness> => {
      try {
        const lastSuccess = await kv.get<string>(beatFreshnessKey(beat));
        if (!lastSuccess) return { beat, lastSuccess: null, ageHours: null, stale: true };
        const ageHours = (Date.now() - new Date(lastSuccess).getTime()) / 3_600_000;
        return { beat, lastSuccess, ageHours, stale: ageHours > BEAT_STALE_AFTER_HOURS };
      } catch (err) {
        return { beat, lastSuccess: null, ageHours: null, stale: true, error: err instanceof Error ? err.message : String(err) };
      }
    }),
  );
}

export async function aggregateDigestFromBeats(): Promise<Digest> {
  const beats = BEATS;

  let allArticles: DigestArticle[];
  if (KV_CONFIGURED) {
    const beatResults = await Promise.all(
      beats.map(beat =>
        getBeatArticles(beat).catch(err => {
          console.error(`[beat-digests] Failed to read ${beat}:`, err instanceof Error ? err.message : String(err));
          return [] as DigestArticle[];
        })
      )
    );
    allArticles = beatResults.flat();

    // Surface stale beats so silent refresh failures don't ship a half-empty digest
    const staleReports = (await getBeatFreshness())
      .filter(f => f.stale)
      .map(f =>
        f.error
          ? `${f.beat} (freshness-check error: ${f.error})`
          : f.lastSuccess === null
            ? `${f.beat} (never recorded)`
            : `${f.beat} (last refresh ${f.ageHours!.toFixed(1)}h ago)`,
      );
    if (staleReports.length > 0) {
      console.error(`[beat-digests] STALE BEATS — refresh failed or overdue: ${staleReports.join("; ")}`);
    }
  } else {
    allArticles = await generateFreshAllBeats(beats);
  }

  // Last check: sections cached before the list changed can still hold blocked sources.
  if (trustedSourcesOn()) allArticles = allArticles.filter(a => judgeSource({ url: a.url, title: a.title, text: a.summary }).role !== "blocked");

  const beforeUrl = allArticles.length;
  allArticles = deduplicateByUrl(allArticles);
  if (allArticles.length < beforeUrl) {
    console.log(`[aggregate] url-dedup collapsed ${beforeUrl} -> ${allArticles.length} articles`);
  }
  allArticles = deduplicateAcrossBeats(allArticles);
  if (trustedSourcesOn()) allArticles = await oneStoryPerEvent(allArticles);
  allArticles.sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime());
  // Drop og:images that can't load (relative placeholders, dead publisher
  // defaults) before anything is published or emailed.
  allArticles = await dropBrokenOgImages(allArticles);

  let synthesis: Digest["synthesis"] | undefined;
  let leadUrl: string | undefined;
  const generatedAt = new Date().toISOString();
  const todayPt = ptDateKey(generatedAt);

  if (allArticles.length > 0) {
    const recentLeads = await getRecentLeads();
    const priorLeads = recentLeads.filter(entry => entry.date !== todayPt);
    const excluded: LeadExclusion | undefined = priorLeads.length > 0
      ? {
          urls: new Set(priorLeads.map(e => normalizeUrl(e.url))),
          storyIds: new Set(priorLeads.map(e => e.storyId.toLowerCase())),
          leads: priorLeads.map(e => ({ storyId: e.storyId, title: e.title })),
        }
      : undefined;

    // Freshness-first with cross-day lead memory, then a coverage check so a
    // repost of old news can't lead. The published edition is still yesterday's.
    allArticles = carryStaleMarks(allArticles, (await getPublishedDigest())?.articles ?? []);
    const verified = await chooseVerifiedLead(allArticles, excluded, fetchStoryCoverage);
    allArticles = verified.articles;
    const featured = verified.lead;
    leadUrl = featured.url;
    console.log(`[lead-check] lead "${featured.title.slice(0, 80)}" (${featured.source}) after ${verified.searches} search(es)`);
    try {
      if (KV_CONFIGURED) {
        const cachedSynthesis = await kv.get<DigestSynthesis>(SYNTHESIS_KEY);
        // Reuse cache ONLY if it matches today's Pacific date AND lead story.
        if (
          cachedSynthesis &&
          cachedSynthesis.featuredArticleUrl === featured.url &&
          cachedSynthesis.generatedDate === todayPt
        ) {
          synthesis = cachedSynthesis;
          console.log("[beat-digests] Synthesis cache HIT (lead & date unchanged):", synthesis.emailSubject);
        } else {
          if (cachedSynthesis) {
            console.log(`[beat-digests] Synthesis cache STALE — regenerating for "${featured.title.slice(0, 60)}" (${todayPt})`);
          }
          const generated = await generateEditorialSynthesis(allArticles, featured);
          if (generated) {
            synthesis = { ...generated, generatedDate: todayPt };
            await kv.setex(SYNTHESIS_KEY, SYNTHESIS_TTL, synthesis);
            console.log("[beat-digests] Synthesis cached:", synthesis.emailSubject);
          }
        }
      } else {
        const generated = await generateEditorialSynthesis(allArticles, featured);
        if (generated) {
          synthesis = { ...generated, generatedDate: todayPt };
          console.log("[beat-digests] Synthesis generated (no KV):", synthesis.emailSubject);
        }
      }
    } catch (err) {
      console.warn("[beat-digests] Synthesis failed:", err instanceof Error ? err.message : String(err));
    }
  }

  return {
    articles: allArticles,
    generatedAt,
    leadUrl,
    synthesis,
  };
}
