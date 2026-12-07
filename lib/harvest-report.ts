// Harvest shadow comparison (Digest v2, 2g): pool vs what the legacy per-beat
// path actually published. Pure functions; scripts/harvest-shadow-report.ts
// feeds them from KV and writes the markdown.
//
// Cutover bar for retrieval (plan, Verification 5): the harvest FINDS >= 90%
// of published stories (in the pool, not necessarily kept), every run finishes
// inside 300s, and Mark reviews tables B and C. Keep-recall is reported but is
// not the bar: the legacy path publishes deal-path stories Mark decided to drop
// (Jev readout). Fixture beat accuracy gates the 2b taxonomy swap instead,
// because its fixtures are labeled for the six-beat taxonomy.

import { normalizeUrl } from "./exa";
import type { HarvestRunSummary, PoolEntry } from "./harvest";
import { pMeaningfulOf, pStructuralOf } from "./jev-classify";

export interface PublishedStory {
  key: string;
  url: string;
  title: string;
  beat: string;
  firstDate: string; // first edition it appeared in
}

export interface ShadowComparison {
  publishedTotal: number;
  found: number;
  kept: number;
  beatAgree: number; // among kept
  missedByRetrieval: PublishedStory[];
  droppedByHarvest: Array<{ story: PublishedStory; entry: PoolEntry; why: string }>;
  harvestOnly: PoolEntry[]; // kept by harvest, never published
  keptByBeat: Record<string, number>;
  publishedByBeat: Record<string, number>;
}

export function collectPublished(
  editions: Array<{ date: string; articles: Array<{ url: string; title: string; beat: string }> }>,
  since: string,
): PublishedStory[] {
  const byKey = new Map<string, PublishedStory>();
  for (const ed of [...editions].sort((a, b) => a.date.localeCompare(b.date))) {
    if (ed.date < since) continue;
    for (const a of ed.articles) {
      const key = normalizeUrl(a.url);
      if (!byKey.has(key)) byKey.set(key, { key, url: a.url, title: a.title, beat: a.beat, firstDate: ed.date });
    }
  }
  return [...byKey.values()];
}

function dropReason(e: PoolEntry): string {
  if (e.filtered) return `filtered: ${e.filtered}`;
  if (e.jevError) return `Jev error: ${e.jevError}`;
  if (e.jev && !e.jev.beat) return "Jev: unrelated to AI";
  if (e.jev) {
    return `Jev: P(meaningful+) ${pMeaningfulOf(e.jev).toFixed(2)}, P(structural) ${pStructuralOf(e.jev).toFixed(2)}, P(leverage) ${e.jev.leverage.toFixed(2)}`;
  }
  return "not classified";
}

export function compareShadow(pool: PoolEntry[], published: PublishedStory[]): ShadowComparison {
  const byKey = new Map(pool.map(e => [e.key, e]));
  const publishedKeys = new Set(published.map(p => p.key));
  const out: ShadowComparison = {
    publishedTotal: published.length,
    found: 0,
    kept: 0,
    beatAgree: 0,
    missedByRetrieval: [],
    droppedByHarvest: [],
    harvestOnly: [],
    keptByBeat: {},
    publishedByBeat: {},
  };
  for (const p of published) {
    out.publishedByBeat[p.beat] = (out.publishedByBeat[p.beat] ?? 0) + 1;
    const e = byKey.get(p.key);
    if (!e) {
      out.missedByRetrieval.push(p);
      continue;
    }
    out.found++;
    if (e.keep) {
      out.kept++;
      if (e.beat === p.beat) out.beatAgree++;
    } else {
      out.droppedByHarvest.push({ story: p, entry: e, why: dropReason(e) });
    }
  }
  for (const e of pool) {
    if (!e.keep) continue;
    if (e.beat) out.keptByBeat[e.beat] = (out.keptByBeat[e.beat] ?? 0) + 1;
    if (!publishedKeys.has(e.key)) out.harvestOnly.push(e);
  }
  out.harvestOnly.sort((a, b) => pMeaningfulOf(b.jev!) - pMeaningfulOf(a.jev!));
  return out;
}

const pct = (n: number, d: number) => (d === 0 ? "n/a" : `${Math.round((100 * n) / d)}%`);
const cell = (s: string) => s.replace(/\|/g, "/").replace(/\s+/g, " ").trim();
const link = (title: string, url: string) => `[${cell(title).slice(0, 90)}](${url})`;

export function renderShadowReport(
  cmp: ShadowComparison,
  runs: HarvestRunSummary[],
  pool: PoolEntry[],
  since: string,
): string {
  const lines: string[] = [];
  const maxDuration = Math.max(0, ...runs.map(r => r.durationMs));
  const foundRate = cmp.publishedTotal ? cmp.found / cmp.publishedTotal : 0;
  const barFound = foundRate >= 0.9;
  const barTime = runs.length > 0 && maxDuration < 300_000;

  lines.push("# Harvest shadow report", "");
  lines.push(`Shadow start: ${since}. Harvest runs: ${runs.length}. Pool entries: ${pool.length}.`, "");
  lines.push("## Cutover bar", "");
  lines.push("| Check | Result | Pass |", "|---|---|---|");
  lines.push(`| Harvest finds published stories (>= 90%) | ${cmp.found}/${cmp.publishedTotal} (${pct(cmp.found, cmp.publishedTotal)}) | ${barFound ? "yes" : "no"} |`);
  lines.push(`| Slowest run under 300s | ${(maxDuration / 1000).toFixed(0)}s | ${barTime ? "yes" : "no"} |`);
  lines.push("| Mark's review of tables B and C | fill in \"Your call\" | - |", "");
  lines.push("\"Finds\" means the story is in the pool, whether or not the harvest keeps it. Fixture beat accuracy gates the later six-beat swap, not this cutover.", "");
  lines.push(
    `For context: the harvest would also keep ${cmp.kept}/${cmp.found} of the published stories it found (${pct(cmp.kept, cmp.found)}). ` +
    `Lower is expected, since the deal path is gone. Beat agreement on those: ${cmp.beatAgree}/${cmp.kept} (${pct(cmp.beatAgree, cmp.kept)}).`,
    "",
  );

  lines.push("## Runs", "");
  lines.push("| Day | Cold start | Window | RSS | Exa | Searches | New | Filtered | Classified | Jev fails | Kept (pool) | Seconds | Jev $ |");
  lines.push("|---|---|---|---|---|---|---|---|---|---|---|---|---|");
  for (const r of [...runs].sort((a, b) => a.day.localeCompare(b.day))) {
    lines.push(
      `| ${r.day} | ${r.coldStart ? "yes" : ""} | ${r.windowHours}h | ${r.rssItems} | ${r.exaItems} | ${r.exaSearches} | ${r.newEntries} | ${r.filtered} | ${r.classified} | ${r.jevFailures} | ${r.kept} | ${(r.durationMs / 1000).toFixed(0)} | ${r.jevCost.toFixed(4)} |`,
    );
  }
  lines.push("");

  lines.push("## Volume by beat", "");
  lines.push("| Beat | Published (legacy, unique) | Kept by harvest (pool) |", "|---|---|---|");
  const beats = new Set([...Object.keys(cmp.publishedByBeat), ...Object.keys(cmp.keptByBeat)]);
  for (const b of beats) lines.push(`| ${b} | ${cmp.publishedByBeat[b] ?? 0} | ${cmp.keptByBeat[b] ?? 0} |`);
  lines.push("");

  lines.push(`## A. Published, harvest never found (${cmp.missedByRetrieval.length})`, "");
  lines.push("Retrieval misses. These decide the 90% bar.", "");
  lines.push("| First edition | Beat | Story |", "|---|---|---|");
  for (const p of cmp.missedByRetrieval) lines.push(`| ${p.firstDate} | ${p.beat} | ${link(p.title, p.url)} |`);
  lines.push("");

  lines.push(`## B. Published, harvest found but would drop (${cmp.droppedByHarvest.length})`, "");
  lines.push("Mark \"harvest\" if dropping it is right, \"legacy\" if it belonged in the digest.", "");
  lines.push("| First edition | Beat | Story | Why dropped | Your call |", "|---|---|---|---|---|");
  for (const d of cmp.droppedByHarvest) {
    lines.push(`| ${d.story.firstDate} | ${d.story.beat} | ${link(d.story.title, d.story.url)} | ${cell(d.why)} | |`);
  }
  lines.push("");

  lines.push(`## C. Harvest keeps, never published (${cmp.harvestOnly.length}, top 60)`, "");
  lines.push("Mark \"harvest\" if you'd have wanted it, \"legacy\" if leaving it out was right.", "");
  lines.push("| Seen | Beat | Story | Source | P(meaningful+) | P(structural) | Value toward | Your call |");
  lines.push("|---|---|---|---|---|---|---|---|");
  for (const e of cmp.harvestOnly.slice(0, 60)) {
    lines.push(
      `| ${e.firstSeen.slice(0, 10)} | ${e.beat} | ${link(e.title, e.url)} | ${cell(e.source)} | ${pMeaningfulOf(e.jev!).toFixed(2)} | ${pStructuralOf(e.jev!).toFixed(2)} | ${e.jev!.valueTo} | |`,
    );
  }
  lines.push("");

  const filteredReasons: Record<string, number> = {};
  for (const e of pool) if (e.filtered) filteredReasons[e.filtered] = (filteredReasons[e.filtered] ?? 0) + 1;
  lines.push("## Filtered before Jev", "");
  lines.push("| Reason | Count |", "|---|---|");
  for (const [reason, n] of Object.entries(filteredReasons).sort((a, b) => b[1] - a[1])) lines.push(`| ${reason} | ${n} |`);
  lines.push("");
  return lines.join("\n");
}
