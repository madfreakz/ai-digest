import Exa from "exa-js";
import { COMPANIES, type Beat } from "./companies";
import { SOURCE_LIST } from "./source-list";

export interface ExaArticle {
  title: string;
  url: string;
  publishedAt: string;
  text?: string;
  source?: string;
  ogImage: string | null;
  beatHint: Beat;
}

// Article text fetched per result. Exa bills contents per result, not per
// character, so a longer excerpt is free here; summarizeBeat feeds up to 800
// characters of it to the scoring prompt (input tokens only).
const ARTICLE_TEXT_CHARS = 1000;

const QUERIES_PHYSICAL_AI = [
  "humanoid robotics companies raising capital or announcing commercial partnerships",
  "embodied AI and physical robotics enterprise deployment contracts and milestones",
  "robotics company product launches, competitive moves, or strategic hires",
];

const QUERIES_AI_INFRASTRUCTURE = [
  "AI developer infrastructure and tooling companies announcing funding or product milestones",
  "vector databases, LLM observability, and ML platform providers announcing deals or launches",
  "AI compute and cloud infrastructure companies raising capital or forming partnerships",
];

const QUERIES_AI_LABS = [
  "foundation model laboratories releasing new models or announcing major research breakthroughs",
  "AI research lab funding rounds, valuations, and strategic partnerships",
  "AI safety and alignment research announcements and institutional moves",
];

const QUERIES_VERTICAL_AI = [
  "vertical AI software companies signing enterprise customers or announcing ARR growth",
  "AI agent and workflow automation companies raising capital or announcing partnerships",
  "AI copilot products winning enterprise contracts or expanding into new verticals",
];

const TC_QUERIES: Record<Beat, string> = {
  "Physical AI":       "robotics humanoid AI companies breakthroughs partnerships launches",
  "AI Infrastructure": "AI infrastructure compute tooling companies product launches partnerships",
  "AI Labs":           "AI lab foundation model research breakthroughs releases partnerships",
  "Vertical AI":       "vertical AI software agent companies enterprise launches partnerships",
};

const VC_DOMAINS = [
  "a16z.com", "sequoiacap.com", "benchmark.com", "greylock.com",
  "khoslaventures.com", "luxcapital.com", "eclipse.vc", "radical.vc",
  "lsvp.com", "redpoint.com", "conviction.com", "nea.com",
  "indexventures.com", "generalcatalyst.com", "kleinerperkins.com",
  "insightpartners.com", "dcvc.com", "accel.com", "coatue.com",
  "menlovc.com", "bvp.com", "sparkcapital.com",
];

export const BEAT_QUERIES: [Beat, string[]][] = [
  ["Physical AI",       QUERIES_PHYSICAL_AI],
  ["AI Infrastructure", QUERIES_AI_INFRASTRUCTURE],
  ["AI Labs",           QUERIES_AI_LABS],
  ["Vertical AI",       QUERIES_VERTICAL_AI],
];

// Strip tracking params, hash, trailing slash, www prefix, lowercase host.
// Two Exa results pointing at the same canonical article but with different
// utm tags / trailing slashes were producing duplicate cards. See Backlog 2026-05-21.
const TRACKING_PARAMS = /^(utm_|ref$|source$|fbclid$|gclid$|mc_(cid|eid)$)/;
export function normalizeUrl(raw: string): string {
  try {
    const u = new URL(raw);
    u.hostname = u.hostname.replace(/^www\./, "").toLowerCase();
    u.hash = "";
    for (const key of Array.from(u.searchParams.keys())) {
      if (TRACKING_PARAMS.test(key)) u.searchParams.delete(key);
    }
    let s = u.toString();
    if (s.endsWith("/") && u.pathname !== "/") s = s.slice(0, -1);
    return s;
  } catch {
    return raw;
  }
}

/**
 * An Exa result with no date gets the earliest date its search allowed. It used
 * to get today's, which made undated pages look like the freshest news.
 */
export function undatedAs(publishedDate: string | null | undefined, windowStart: string): string {
  return publishedDate ?? new Date(windowStart).toISOString();
}

async function withRetry<T>(fn: () => Promise<T>, maxAttempts = 3, baseDelay = 500): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < maxAttempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (i < maxAttempts - 1) {
        await new Promise(r => setTimeout(r, baseDelay * Math.pow(2, i)));
      }
    }
  }
  throw lastErr;
}

async function runBeatQueries(
  beat: Beat,
  queries: string[],
  exa: Exa,
  startDate: string,
  seenUrls: Set<string>,
): Promise<ExaArticle[]> {
  const results: ExaArticle[] = [];

  const allQueries: Array<{ query: string; opts: Record<string, unknown> }> = queries.map(q => ({
    query: q,
    opts: { type: "neural", numResults: 10, startPublishedDate: startDate, text: { maxCharacters: ARTICLE_TEXT_CHARS } },
  }));

  const tcQuery = TC_QUERIES[beat];
  if (tcQuery) {
    allQueries.push({
      query: tcQuery,
      opts: {
        type: "neural",
        numResults: 5,
        startPublishedDate: startDate,
        text: { maxCharacters: ARTICLE_TEXT_CHARS },
        includeDomains: ["techcrunch.com"],
      },
    });
  }

  await Promise.allSettled(
    allQueries.map(async ({ query, opts }) => {
      const isTc = "includeDomains" in opts;
      const label = isTc ? `[TC] "${query.slice(0, 40)}..."` : `"${query.slice(0, 40)}..."`;
      try {
        const result = await withRetry(() =>
          exa.searchAndContents(query, opts as any)
        );
        console.log(`[exa] ${beat} - query: ${label} - results: ${result.results.length}`);
        for (const item of result.results) {
          const normalized = normalizeUrl(item.url);
          if (!seenUrls.has(normalized)) {
            let hostname: string;
            try {
              hostname = new URL(item.url).hostname.replace(/^www\./, "");
            } catch {
              console.warn(`[exa] ${beat} - skipping malformed URL: ${String(item.url).slice(0, 80)}`);
              continue;
            }
            seenUrls.add(normalized);
            const image = (item as Record<string, unknown>).image as string | null;
            results.push({
              title: item.title ?? "Untitled",
              url: item.url,
              publishedAt: undatedAs(item.publishedDate, startDate),
              text: (item as Record<string, unknown>).text as string | undefined,
              source: hostname,
              ogImage: image ?? null,
              beatHint: beat,
            });
          }
        }
      } catch (err) {
        console.error(`[exa] ${beat} - query: ${label} - error:`, err instanceof Error ? err.message : String(err));
      }
    })
  );
  return results;
}

export async function fetchBeatNews(beat: Beat): Promise<ExaArticle[]> {
  const exa = new Exa(process.env.EXA_API_KEY!);
  const sevenDaysAgo = new Date();
  sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
  const startDate = sevenDaysAgo.toISOString().split("T")[0];
  const queries = BEAT_QUERIES.find(([b]) => b === beat)?.[1] ?? [];
  return runBeatQueries(beat, queries, exa, startDate, new Set());
}

export async function fetchAllNews(): Promise<ExaArticle[]> {
  const exa = new Exa(process.env.EXA_API_KEY!);

  const sevenDaysAgo = new Date();
  sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
  const startDate = sevenDaysAgo.toISOString().split("T")[0];

  const seenUrls = new Set<string>();
  const beatResultArrays = await Promise.allSettled(
    BEAT_QUERIES.map(([beat, queries]) => runBeatQueries(beat, queries, exa, startDate, seenUrls))
  );

  return beatResultArrays.flatMap(r => r.status === "fulfilled" ? r.value : []);
}

// ── Harvest (Digest v2, 2g) ──────────────────────────────────────────────────
// One daily pull for every beat into a shared pool, instead of a 7-day search
// per beat. The beat queries are reused as-is (the shadow week compares
// retrieval on the current taxonomy) and the window is 72h: Exa can index
// stories days late, and the pool already holds everything older.
//
// TechCrunch keeps legacy's exact setup: the 4 per-beat queries, 5 results
// each, over 7 days. The shadow week ran one broad TechCrunch query over 72h
// and missed TechCrunch stories legacy found, one of them 7 days old when
// legacy ran it (2026-12-14 readout). The pool drops repeats, so the longer
// window only costs a few duplicate pages a day.
export const HARVEST_TC_WINDOW_HOURS = 7 * 24;
export const HARVEST_TC_RESULTS = 5;

export interface HarvestExaJob {
  hint: Beat;
  query: string;
  opts: Record<string, unknown>;
}

/** The harvest's Exa searches for one run. Pure, so tests can check the plan. */
export function buildHarvestJobs(now: Date, windowHours: number, includeVcBlogs: boolean): HarvestExaJob[] {
  const startDate = new Date(now.getTime() - windowHours * 60 * 60 * 1000).toISOString();
  const tcStartDate = new Date(now.getTime() - Math.max(windowHours, HARVEST_TC_WINDOW_HOURS) * 60 * 60 * 1000).toISOString();
  const text = { maxCharacters: ARTICLE_TEXT_CHARS };

  const jobs: HarvestExaJob[] = [];
  for (const [beat, queries] of BEAT_QUERIES) {
    for (const q of queries) {
      jobs.push({ hint: beat, query: q, opts: { type: "neural", numResults: 10, startPublishedDate: startDate, text } });
    }
  }
  for (const [beat, query] of Object.entries(TC_QUERIES) as Array<[Beat, string]>) {
    jobs.push({
      hint: beat,
      query,
      opts: { type: "neural", numResults: HARVEST_TC_RESULTS, startPublishedDate: tcStartDate, text, includeDomains: ["techcrunch.com"] },
    });
  }
  if (includeVcBlogs) {
    jobs.push({
      hint: "AI Labs",
      query: "AI startup portfolio company funding announcement",
      opts: { type: "neural", numResults: 10, startPublishedDate: startDate, text, includeDomains: VC_DOMAINS },
    });
  }
  return jobs;
}

// ── Trusted searches (SOURCE_POLICY=trusted) ─────────────────────────────────
// Most outlets arrive through their feeds (lib/rss.ts), so searches only cover
// what has no feed, plus companies' own sites. Two outlets get their own search:
// Data Center Dynamics took every result when it shared one, and The Robot
// Report is the main robotics outlet but its feed refuses us most days.
const SOLO_SEARCHES: Array<{ domain: string; hint: Beat; query: string }> = [
  { domain: "datacenterdynamics.com", hint: "AI Infrastructure", query: QUERIES_AI_INFRASTRUCTURE[2] },
  { domain: "therobotreport.com", hint: "Physical AI", query: TC_QUERIES["Physical AI"] },
];

/** The searches for one trusted run: 26, plus the VC query on its days. Pure. */
export function buildTrustedJobs(now: Date, windowHours: number, includeVcBlogs: boolean): HarvestExaJob[] {
  const text = { maxCharacters: ARTICLE_TEXT_CHARS };
  const since = (hours: number) => new Date(now.getTime() - hours * 60 * 60 * 1000).toISOString();
  const listed = new Map(SOURCE_LIST.map(s => [s.domain, s]));
  const noFeed = SOURCE_LIST.filter(
    s => !s.feed && (s.role === "full" || s.role === "supporting") && !SOLO_SEARCHES.some(solo => solo.domain === s.domain),
  ).map(s => s.domain);
  const companySites = [
    ...new Set([
      ...COMPANIES.flatMap(c => (c.domain && !listed.has(c.domain) ? [c.domain] : [])),
      ...SOURCE_LIST.filter(s => s.role === "own-news" && !s.feed && !VC_DOMAINS.includes(s.domain)).map(s => s.domain),
    ]),
  ];
  const wires = SOURCE_LIST.filter(s => s.role === "press-release").map(s => s.domain);
  const vcFirms = VC_DOMAINS.filter(d => listed.get(d)?.role === "own-news");

  const job = (hint: Beat, query: string, includeDomains?: string[], hours = windowHours, numResults = 10): HarvestExaJob => ({
    hint,
    query,
    opts: { type: "neural", numResults, startPublishedDate: since(hours), text, ...(includeDomains ? { includeDomains } : {}) },
  });

  const jobs: HarvestExaJob[] = [];
  for (const [beat, queries] of BEAT_QUERIES) {
    jobs.push(job(beat, queries[0], noFeed), job(beat, queries[1], noFeed));
    jobs.push(job(beat, queries[2], companySites));
    // Tracked companies' releases, and second-source evidence for smaller deals.
    jobs.push(job(beat, queries[0], wires));
    // Open web: finds listed outlets' stories too, and shows which unlisted
    // sites keep turning up (blockedSites in the run record).
    jobs.push(job(beat, queries[0]));
    jobs.push(job(beat, TC_QUERIES[beat], ["techcrunch.com"], Math.max(windowHours, HARVEST_TC_WINDOW_HOURS), HARVEST_TC_RESULTS));
  }
  for (const solo of SOLO_SEARCHES) jobs.push(job(solo.hint, solo.query, [solo.domain]));
  if (includeVcBlogs) jobs.push(job("AI Labs", "AI startup portfolio company funding announcement", vcFirms));
  return jobs;
}

export interface HarvestExaResult {
  articles: ExaArticle[];
  searches: number;
  failures: number;
}

export async function fetchHarvestNews(
  windowHours: number,
  includeVcBlogs: boolean,
  buildJobs: typeof buildHarvestJobs = buildHarvestJobs,
): Promise<HarvestExaResult> {
  const exa = new Exa(process.env.EXA_API_KEY!);
  const jobs = buildJobs(new Date(), windowHours, includeVcBlogs);

  const seen = new Set<string>();
  const articles: ExaArticle[] = [];
  let failures = 0;
  await Promise.allSettled(
    jobs.map(async ({ hint, query, opts }) => {
      try {
        const result = await withRetry(() => exa.searchAndContents(query, opts as any));
        console.log(`[harvest:exa] "${query.slice(0, 40)}..." - results: ${result.results.length}`);
        for (const item of result.results) {
          let hostname: string;
          try {
            hostname = new URL(item.url).hostname.replace(/^www\./, "");
          } catch {
            continue;
          }
          const normalized = normalizeUrl(item.url);
          if (seen.has(normalized)) continue;
          seen.add(normalized);
          articles.push({
            title: item.title ?? "Untitled",
            url: item.url,
            publishedAt: undatedAs(item.publishedDate, opts.startPublishedDate as string),
            text: (item as Record<string, unknown>).text as string | undefined,
            source: hostname,
            ogImage: ((item as Record<string, unknown>).image as string | null) ?? null,
            beatHint: hint,
          });
        }
      } catch (err) {
        failures++;
        console.error(`[harvest:exa] "${query.slice(0, 40)}..." failed:`, err instanceof Error ? err.message : String(err));
      }
    }),
  );
  return { articles, searches: jobs.length, failures };
}

export async function fetchVcBlogArticles(): Promise<ExaArticle[]> {
  const exa = new Exa(process.env.EXA_API_KEY!);
  const sevenDaysAgo = new Date();
  sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
  const startDate = sevenDaysAgo.toISOString().split("T")[0];

  try {
    const result = await withRetry(() =>
      exa.searchAndContents("AI startup portfolio company funding announcement", {
        type: "neural",
        numResults: 10,
        startPublishedDate: startDate,
        text: { maxCharacters: ARTICLE_TEXT_CHARS },
        includeDomains: VC_DOMAINS,
      } as any)
    );
    console.log(`[exa] VC blog query returned ${result.results.length} results`);
    const vcArticles: ExaArticle[] = [];
    for (const item of result.results) {
      let hostname: string;
      try {
        hostname = new URL(item.url).hostname.replace(/^www\./, "");
      } catch {
        console.warn(`[exa] VC blog query - skipping malformed URL: ${String(item.url).slice(0, 80)}`);
        continue;
      }
      const image = (item as Record<string, unknown>).image as string | null;
      vcArticles.push({
        title: item.title ?? "Untitled",
        url: item.url,
        publishedAt: undatedAs(item.publishedDate, startDate),
        text: (item as Record<string, unknown>).text as string | undefined,
        source: hostname,
        ogImage: image ?? null,
        beatHint: "AI Labs" as Beat,
      });
    }
    return vcArticles;
  } catch (err) {
    console.error("[exa] VC blog query failed:", err instanceof Error ? err.message : String(err));
    return [];
  }
}

const COVERAGE_LOOKBACK_DAYS = 365;

/** Who else reported this story, over the past year (lib/lead-check.ts). One search. */
export async function fetchStoryCoverage(story: { title: string; summary: string }): Promise<Array<{ title: string; url: string; publishedAt: string; text?: string }>> {
  const exa = new Exa(process.env.EXA_API_KEY!);
  const startPublishedDate = new Date(Date.now() - COVERAGE_LOOKBACK_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const query = `${story.title}. ${story.summary}`.slice(0, 400);
  const result = await withRetry(() =>
    exa.searchAndContents(query, { type: "auto", numResults: 10, startPublishedDate, text: { maxCharacters: 500 } } as any),
  );
  // Undated results say nothing about when the story broke.
  return result.results.flatMap(item =>
    item.publishedDate
      ? [{ title: item.title ?? "", url: item.url, publishedAt: item.publishedDate, text: (item as Record<string, unknown>).text as string | undefined }]
      : [],
  );
}
