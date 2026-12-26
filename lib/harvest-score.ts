// Harvest read path (Digest v2, 2g): with RETRIEVAL=harvest, each beat cron
// builds its section from its slice of the harvest pool instead of running its
// own Exa search and pre-screen.
//
// Gate (Mark, 2026-12-07): Jev alone decides what is published. Jev-kept
// stories in the beat are ranked by P(meaningful+) with a small age penalty and
// capped at BEAT_CAP. The scoring LLM only writes the prose (summary, "So
// What?"), tags, and drops excluded-industry or off-topic items. Its 1-10 score
// no longer gates. If fewer than BEAT_ARTICLE_FLOOR survive, the next-best
// classified-but-not-kept stories backfill up to the floor.
//
// Scores are cached per article (harvest:scores:<slug>) with RUBRIC_VERSION, so
// a story is scored once a week, not every day, and any rubric edit re-scores.

import { kv } from "@vercel/kv";
import { beatSlug, type Beat } from "./beats";
import { normalizeUrl, type ExaArticle } from "./exa";
import { groupEvents, pickSection, type PickedEvent, type RankedEntry } from "./event-groups";
import { NEAR_MISS_MIN, readPool, utcDay, WIRE_EVIDENCE, type PoolEntry, type PoolStore } from "./harvest";
import { pMeaningfulOf } from "./jev-classify";
import { harvestNoiseReason } from "./filters";
import { isRepeat, readPublishedIndex, type PublishedStory } from "./published-index";
import { judgeSource, trustedSourcesOn } from "./source-policy";
import {
  BEAT_ARTICLE_FLOOR,
  RUBRIC_VERSION,
  SCORING_BATCH_LIMIT,
  createScoringClient,
  deduplicateBySource,
  fetchCompanyLogos,
  scoreCandidates,
  type DigestArticle,
  type DiscoveredCompanyResult,
} from "./summarize";

export const BEAT_CAP = 12;
const BUFFER = 3; // extra kept stories scored in case the LLM drops some as excluded
const MAX_NEW_SCORES_PER_RUN = 30; // two scoring batches; the rest wait for the next run
const AGE_PENALTY_PER_DAY = 0.05;
const SOFT_CAP = 3; // policy, market and unclear events per section
const GENERAL_CAP = 4; // stories the writing step files under General, a second check on the same thing
const PER_SITE_CAP = 2; // stories from one outlet per section
const NOT_NEWS_TITLE = /\b(20\d\d|year)( in)? review\b|^(opinion|column|editorial)\b/i;
const GROUPING_LIMIT = 170; // headlines sent to the grouping call, best first
const SCORES_TTL_SECONDS = 9 * 24 * 60 * 60;

export const scoresKey = (beat: Beat) => `harvest:scores:${beatSlug(beat)}`;

export interface CachedScore {
  rubricVersion: string;
  scoredAt: string;
  article: DigestArticle | null; // null = the LLM excluded or skipped it
}

export type ScoreCache = Record<string, CachedScore>;

export function rankValue(e: PoolEntry, now: Date): number {
  const published = Date.parse(e.publishedAt);
  const ageDays = Number.isFinite(published) ? Math.max(0, (now.getTime() - published) / 86_400_000) : 0;
  return (e.jev ? pMeaningfulOf(e.jev) : 0) - AGE_PENALTY_PER_DAY * ageDays;
}

/** The beat's classified entries, Jev-kept first, each group ranked. Pure. */
export function rankPoolSlice(pool: PoolEntry[], beat: Beat, now: Date): { kept: PoolEntry[]; rest: PoolEntry[] } {
  // Re-check the noise filter at read time so filter fixes also clear entries pooled earlier.
  const slice = pool.filter(e => e.beat === beat && e.jev && !e.filtered && !harvestNoiseReason(e.title));
  const byRank = (a: PoolEntry, b: PoolEntry) => rankValue(b, now) - rankValue(a, now);
  return {
    kept: slice.filter(e => e.keep).sort(byRank),
    rest: slice.filter(e => !e.keep).sort(byRank),
  };
}

function toExaArticle(e: PoolEntry, beat: Beat): ExaArticle {
  return {
    title: e.title,
    url: e.url,
    publishedAt: e.publishedAt,
    text: e.text,
    source: e.source,
    ogImage: e.ogImage,
    beatHint: beat,
  };
}

export type Scorer = (beat: Beat, candidates: ExaArticle[]) => Promise<{
  enriched: DigestArticle[];
  discoveredCompanies: DiscoveredCompanyResult[];
  fallbackUsed: boolean;
}>;

const defaultScorer: Scorer = async (beat, candidates) => {
  const { ai, modelName } = createScoringClient();
  const r = await scoreCandidates(beat, candidates, ai, modelName);
  return { enriched: r.enriched, discoveredCompanies: r.parsed.discoveredCompanies, fallbackUsed: r.fallbackUsed };
};

interface ScoreRun {
  newScores: number;
  failedBatches: number;
  discovered: DiscoveredCompanyResult[];
  fallbackUsed: boolean;
}

/** Score entries that lack a current cached score, within the per-run budget. Mutates `cache`. */
async function fillScores(
  beat: Beat,
  entries: PoolEntry[],
  cache: ScoreCache,
  scorer: Scorer,
  run: ScoreRun,
  now: Date,
): Promise<void> {
  const need = entries
    .filter(e => cache[e.key]?.rubricVersion !== RUBRIC_VERSION)
    .slice(0, Math.max(0, MAX_NEW_SCORES_PER_RUN - run.newScores));
  for (let i = 0; i < need.length; i += SCORING_BATCH_LIMIT) {
    const batch = need.slice(i, i + SCORING_BATCH_LIMIT);
    try {
      const res = await scorer(beat, batch.map(e => toExaArticle(e, beat)));
      run.discovered.push(...res.discoveredCompanies);
      if (res.fallbackUsed) run.fallbackUsed = true;
      const byKey = new Map(res.enriched.map(a => [normalizeUrl(a.url), a]));
      for (const e of batch) {
        const a = byKey.get(e.key);
        // Jev routes; the LLM's beat override is ignored on this path.
        cache[e.key] = { rubricVersion: RUBRIC_VERSION, scoredAt: now.toISOString(), article: a ? { ...a, beat } : null };
      }
      run.newScores += batch.length;
    } catch (err) {
      run.failedBatches++;
      console.error(`[harvest-score] ${beat} - scoring batch failed:`, err instanceof Error ? err.message : String(err));
    }
  }
}

const usable = (e: PoolEntry, cache: ScoreCache) =>
  cache[e.key]?.rubricVersion === RUBRIC_VERSION && cache[e.key]?.article ? cache[e.key]!.article! : null;

export interface PoolBeatResult {
  articles: DigestArticle[];
  discoveredCompanies: DiscoveredCompanyResult[];
  fallbackUsed: boolean;
  stats: { kept: number; rest: number; newScores: number; failedBatches: number; published: number; backfilled: number };
}

export interface PoolBeatDeps {
  store: PoolStore;
  scorer: Scorer;
  readPoolEntries: (now: Date) => Promise<PoolEntry[]>;
  logos: (articles: DigestArticle[]) => Promise<void>;
  group: typeof groupEvents;
  published: (now: Date) => Promise<PublishedStory[]>;
}

const kvStore: PoolStore = {
  get: <T,>(key: string) => kv.get<T>(key),
  setex: (key, ttl, value) => kv.setex(key, ttl, value),
};

const defaultDeps: PoolBeatDeps = {
  store: kvStore,
  scorer: defaultScorer,
  readPoolEntries: async (now) => [...(await readPool(now)).values()].flat(),
  logos: fetchCompanyLogos,
  group: groupEvents,
  published: (now) => readPublishedIndex(now),
};

const AMOUNT_ANY_CURRENCY = /[$€£]\s?(\d+(?:\.\d+)?)\s?(b|m)/gi;
const dealFigures = (title: string) => new Set([...title.matchAll(AMOUNT_ANY_CURRENCY)].map(m => `${m[1]}${m[2].toLowerCase()}`));
const properNouns = (title: string) => new Set(title.match(/\b[A-Z][\w-]{2,}\b/g) ?? []);

/** Drops the weakest General stories past the limit, best-first input, without going under the floor. */
export function capGeneral(ranked: DigestArticle[]): DigestArticle[] {
  const surplus = ranked.filter(a => a.category === "General").slice(GENERAL_CAP);
  const drop = new Set(surplus.slice(Math.max(0, surplus.length - Math.max(0, ranked.length - BEAT_ARTICLE_FLOOR))));
  return ranked.filter(a => !drop.has(a));
}

/** Whole UTC days from `day` to a timestamp; an unreadable date counts as the same day. */
function daysAfter(timestamp: string, day: string): number {
  const days = Math.floor(Date.parse(timestamp) / 86_400_000) - Math.floor(Date.parse(day) / 86_400_000);
  return Number.isFinite(days) ? days : 0;
}

/** Another allowed source, anywhere in the pool, reports the same figure about the same name. */
function hasSecondSource(e: PoolEntry, others: PoolEntry[]): boolean {
  const figures = dealFigures(e.title);
  if (figures.size === 0) return false;
  const names = properNouns(e.title);
  return others.some(
    o => o.source !== e.source && [...dealFigures(o.title)].some(f => figures.has(f)) && [...properNouns(o.title)].some(n => names.has(n)),
  );
}

/**
 * The trusted-source version of rankPoolSlice: allowed sources only, no
 * repeats of old editions, one story per event, policy and market capped.
 * `fill` holds near misses for a quiet section, never clear rejects.
 */
async function choosePoolStories(
  pool: PoolEntry[],
  beat: Beat,
  now: Date,
  deps: PoolBeatDeps,
  rejected: (e: PoolEntry) => boolean,
): Promise<{ kept: PoolEntry[]; rest: PoolEntry[]; fill: PoolEntry[]; alternates: Map<PoolEntry, PoolEntry[]> }> {
  const slice = rankPoolSlice(pool, beat, now);
  let history: PublishedStory[] = [];
  try {
    history = await deps.published(now);
  } catch (err) {
    console.warn(`[harvest-score] ${beat} - published history unavailable:`, err instanceof Error ? err.message : String(err));
  }
  const day = utcDay(now);
  const allowed = (entries: PoolEntry[]): RankedEntry[] =>
    entries.flatMap(entry => {
      const { role } = judgeSource(entry);
      return role === "blocked" ? [] : [{ entry, role, rank: rankValue(entry, now) }];
    });
  const kept = allowed(slice.kept);
  const rest = allowed(slice.rest);
  const near = rest.filter(r => pMeaningfulOf(r.entry.jev!) >= NEAR_MISS_MIN);
  const candidates = [...kept, ...near].filter(r => !NOT_NEWS_TITLE.test(r.entry.title) && !rejected(r.entry)).slice(0, GROUPING_LIMIT);
  const grouped = await deps.group(candidates.map(r => ({ title: r.entry.title, source: r.entry.source })));

  // Once one version of an event has run, the versions from around that day are
  // old news too, whoever published them. Later developments stay.
  const priors = candidates.map(r => isRepeat(r.entry, history, day));
  const groups = grouped.flatMap(g => {
    const runs = g.members.flatMap(i => (priors[i] ? [priors[i]!.firstRun] : []));
    if (runs.length === 0) return [g];
    const firstRun = runs.sort()[0];
    const members = g.members.filter(i => !priors[i] && daysAfter(candidates[i].entry.publishedAt, firstRun) > 1);
    console.log(`[harvest-score] ${beat} - already ran ${firstRun}: "${candidates[g.members[0]].entry.title.slice(0, 80)}", ${members.length} of ${g.members.length} newer`);
    return members.length > 0 ? [{ ...g, members }] : [];
  });
  const isKept = (i: number) => candidates[i].entry.keep;
  const evidence = pool.filter(e => (e.filtered === WIRE_EVIDENCE || !e.filtered) && (e.filtered === WIRE_EVIDENCE || judgeSource(e).role !== "blocked"));
  const logged = (p: PickedEvent) => {
    console.log(`[harvest-score] ${beat} - pick ${p.type} x${p.sites} ${p.role} ${p.entry.source}: "${p.entry.title.slice(0, 90)}"`);
    alternates.set(p.entry, p.alternates);
    return p.entry;
  };
  const corroborated = (r: RankedEntry) => hasSecondSource(r.entry, evidence);

  const alternates = new Map<PoolEntry, PoolEntry[]>();
  return {
    alternates,
    kept: pickSection(candidates, groups.filter(g => g.members.some(isKept)), { cap: BEAT_CAP + BUFFER, softCap: SOFT_CAP, perSite: PER_SITE_CAP, corroborated }).map(logged),
    fill: pickSection(candidates, groups.filter(g => !g.members.some(isKept)), { cap: BEAT_ARTICLE_FLOOR + BUFFER, softCap: 1, perSite: PER_SITE_CAP, corroborated }).map(r => r.entry),
    rest: rest.map(r => r.entry),
  };
}

/**
 * Build one beat from the pool. Throws (so the caller keeps the previous beat
 * cache) when the beat has nothing classified, or when scoring failed and no
 * cached score can fill the section.
 */
export async function buildBeatFromPool(
  beat: Beat,
  opts: { now?: Date; trusted?: boolean; deps?: Partial<PoolBeatDeps> } = {},
): Promise<PoolBeatResult> {
  const deps = { ...defaultDeps, ...opts.deps };
  const now = opts.now ?? new Date();
  const pool = await deps.readPoolEntries(now);
  const trusted = opts.trusted ?? trustedSourcesOn();
  const cache: ScoreCache = (await deps.store.get<ScoreCache>(scoresKey(beat))) ?? {};
  const scoredOut = (e: PoolEntry) => cache[e.key]?.rubricVersion === RUBRIC_VERSION && cache[e.key]?.article === null;
  const { kept, rest, fill, alternates } = trusted
    ? await choosePoolStories(pool, beat, now, deps, scoredOut)
    : { ...rankPoolSlice(pool, beat, now), fill: null, alternates: null };
  if (kept.length + rest.length === 0) {
    throw new Error(`[harvest-score] ${beat} - no classified pool entries`);
  }

  const run: ScoreRun = { newScores: 0, failedBatches: 0, discovered: [], fallbackUsed: false };

  await fillScores(beat, kept.slice(0, BEAT_CAP + BUFFER), cache, deps.scorer, run, now);
  // The scorer sometimes drops one outlet's version of a real event. Try the next outlet's once.
  const stories = kept.map(e => (alternates && scoredOut(e) ? alternates.get(e)?.find(a => !scoredOut(a)) ?? e : e));
  const second = stories.filter((e, i) => e !== kept[i]);
  if (second.length > 0) await fillScores(beat, second, cache, deps.scorer, run, now);
  let chosen = stories.map(e => usable(e, cache)).filter((a): a is DigestArticle => a !== null);
  if (trusted) chosen = capGeneral(chosen);

  let backfilled = 0;
  if (chosen.length < BEAT_ARTICLE_FLOOR) {
    const short = BEAT_ARTICLE_FLOOR - chosen.length;
    const backfillPool = (fill ?? rest).slice(0, short + BUFFER);
    await fillScores(beat, backfillPool, cache, deps.scorer, run, now);
    const extra = backfillPool.map(e => usable(e, cache)).filter((a): a is DigestArticle => a !== null).slice(0, short);
    backfilled = extra.length;
    chosen = [...chosen, ...extra];
  }

  if (chosen.length === 0 && run.failedBatches > 0) {
    throw new Error(`[harvest-score] ${beat} - scoring failed and no cached scores to fall back on`);
  }

  // Allowed sources had nothing worth running: keep the previous section rather than publish an empty one.
  if (trusted && chosen.length === 0) throw new Error(`[harvest-score] ${beat} - no publishable stories from allowed sources`);

  // Keep only cache entries still in the pool, then persist.
  const poolKeys = new Set(pool.map(e => e.key));
  for (const k of Object.keys(cache)) if (!poolKeys.has(k)) delete cache[k];
  await deps.store.setex(scoresKey(beat), SCORES_TTL_SECONDS, cache);

  const articles = deduplicateBySource(chosen)
    .slice(0, BEAT_CAP)
    .sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime());
  await deps.logos(articles);

  const stats = {
    kept: kept.length,
    rest: rest.length,
    newScores: run.newScores,
    failedBatches: run.failedBatches,
    published: articles.length,
    backfilled,
  };
  console.log(`[harvest-score] ${beat} - ${JSON.stringify(stats)}`);
  return { articles, discoveredCompanies: run.discovered, fallbackUsed: run.fallbackUsed, stats };
}
