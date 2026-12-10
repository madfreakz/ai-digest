/**
 * Digest v2 fixture eval (plan, Verification 3), $0 Exa when the text cache
 * exists. Gates the six-beat taxonomy swap (2b).
 *
 * 1. Routing: the 17 public fixture stories go through the harvest classifier
 *    (Jev) with the six-beat draft (lib/taxonomy-v2.ts). Bar: >= 15/17.
 * 2. "So what?" (2e draft, lib/scoring-v2.ts): each expected beat's stories are
 *    scored with the v2 rules. Bars: no cloud provider named in any control,
 *    the affected cloud or layer named in >= 7/8 MSFT stories, every
 *    builder <-> cloud story fills hostingDeal correctly, lint clean.
 *
 * Run: npx tsx --env-file=.env.local scripts/eval-v2.ts
 * Output: scripts/out/eval-v2-<date>.md
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import Exa from "exa-js";
import { V2_BEATS, type V2Beat } from "../lib/taxonomy-v2";
import { classifyWithJev, harvestWouldKeep, pMeaningfulOf } from "../lib/jev-classify";
import { sanitizeUntrusted } from "../lib/summarize";
import { scoreCandidatesV2, type ArticleV2 } from "../lib/scoring-v2";
import { lintSoWhat } from "../lib/filters";
import { normalizeUrl } from "../lib/exa";

interface Fixture {
  id: string;
  group: "msft" | "compute" | "control";
  beat: V2Beat;
  alsoOk?: V2Beat[];
  cloudInSoWhat: boolean | null;
  hostingDeal?: { builder: string; cloud: string };
  soWhatNames?: string; // regex source: the cloud or layer an MSFT story's "So what?" should name
  title: string;
  url: string;
  source: string;
  publishedAt: string;
}

const BEAT_BAR = 15;
const fixturesDir = join(__dirname, "fixtures");
const cachePath = join(fixturesDir, ".cache", "v2-text.json");

async function loadText(fixtures: Fixture[]): Promise<Record<string, string>> {
  const cache: Record<string, string> = existsSync(cachePath) ? JSON.parse(readFileSync(cachePath, "utf8")) : {};
  const missing = fixtures.filter(f => !cache[f.id]);
  if (missing.length > 0) {
    console.log(`Fetching text for ${missing.length} fixture(s) from Exa by URL...`);
    const exa = new Exa(process.env.EXA_API_KEY!);
    const res = await exa.getContents(missing.map(f => f.url), { text: { maxCharacters: 1000 } } as any);
    for (const r of res.results) {
      const f = missing.find(m => m.url === r.url);
      if (f) cache[f.id] = ((r as Record<string, unknown>).text as string | undefined) ?? "";
    }
    mkdirSync(join(fixturesDir, ".cache"), { recursive: true });
    writeFileSync(cachePath, JSON.stringify(cache, null, 2) + "\n");
  }
  return cache;
}

async function main() {
  const fixtures = JSON.parse(readFileSync(join(fixturesDir, "v2-stories.json"), "utf8")) as Fixture[];
  const text = await loadText(fixtures);

  const results = await classifyWithJev(
    fixtures.map(f => ({
      url: f.id,
      title: sanitizeUntrusted(f.title, 300),
      source: f.source,
      publishedAt: f.publishedAt,
      excerpt: sanitizeUntrusted(text[f.id], 800),
    })),
    { budgetMs: 120_000, beats: V2_BEATS },
  );

  let correct = 0;
  let cost = 0;
  const rows: string[] = [];
  for (const f of fixtures) {
    const r = results.get(f.id);
    if (!r || "error" in r) {
      rows.push(`| ${f.id} | ${f.group} | ${f.beat} | error: ${r && "error" in r ? r.error : "none"} | no | - | - |`);
      continue;
    }
    cost += r.cost;
    const got = r.verdict.beat as string | null;
    const ok = got === f.beat || (got !== null && (f.alsoOk ?? []).includes(got as V2Beat));
    if (ok) correct++;
    const top = Object.entries(r.verdict.beatProbs).sort((a, b) => b[1] - a[1]).slice(0, 2)
      .map(([k, p]) => `${k} ${p.toFixed(2)}`).join(", ");
    rows.push(
      `| ${f.id} | ${f.group} | ${f.beat}${f.alsoOk ? ` (or ${f.alsoOk.join(", ")})` : ""} | ${got ?? "unrelated"} | ${ok ? "yes" : "**no**"} | ${top} | ${harvestWouldKeep(r.verdict) ? "keep" : "drop"} (${pMeaningfulOf(r.verdict).toFixed(2)}) |`,
    );
  }

  const pass = correct >= BEAT_BAR;

  // ── "So what?" checks with the v2 rules ──────────────────────────────────
  const CLOUD_RE = /\b(Azure|AWS|Amazon Web Services|Google Cloud|GCP)\b/i;
  const byBeat = new Map<V2Beat, Fixture[]>();
  for (const f of fixtures) byBeat.set(f.beat, [...(byBeat.get(f.beat) ?? []), f]);
  const scored = new Map<string, ArticleV2>();
  let modelUsed = "";
  for (const [beat, group] of byBeat) {
    const res = await scoreCandidatesV2(beat, group.map(f => ({
      title: f.title, url: f.url, source: f.source, publishedAt: f.publishedAt, text: text[f.id],
    })));
    modelUsed = res.modelUsed;
    const byUrl = new Map(res.articles.map(a => [normalizeUrl(a.url), a]));
    group.forEach((f, i) => {
      const a = byUrl.get(normalizeUrl(f.url)) ?? res.articles.find(x => x.title === f.title) ?? (res.articles.length === group.length ? res.articles[i] : undefined);
      if (a) scored.set(f.id, a);
    });
  }

  let controlsClean = 0, controlsTotal = 0, msftNamed = 0, msftTotal = 0, dealsOk = 0, dealsTotal = 0, lintOk = 0, spurious = 0;
  const soRows: string[] = [];
  for (const f of fixtures) {
    const a = scored.get(f.id);
    if (!a) {
      soRows.push(`| ${f.id} | ${f.group} | **not returned** | - | - | - | - |`);
      if (f.group === "control") controlsTotal++;
      if (f.soWhatNames) msftTotal++;
      if (f.hostingDeal) dealsTotal++;
      continue;
    }
    const line = a.bdRelevance;
    const lint = lintSoWhat(line);
    if (lint.ok) lintOk++;
    const checks: string[] = [];
    if (f.group === "control") {
      controlsTotal++;
      const named = CLOUD_RE.test(line);
      if (!named) controlsClean++;
      checks.push(named ? "**names a cloud**" : "no cloud: ok");
    }
    if (f.soWhatNames) {
      msftTotal++;
      const hit = new RegExp(`\\b(${f.soWhatNames})`, "i").test(line);
      if (hit) msftNamed++;
      checks.push(hit ? "names cloud/layer: ok" : "**misses cloud/layer**");
    }
    let deal = a.hostingDeal ? `${a.hostingDeal.builder} → ${a.hostingDeal.cloud} (${a.hostingDeal.door})` : "-";
    if (f.hostingDeal) {
      dealsTotal++;
      const hd = a.hostingDeal;
      const ALIASES: Record<string, string> = { "amazon web services": "aws", "microsoft azure": "azure", "google cloud platform": "google cloud" };
      const norm = (x: string) => { const l = x.toLowerCase(); return Object.entries(ALIASES).reduce((acc, [k, v]) => acc.replace(k, v), l); };
      const match = (x: string, y: string) => norm(x).includes(norm(y)) || norm(y).includes(norm(x));
      const ok = !!hd && match(hd.builder, f.hostingDeal.builder) && match(hd.cloud, f.hostingDeal.cloud);
      if (ok) dealsOk++;
      deal += ok ? " ok" : " **wrong**";
    } else if (a.hostingDeal) {
      spurious++;
      deal += " (unexpected)";
    }
    soRows.push(`| ${f.id} | ${f.group} | ${line.replace(/\|/g, "/")} | ${a.valueTo} | ${deal} | ${checks.join("; ") || "-"} | ${lint.ok ? "ok" : lint.issues.join(", ")} (${lint.wordCount}w) |`);
  }
  const soPass = controlsClean === controlsTotal && msftNamed >= 7 && dealsOk === dealsTotal && lintOk === fixtures.length;
  const md = [
    "# Digest v2 fixture eval",
    "",
    `Run ${new Date().toISOString()}. ${fixtures.length} public stories, six-beat draft (lib/taxonomy-v2.ts), Jev cost $${cost.toFixed(4)}.`,
    "",
    `**Beat routing: ${correct}/${fixtures.length} (bar ${BEAT_BAR}): ${pass ? "PASS" : "FAIL"}**`,
    "",
    `**"So what?" (v2 rules, ${modelUsed}): ${soPass ? "PASS" : "FAIL"}.** Controls naming no cloud ${controlsClean}/${controlsTotal} (bar all); MSFT stories naming the cloud or layer ${msftNamed}/${msftTotal} (bar 7); hostingDeal correct ${dealsOk}/${dealsTotal} (bar all), ${spurious} unexpected; lint clean ${lintOk}/${fixtures.length}.`,
    "",
    "| Story | Group | Expected beat | Jev beat | Correct | Top beat probabilities | Harvest gate (P meaningful+) |",
    "|---|---|---|---|---|---|---|",
    ...rows,
    "",
    "## \"So what?\" lines (v2 rules)",
    "",
    "| Story | Group | So what? | Value toward | hostingDeal | Checks | Lint |",
    "|---|---|---|---|---|---|---|",
    ...soRows,
    "",
  ].join("\n");
  const outDir = join(__dirname, "out");
  mkdirSync(outDir, { recursive: true });
  const out = join(outDir, `eval-v2-${new Date().toISOString().slice(0, 10)}.md`);
  writeFileSync(out, md);
  console.log(md);
  console.log(`-> ${out}`);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
