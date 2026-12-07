/**
 * Digest v2 fixture eval (plan, Verification 3), $0 Exa when the text cache
 * exists. Gates the six-beat taxonomy swap (2b).
 *
 * Now: routes the 17 public fixture stories through the harvest classifier
 * (Jev) with the six-beat draft (lib/taxonomy-v2.ts) and checks beat accuracy
 * (bar: >= 15/17) plus whether each story would be kept.
 * With 2e: adds the "So what?" checks (no cloud named in controls, the
 * affected cloud or layer named in >= 7/8 MSFT stories, hostingDeal filled).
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

interface Fixture {
  id: string;
  group: "msft" | "compute" | "control";
  beat: V2Beat;
  alsoOk?: V2Beat[];
  cloudInSoWhat: boolean | null;
  hostingDeal?: { builder: string; cloud: string };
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
  const md = [
    "# Digest v2 fixture eval",
    "",
    `Run ${new Date().toISOString()}. ${fixtures.length} public stories, six-beat draft (lib/taxonomy-v2.ts), Jev cost $${cost.toFixed(4)}.`,
    "",
    `**Beat routing: ${correct}/${fixtures.length} (bar ${BEAT_BAR}): ${pass ? "PASS" : "FAIL"}**`,
    "",
    "\"So what?\" checks run once the v2 scoring rubric (2e) exists.",
    "",
    "| Story | Group | Expected beat | Jev beat | Correct | Top beat probabilities | Harvest gate (P meaningful+) |",
    "|---|---|---|---|---|---|---|",
    ...rows,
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
