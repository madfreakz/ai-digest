/**
 * Build the Digest v2 fixture set (plan, Verification 3) from public articles.
 * One Exa search per story. Writes scripts/fixtures/v2-stories.json (title,
 * URL, date and our expected labels; committed) and the first 1000 characters
 * of each article to scripts/fixtures/.cache/v2-text.json (git-ignored: the
 * repo is public and publishers own the text). Re-run only to refresh the set
 * (17 searches, about $0.10); eval-v2 refetches missing text by URL.
 *
 * Labels are ours; article fields are the publisher's. Nothing here comes from
 * private notes.
 *
 * Run: npx tsx --env-file=.env.local scripts/build-v2-fixtures.ts
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import Exa from "exa-js";
import type { V2Beat } from "../lib/taxonomy-v2";

export interface FixtureSpec {
  id: string;
  query: string;
  after: string; // ISO date the article was published on or after
  before?: string;
  group: "msft" | "compute" | "control";
  beat: V2Beat;
  alsoOk?: V2Beat[]; // builder <-> cloud stories sit on the boundary by design
  cloudInSoWhat: boolean | null; // true: should name the affected cloud or layer; false: must name no cloud
  hostingDeal?: { builder: string; cloud: string };
}

const SPECS: FixtureSpec[] = [
  { id: "lovable-deploy-azure", query: "Lovable Deploy on Azure private preview enterprise", after: "2026-10-10", before: "2026-10-25", group: "msft", beat: "Cloud & Hosting", alsoOk: ["Agentic Dev"], cloudInSoWhat: true, hostingDeal: { builder: "Lovable", cloud: "Azure" } },
  { id: "replit-byoc", query: "Replit bring your own cloud Azure Google Cloud AWS", after: "2026-10-10", before: "2026-10-25", group: "msft", beat: "Cloud & Hosting", alsoOk: ["Agentic Dev"], cloudInSoWhat: true, hostingDeal: { builder: "Replit", cloud: "Azure" } },
  { id: "aca-sandboxes", query: "Azure Container Apps Sandboxes public preview", after: "2026-05-25", before: "2026-06-20", group: "msft", beat: "Cloud & Hosting", cloudInSoWhat: true },
  { id: "github-spark-retired", query: "GitHub Spark retirement no new apps", after: "2026-06-01", before: "2026-08-15", group: "msft", beat: "Agentic Dev", cloudInSoWhat: true },
  { id: "neon-azure-retired", query: "Neon Azure Native Integration retired new projects", after: "2026-01-15", before: "2026-03-15", group: "msft", beat: "Cloud & Hosting", cloudInSoWhat: true },
  { id: "ignite-microsoft-iq", query: "Microsoft IQ generally available Ignite Work IQ Foundry IQ", after: "2026-11-10", before: "2026-11-25", group: "msft", beat: "Enterprise Agents", cloudInSoWhat: true },
  { id: "lovable-google-cloud", query: "Lovable Google Cloud multi-year agreement", after: "2026-05-25", before: "2026-07-10", group: "msft", beat: "Cloud & Hosting", alsoOk: ["Agentic Dev"], cloudInSoWhat: true, hostingDeal: { builder: "Lovable", cloud: "Google Cloud" } },
  { id: "v0-aws-databases", query: "v0 Vercel AWS databases provision", after: "2026-01-01", before: "2026-12-01", group: "msft", beat: "Cloud & Hosting", alsoOk: ["Agentic Dev"], cloudInSoWhat: true, hostingDeal: { builder: "v0", cloud: "AWS" } },
  { id: "coreweave-loan", query: "Morgan Stanley MUFG arrange $4.5B loan CoreWeave", after: "2026-11-15", before: "2026-12-06", group: "compute", beat: "Compute", cloudInSoWhat: null },
  { id: "amazon-trainium-sale", query: "Amazon to sell Trainium chips to other companies", after: "2026-11-15", before: "2026-12-06", group: "compute", beat: "Compute", cloudInSoWhat: null },
  { id: "gpt-6-sol-luna", query: "Introducing GPT-6 Sol and Luna OpenAI", after: "2026-11-15", before: "2026-12-06", group: "control", beat: "Models & Labs", cloudInSoWhat: false },
  { id: "simplexity-100m", query: "Simplexity Robotics raises $100M Ant Group", after: "2026-11-15", before: "2026-12-06", group: "control", beat: "Physical AI", cloudInSoWhat: false },
  { id: "agentforce-coworker", query: "Agentforce Coworker surpasses 185,000 users Salesforce", after: "2026-11-15", before: "2026-12-06", group: "control", beat: "Enterprise Agents", cloudInSoWhat: false },
  { id: "molmo-3", query: "Molmo 3 open vision-language model 3D grounding Ai2", after: "2026-11-15", before: "2026-12-07", group: "control", beat: "Models & Labs", cloudInSoWhat: false },
  { id: "copilotforce", query: "Salesforce and Microsoft unveil Copilotforce CRM workflows inside Copilot", after: "2026-11-15", before: "2026-12-06", group: "control", beat: "Enterprise Agents", cloudInSoWhat: false },
  { id: "jeff-dean-seed", query: "Jeff Dean Discovery Loop raises $1.2 billion seed automate AI research", after: "2026-11-15", before: "2026-12-07", group: "control", beat: "Models & Labs", cloudInSoWhat: false },
  { id: "cognition-78b", query: "Cognition reaches $78B valuation", after: "2026-11-15", before: "2026-12-07", group: "control", beat: "Agentic Dev", cloudInSoWhat: false },
];

async function main() {
  const exa = new Exa(process.env.EXA_API_KEY!);
  const out = [];
  const textById: Record<string, string> = {};
  for (const spec of SPECS) {
    const res = await exa.searchAndContents(spec.query, {
      type: "neural",
      numResults: 3,
      startPublishedDate: spec.after,
      ...(spec.before ? { endPublishedDate: spec.before } : {}),
      text: { maxCharacters: 1000 },
    } as any);
    const top = res.results[0];
    if (!top) {
      console.log(`MISS ${spec.id}`);
      continue;
    }
    console.log(`${spec.id}\n  -> ${top.title} | ${top.url} | ${top.publishedDate?.slice(0, 10)}`);
    for (const alt of res.results.slice(1)) console.log(`     alt: ${alt.title} | ${alt.url}`);
    const { query: _q, after: _a, before: _b, ...labels } = spec;
    out.push({
      ...labels,
      title: top.title ?? "Untitled",
      url: top.url,
      source: new URL(top.url).hostname.replace(/^www\./, ""),
      publishedAt: top.publishedDate ?? spec.after,
    });
    textById[spec.id] = ((top as Record<string, unknown>).text as string | undefined)?.slice(0, 1000) ?? "";
  }
  const dir = join(__dirname, "fixtures");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "v2-stories.json"), JSON.stringify(out, null, 2) + "\n");
  mkdirSync(join(dir, ".cache"), { recursive: true });
  writeFileSync(join(dir, ".cache", "v2-text.json"), JSON.stringify(textById, null, 2) + "\n");
  console.log(`\n${out.length}/${SPECS.length} fixtures -> scripts/fixtures/v2-stories.json`);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
