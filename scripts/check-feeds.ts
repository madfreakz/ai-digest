/**
 * Check candidate RSS/Atom feeds before they go into the six-beat taxonomy
 * (Digest v2 plan, Verification 4). A bad feed URL fails silently in
 * production as 0 items, so every URL is fetched and parsed here first.
 *
 * For each candidate it tries the URL options in order and reports the first
 * that parses: items in the last 7 days, items in the last 48h (to spot noisy
 * feeds that need a cap or a title filter), and a few sample titles.
 *
 * Run: npx tsx scripts/check-feeds.ts [--json]
 * Output: scripts/out/feed-check-<date>.md
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseFeedXml } from "../lib/rss";
import { V2_FEED_CANDIDATES } from "../lib/taxonomy-v2";

const DAY = 86_400_000;
const UA = "FrontierAIDigest/1.0 (+https://frontier-ai-digest.vercel.app)";

interface FeedResult {
  beat: string;
  name: string;
  url: string | null;
  status: string;
  items7d: number;
  items48h: number;
  samples: string[];
}

async function tryUrl(url: string) {
  const res = await fetch(url, {
    headers: { "User-Agent": UA, Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml" },
    signal: AbortSignal.timeout(10_000),
    redirect: "follow",
  });
  if (!res.ok) return { ok: false as const, status: `HTTP ${res.status}` };
  const xml = await res.text();
  const now = Date.now();
  const week = parseFeedXml(xml, "AI Labs", new URL(url).hostname, now - 7 * DAY, 500);
  if (week.length === 0 && !/<(rss|feed|rdf:RDF)\b/i.test(xml)) return { ok: false as const, status: "not a feed" };
  const recent = week.filter(a => Date.parse(a.publishedAt) >= now - 2 * DAY);
  return { ok: true as const, items7d: week.length, items48h: recent.length, samples: week.slice(0, 3).map(a => a.title) };
}

async function main() {
  const results: FeedResult[] = [];
  for (const c of V2_FEED_CANDIDATES) {
    const errors: string[] = [];
    let done = false;
    for (const url of c.urls) {
      try {
        const r = await tryUrl(url);
        if (r.ok) {
          results.push({ beat: c.beat, name: c.name, url, status: "ok", items7d: r.items7d, items48h: r.items48h, samples: r.samples });
          done = true;
          break;
        }
        errors.push(`${r.status} @ ${url}`);
      } catch (err) {
        errors.push(`${err instanceof Error ? err.message.slice(0, 60) : String(err)} @ ${url}`);
      }
    }
    if (!done) results.push({ beat: c.beat, name: c.name, url: null, status: errors.join("; "), items7d: 0, items48h: 0, samples: [] });
    console.log(`${done ? "ok  " : "FAIL"} ${c.beat} | ${c.name}`);
  }

  const lines = ["# Feed check", "", `Run ${new Date().toISOString()}.`, "", "| Beat | Feed | URL | 7d | 48h | Status | Sample titles |", "|---|---|---|---|---|---|---|"];
  for (const r of results) {
    const samples = r.samples.map(s => s.replace(/\|/g, "/").slice(0, 70)).join(" · ");
    lines.push(`| ${r.beat} | ${r.name} | ${r.url ?? "-"} | ${r.items7d} | ${r.items48h} | ${r.status.replace(/\|/g, "/")} | ${samples} |`);
  }
  const outDir = join(__dirname, "out");
  mkdirSync(outDir, { recursive: true });
  const out = join(outDir, `feed-check-${new Date().toISOString().slice(0, 10)}.md`);
  writeFileSync(out, lines.join("\n") + "\n");
  if (process.argv.includes("--json")) console.log(JSON.stringify(results, null, 2));
  console.log(`-> ${out}`);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
