/**
 * Build one beat from the harvest pool without touching the live beat cache.
 * It does write the beat's score cache (harvest:scores:<slug>), which the
 * harvest path reuses later. Costs one or two scoring calls.
 *
 * Run: npx tsx --env-file=.env.local scripts/harvest-dry-run.ts "AI Labs"
 */
import { kv } from "@vercel/kv";
import { buildBeatFromPool } from "../lib/harvest-score";
import { isBeat } from "../lib/beats";
import type { DigestArticle } from "../lib/summarize";

async function main() {
  const beat = process.argv[2] ?? "AI Labs";
  if (!isBeat(beat)) throw new Error(`Unknown beat: ${beat}`);
  const r = await buildBeatFromPool(beat);
  const legacy = (await kv.get<DigestArticle[]>(`beat:${beat}:articles`)) ?? [];
  console.log(`\n${beat}: harvest ${r.articles.length} | legacy cache ${legacy.length} | stats ${JSON.stringify(r.stats)}\n`);
  console.log("HARVEST:");
  for (const a of r.articles) console.log(`  - ${a.title.slice(0, 90)}\n      So what: ${a.bdRelevance}`);
  console.log("\nLEGACY (current live cache):");
  for (const a of legacy) console.log(`  - [${a.relevanceScore}${a.dealSignal ? " deal" : ""}] ${a.title.slice(0, 90)}`);
}

main().catch(err => { console.error(err); process.exit(1); });
