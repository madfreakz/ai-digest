/**
 * Harvest shadow report (Digest v2, 2g): compares the harvest pool against the
 * stories the legacy per-beat path published over the same days.
 *
 * Run: npm run harvest:report
 * Output: scripts/out/harvest-shadow-<date>.md
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { kv } from "@vercel/kv";
import { POOL_DAYS, poolKey, runKey, poolDays, type HarvestRunSummary, type PoolEntry } from "../lib/harvest";
import { collectPublished, compareShadow, renderShadowReport } from "../lib/harvest-report";
import type { Digest } from "../lib/summarize";

async function main() {
  const now = new Date();
  // Pool keys live 9 days; look back that far so a late report still sees the whole week.
  const days = poolDays(now, POOL_DAYS + 2);
  const pools = await Promise.all(days.map(d => kv.get<PoolEntry[]>(poolKey(d))));
  const runs = (await Promise.all(days.map(d => kv.get<HarvestRunSummary>(runKey(d))))).filter(Boolean) as HarvestRunSummary[];
  const pool = pools.flatMap(p => p ?? []);
  if (pool.length === 0) {
    console.log("No harvest pool in KV yet. Has /api/harvest run?");
    return;
  }
  const since = [...runs.map(r => r.day)].sort()[0] ?? days[days.length - 1];

  const editions: Array<{ date: string; articles: Digest["articles"] }> = [];
  for (const d of days) {
    const digest = await kv.get<Digest>(`digest:archive:${d}`);
    if (digest?.articles?.length) editions.push({ date: d, articles: digest.articles });
  }

  const published = collectPublished(editions, since);
  const md = renderShadowReport(compareShadow(pool, published), runs, pool, since);
  const outDir = join(__dirname, "out");
  mkdirSync(outDir, { recursive: true });
  const outPath = join(outDir, `harvest-shadow-${now.toISOString().slice(0, 10)}.md`);
  writeFileSync(outPath, md);
  console.log(`${pool.length} pool entries, ${published.length} published stories -> ${outPath}`);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
