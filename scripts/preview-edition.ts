/**
 * Preview an edition built from trusted sources, beside the live one, without
 * touching either. Reads KV (live edition, history, lead memory) and never
 * writes to it: the pool, scores and alerts all stay in memory or in a file.
 *
 *   npx tsx --env-file=.env.local scripts/preview-edition.ts harvest   7-day pull, saved to scripts/out/
 *   npx tsx --env-file=.env.local scripts/preview-edition.ts pick      which stories it would choose, no scoring
 *   npx tsx --env-file=.env.local scripts/preview-edition.ts build     sections and lead from that pool
 *
 * Cost: about 22 Exa searches and 1,000 classifier calls for the harvest, then
 * four grouping calls and up to eight scoring batches for the build.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

process.env.SOURCE_POLICY = "trusted";
process.env.JEV_SHADOW = "off"; // its recorder writes to KV

import { deduplicateAcrossBeats, getPublishedDigest, getRecentLeads, oneSectionPerEvent } from "../lib/beat-digests";
import { BEAT_NAMES } from "../lib/beats";
import { fetchStoryCoverage, normalizeUrl } from "../lib/exa";
import { poolDays, poolKey, readPool, runHarvest, type PoolStore } from "../lib/harvest";
import { buildBeatFromPool } from "../lib/harvest-score";
import { chooseVerifiedLead } from "../lib/lead-check";
import { judgeSource } from "../lib/source-policy";
import type { DigestArticle } from "../lib/summarize";

const OUT = join(__dirname, "out");
const POOL_FILE = join(OUT, "preview-pool.json");
const EDITION_FILE = join(OUT, "preview-edition.json");

function memoryStore(seed: Record<string, unknown> = {}): PoolStore & { data: Map<string, unknown> } {
  const data = new Map(Object.entries(seed));
  return {
    data,
    get: async <T,>(k: string) => (data.get(k) as T) ?? null,
    setex: async (k, _ttl, v) => data.set(k, v),
  };
}

async function harvest() {
  const store = memoryStore();
  const summary = await runHarvest({ trusted: true, forceBackfill: true, deps: { store, alert: async slug => console.warn(`[alert] ${slug}`) } });
  const today = store.data.get(poolKey(summary.day));
  console.log(`day key: ${(JSON.stringify(today).length / 1e6).toFixed(2)} MB`);
  writeFileSync(POOL_FILE, JSON.stringify(Object.fromEntries(store.data)));
}

async function loadPool(now: Date) {
  const store = memoryStore(JSON.parse(readFileSync(POOL_FILE, "utf8")));
  return { store, pool: [...(await readPool(now, poolDays(now).length, store)).values()].flat() };
}

/** Choices only (they are logged as they are made): the scoring call is stubbed out. */
async function pick() {
  const now = new Date();
  const { store, pool } = await loadPool(now);
  await Promise.all(
    BEAT_NAMES.map(beat =>
      buildBeatFromPool(beat, {
        now,
        trusted: true,
        deps: { store, readPoolEntries: async () => pool, logos: async () => {}, scorer: async () => ({ enriched: [], discoveredCompanies: [], fallbackUsed: false }) },
      }).catch(() => undefined),
    ),
  );
}

async function build() {
  const now = new Date();
  const { store, pool } = await loadPool(now);
  const started = Date.now();
  const sections = await Promise.all(
    BEAT_NAMES.map(async beat => {
      try {
        const r = await buildBeatFromPool(beat, { now, trusted: true, deps: { store, readPoolEntries: async () => pool, logos: async () => {} } });
        return r.articles;
      } catch (err) {
        console.error(`${beat}:`, err instanceof Error ? err.message : String(err));
        return [] as DigestArticle[];
      }
    }),
  );
  let articles = await oneSectionPerEvent(deduplicateAcrossBeats(sections.flat()));
  const leads = await getRecentLeads();
  const verified = await chooseVerifiedLead(
    articles,
    {
      urls: new Set(leads.map(l => normalizeUrl(l.url))),
      storyIds: new Set(leads.map(l => l.storyId.toLowerCase())),
      leads: leads.map(l => ({ storyId: l.storyId, title: l.title })),
    },
    fetchStoryCoverage,
  );
  articles = verified.articles;
  const live = await getPublishedDigest();
  writeFileSync(EDITION_FILE, JSON.stringify({ builtAt: now.toISOString(), leadUrl: verified.lead.url, articles, live: live?.articles ?? [], liveLead: live?.synthesis?.featuredArticleUrl }, null, 1));

  console.log(`\nbuilt in ${((Date.now() - started) / 1000).toFixed(0)}s, ${articles.length} stories, ${verified.searches} lead search(es)\nLEAD ${verified.lead.source} | ${verified.lead.title}`);
  for (const beat of BEAT_NAMES) {
    const list = articles.filter(a => a.beat === beat);
    console.log(`\n## ${beat} (${list.length}; live ${live?.articles.filter(a => a.beat === beat).length ?? 0})`);
    for (const a of list) console.log(`  ${a.publishedAt.slice(5, 10)} ${judgeSource({ url: a.url, title: a.title, text: a.summary }).role.padEnd(10)} ${a.category.padEnd(12)} ${a.source} | ${a.title.slice(0, 100)}`);
  }
}

mkdirSync(OUT, { recursive: true });
const step = { harvest, pick, build }[process.argv[2] ?? ""];
if (!step) {
  console.error("Usage: preview-edition.ts harvest|pick|build");
  process.exit(1);
}
step().catch(err => {
  console.error(err);
  process.exit(1);
});
