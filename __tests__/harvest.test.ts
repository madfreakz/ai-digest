import { test, describe } from "node:test";
import assert from "node:assert";
import { harvestNoiseReason } from "../lib/filters";
import {
  HARVEST_BEAT_CRITERIA,
  classifyWithJev,
  harvestWouldKeep,
  parseClassifyResponse,
  type ClassifyResult,
  type HarvestVerdict,
} from "../lib/jev-classify";
import { admitNewItems, poolKey, runHarvest, runKey, type PoolEntry, type PoolStore } from "../lib/harvest";
import { collectPublished, compareShadow, renderShadowReport } from "../lib/harvest-report";
import { buildHarvestJobs, HARVEST_TC_RESULTS, HARVEST_TC_WINDOW_HOURS, type ExaArticle } from "../lib/exa";

// Titles from the 2026-12-07 Jev readout (public headlines).
const NOISE = [
  "Robots digest — Nov 24, 2026 — Tickline News",
  "RobotToday Weekly November 23–27, 2026 - RobotToday",
  "Daily Robotics News Briefing · RoboSignal",
  "Latest briefings — Robrief · Robrief",
  "AI Startups Funding Roundup: Mega-Rounds and Valuations",
  "AI & Compute Infrastructure — November 20, 2026 / ComputeLabs Research",
  "Developer Tools & Platforms Weekly Report · News & Updates · November 23, 2026",
  "The Physical AI Brief No. 06: From the first robot to the ten-thousandth · Embodied Collective",
  "Rockwell Buys AGILOX, and GPT-6.2 Meets Gemini 4 Neon: Robot News, November 20, 2026",
  "X Square Official Site X Square Robot WALL-A Large Operating Model Robot",
  "Robot Technologies: News and Product Announcements",
  "AliceAI-Foundation-80B-A3B-Base",
  "Microsoft AI",
  "AI funding and deals tracker: the last two weeks · Ai Lately",
  "AI funding, valuations and people news: who pays for the race | The Super Intelligence Newsletter",
  // 2026-12-14 readout: roundup and index pages Jev scored near 1.0.
  "AI Infrastructure Judgment, Dec 7, 2026 / Flow",
  "First Close, Dec 15, 2026: CoreWeave Closes $4.3B Loan Rated A-",
  "Autonomous & Robotics Watch: Physical AI Economy Arrives, Robotics Moves from Demo to Commerce",
  "Business & funding / AI Pulse",
  "world-labs-joins-amd · ainews radar",
  "anthropic-akamai-11b-compute-deal · ainews radar",
  // 2026-12-18 first harvest edition
  "Neocloud Funding Squeeze: Nscale Stalls and CoreWeave Raises, week of December 7, 2026 · Slicast",
  "AI workflow and agent automation platforms: Q4 2026 competitive brief | grxwth.io",
  "Skydive, The Transition Period, Claude Widgets",
  "iOS and AI, The App Inversion, AI Abstraction",
  "2026.50: Apple, Apps, and AI",
];
const STORIES = [
  "Salesforce and Microsoft Unveil Copilotforce, Embedding CRM Workflows Inside Copilot",
  "Amazon snaps up Decart's AI optimization tech for $7.5B as it prepares to sell Trainium chips / TechCrunch",
  "Introducing GPT-6 Sol and Luna / OpenAI",
  "Genie 4 is now available",
  "Introducing Gemini 4 Neon",
  "Signet / Laplace Research",
  "Hyperscalers Raise $131B for AI Infrastructure / TechSignal / TechSignal.news",
  "Langchain Raises $300M To Enable Every Company To Own Their Intelligence",
  "Anthropic's IPO puts AI's circular financing boom to the test / TechCrunch",
  "NVIDIA and Microsoft Expand Accelerated Computing From Azure to Windows PCs",
  "Atlas goes to a chip fab: GlobalFoundries to test Boston Dynamics' humanoid in production",
  "Watch: Figure's humanoid sorts packages at a BMW plant",
  "Funding for AI chip startups hits a record in 2026",
  "Azure HorizonDB goes GA with vector search in PostgreSQL",
  "Microsoft and Salesforce Unveil Copilotforce, Embedding CRM Workflows Inside Copilot",
  "Boston Dynamics, GF expand Spot deployment, plan Atlas testing",
  "Weight Space Labs unveils Theta, an AI model trained on 50,000 neural networks",
  "Alibaba's Qwen team unveils Qwen-SVG, an AI model that generates images, animation, text, and sound as code",
  "Nvidia beats Q3 2026 estimates as data center sales climb",
];

describe("harvestNoiseReason", () => {
  for (const t of NOISE) {
    test(`drops: ${t.slice(0, 50)}`, () => assert.notEqual(harvestNoiseReason(t), null));
  }
  for (const t of STORIES) {
    test(`keeps: ${t.slice(0, 50)}`, () => assert.equal(harvestNoiseReason(t), null));
  }
});

describe("buildHarvestJobs TechCrunch depth (2026-12-14 readout)", () => {
  const now = new Date("2026-12-16T07:30:00Z");
  const jobs = buildHarvestJobs(now, 72, false);
  const tc = jobs.filter(j => Array.isArray(j.opts.includeDomains) && (j.opts.includeDomains as string[]).includes("techcrunch.com"));

  test("runs one TechCrunch query per beat, as legacy did", () => {
    assert.equal(tc.length, 4);
    assert.equal(new Set(tc.map(j => j.hint)).size, 4);
    for (const j of tc) assert.equal(j.opts.numResults, HARVEST_TC_RESULTS);
  });

  test("TechCrunch looks back 7 days while the beat queries stay at 72h", () => {
    const hoursBack = (j: (typeof jobs)[number]) => (now.getTime() - Date.parse(j.opts.startPublishedDate as string)) / 3_600_000;
    for (const j of tc) assert.equal(hoursBack(j), HARVEST_TC_WINDOW_HOURS);
    for (const j of jobs.filter(j => !tc.includes(j))) assert.equal(hoursBack(j), 72);
  });

  test("the VC-blog query is added only when asked", () => {
    assert.equal(buildHarvestJobs(now, 72, true).length, jobs.length + 1);
  });
});

function verdict(over: Partial<HarvestVerdict> & { meaningful?: number; structural?: number } = {}): HarvestVerdict {
  const structural = over.structural ?? 0;
  const meaningful = over.meaningful ?? 0;
  return {
    shiftProbs: [1 - meaningful, 0, meaningful - structural, structural],
    leverage: over.leverage ?? 0,
    valueTo: over.valueTo ?? "none",
    beat: over.beat === undefined ? "AI Labs" : over.beat,
    beatProbs: {},
  };
}

describe("harvestWouldKeep (Mark's 2026-12-07 thresholds)", () => {
  test("keeps P(meaningful+) >= 0.7, the GPT-6 Sol case at 0.75", () => {
    assert.equal(harvestWouldKeep(verdict({ meaningful: 0.75 })), true);
  });
  test("drops P(meaningful+) just under 0.7 without leverage", () => {
    assert.equal(harvestWouldKeep(verdict({ meaningful: 0.69 })), false);
  });
  test("keeps on the leverage path", () => {
    assert.equal(harvestWouldKeep(verdict({ meaningful: 0.55, leverage: 0.6 })), true);
  });
  test("keeps on P(structural) alone", () => {
    assert.equal(harvestWouldKeep(verdict({ meaningful: 0.5, structural: 0.5 })), true);
  });
  test("drops anything routed as unrelated", () => {
    assert.equal(harvestWouldKeep(verdict({ meaningful: 0.99, beat: null })), false);
  });
});

function jevBody(beatChoice: string, meaningful = 0.8) {
  return {
    answers: {
      shift: { score: 2, probabilities: { "0": 0.1, "1": 1 - meaningful - 0.1, "2": meaningful, "3": 0 } },
      leverage: { noul: 0.4 },
      valueTo: { choice: "compute", probabilities: { compute: 0.9 } },
      beat: { choice: beatChoice, probabilities: { [beatChoice]: 0.9 } },
    },
    usage: { cost: 0.00005 },
  };
}

describe("parseClassifyResponse", () => {
  test("routes the beat key to the beat name", () => {
    const v = parseClassifyResponse(jevBody("ai_infrastructure"));
    assert.equal(v.beat, "AI Infrastructure");
    assert.equal(v.valueTo, "compute");
    assert.ok(Math.abs(v.shiftProbs[2] - 0.8) < 1e-9);
  });
  test("unrelated becomes null", () => {
    assert.equal(parseClassifyResponse(jevBody("unrelated")).beat, null);
  });
  test("a missing answer throws", () => {
    const body = jevBody("ai_labs") as { answers: Record<string, unknown> };
    delete body.answers.leverage;
    assert.throws(() => parseClassifyResponse(body));
  });
  test("criteria cover every beat plus unrelated", () => {
    assert.deepEqual(Object.keys(HARVEST_BEAT_CRITERIA), ["physical_ai", "ai_infrastructure", "ai_labs", "vertical_ai", "unrelated"]);
  });
});

describe("classifyWithJev", () => {
  test("returns verdicts and errors per article without throwing", async () => {
    const fetchImpl = async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      if (body.state.title === "bad") return new Response("nope", { status: 502 });
      return new Response(JSON.stringify(jevBody("ai_labs")), { status: 200 });
    };
    const base = { source: "x.com", publishedAt: "2026-12-06T00:00:00Z", excerpt: "e" };
    const out = await classifyWithJev(
      [{ url: "a", title: "good", ...base }, { url: "b", title: "bad", ...base }],
      { fetchImpl, budgetMs: 5_000, apiKey: "test" },
    );
    const a = out.get("a") as ClassifyResult;
    assert.ok("verdict" in a && a.verdict.beat === "AI Labs");
    assert.deepEqual(out.get("b"), { error: "HTTP 502" });
  });
});

const NOW = new Date("2026-12-08T07:30:00Z");
function article(url: string, title: string, publishedAt = "2026-12-07T12:00:00Z"): ExaArticle {
  return { url, title, publishedAt, text: "x".repeat(2000), source: new URL(url).hostname, ogImage: null, beatHint: "AI Labs" };
}

describe("admitNewItems", () => {
  test("skips pool URLs and >7-day-old items, filters noise without classifying it", () => {
    const { entries, alreadyInPool, tooOld } = admitNewItems(
      [
        { article: article("https://a.com/x?utm_source=feed", "Introducing GPT-6 Sol and Luna"), origin: "rss" },
        { article: article("https://a.com/x", "Introducing GPT-6 Sol and Luna"), origin: "exa" },
        { article: article("https://b.com/old", "Old news story here", "2026-11-20T00:00:00Z"), origin: "exa" },
        { article: article("https://c.com/seen", "Something already pooled"), origin: "exa" },
        { article: article("https://d.com/r", "Robots digest — Nov 24, 2026 — Tickline News"), origin: "exa" },
      ],
      new Set(["https://c.com/seen"]),
      NOW,
    );
    assert.equal(alreadyInPool, 2); // the utm duplicate and the pooled URL
    assert.equal(tooOld, 1);
    assert.equal(entries.length, 2);
    assert.equal(entries[0].origin, "rss");
    assert.equal(entries[0].text?.length, 800);
    assert.equal(entries[1].filtered, "roundup");
    assert.equal(entries[1].text, undefined);
  });
});

function memoryStore(seed: Record<string, unknown> = {}): PoolStore & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>(Object.entries(seed));
  return {
    data,
    get: async <T,>(k: string) => (data.has(k) ? (structuredClone(data.get(k)) as T) : null),
    setex: async (k: string, _ttl: number, v: unknown) => {
      data.set(k, structuredClone(v));
      return "OK";
    },
  };
}

describe("runHarvest", () => {
  const okClassify: typeof classifyWithJev = async (items) =>
    new Map(items.map(i => [i.url, { verdict: verdict({ meaningful: i.title.includes("GPT") ? 0.9 : 0.2 }), cost: 0.0001 }]));

  test("cold start uses a 7-day window, pools new items, and classifies only non-noise", async () => {
    const store = memoryStore();
    let window = 0;
    const summary = await runHarvest({
      now: NOW,
      deps: {
        store,
        alert: async () => {},
        fetchRss: async () => [article("https://openai.com/gpt6", "Introducing GPT-6 Sol and Luna")],
        fetchExa: async (w) => {
          window = w;
          return { articles: [article("https://x.com/r", "Daily Robotics News Briefing · RoboSignal"), article("https://y.com/s", "A small customer story about agents")], searches: 13, failures: 0 };
        },
        classify: okClassify,
      },
    });
    assert.equal(window, 168);
    assert.equal(summary.coldStart, true);
    assert.equal(summary.newEntries, 3);
    assert.equal(summary.filtered, 1);
    assert.equal(summary.classified, 2);
    assert.equal(summary.kept, 1);
    const pool = store.data.get(poolKey("2026-12-08")) as PoolEntry[];
    assert.equal(pool.length, 3);
    assert.equal(pool.find(e => e.title.startsWith("Introducing"))?.keep, true);
    assert.ok(store.data.get(runKey("2026-12-08")));
  });

  test("a warm run uses 72h, skips pooled URLs, and retries earlier Jev failures in place", async () => {
    const failed: PoolEntry = {
      key: "https://openai.com/gpt7", url: "https://openai.com/gpt7", title: "Introducing GPT-7 preview", source: "openai.com",
      publishedAt: "2026-12-06T10:00:00Z", text: "t", ogImage: null, origin: "rss", hint: "AI Labs",
      firstSeen: "2026-12-07T07:30:00Z", jevError: "HTTP 502", keep: false, beat: null,
    };
    const store = memoryStore({ [poolKey("2026-12-07")]: [failed] });
    let window = 0;
    const summary = await runHarvest({
      now: NOW,
      deps: {
        store,
        alert: async () => {},
        fetchRss: async () => [article("https://openai.com/gpt7", "Introducing GPT-7 preview")],
        fetchExa: async (w) => { window = w; return { articles: [], searches: 13, failures: 0 }; },
        classify: okClassify,
      },
    });
    assert.equal(window, 72);
    assert.equal(summary.coldStart, false);
    assert.equal(summary.alreadyInPool, 1);
    assert.equal(summary.newEntries, 0);
    assert.equal(summary.retried, 1);
    const yesterday = store.data.get(poolKey("2026-12-07")) as PoolEntry[];
    assert.equal(yesterday[0].keep, true);
    assert.equal(yesterday[0].jevError, undefined);
  });

  test("alerts when every classification fails, and keeps the entries for retry", async () => {
    const alerts: string[] = [];
    const store = memoryStore();
    const summary = await runHarvest({
      now: NOW,
      deps: {
        store,
        alert: async (slug) => { alerts.push(slug); },
        fetchRss: async () => [article("https://openai.com/a", "Introducing GPT-6 Sol and Luna")],
        fetchExa: async () => ({ articles: [], searches: 13, failures: 0 }),
        classify: async (items) => new Map(items.map(i => [i.url, { error: "HTTP 503" }])),
      },
    });
    assert.equal(summary.jevFailures, 1);
    assert.deepEqual(alerts, ["harvest-jev-down"]);
    assert.equal((store.data.get(poolKey("2026-12-08")) as PoolEntry[])[0].jevError, "HTTP 503");
  });
});

describe("runHarvest Exa outage", () => {
  test("alerts when every Exa search fails even though RSS filled the pool", async () => {
    const alerts: string[] = [];
    await runHarvest({
      now: NOW,
      deps: {
        store: memoryStore(),
        alert: async (slug) => { alerts.push(slug); },
        fetchRss: async () => [article("https://openai.com/a", "Introducing GPT-6 Sol and Luna")],
        fetchExa: async () => ({ articles: [], searches: 13, failures: 13 }),
        classify: async (items) => new Map(items.map(i => [i.url, { verdict: verdict({ meaningful: 0.9 }), cost: 0 }])),
      },
    });
    assert.deepEqual(alerts, ["harvest-exa-down"]);
  });
});

describe("shadow comparison", () => {
  const entry = (key: string, keep: boolean, beat: PoolEntry["beat"], extra: Partial<PoolEntry> = {}): PoolEntry => ({
    key, url: key, title: key, source: "s", publishedAt: "2026-12-07T00:00:00Z", ogImage: null, origin: "exa",
    hint: "AI Labs", firstSeen: "2026-12-07T07:30:00Z", keep, beat,
    jev: verdict({ meaningful: keep ? 0.9 : 0.3, beat }), ...extra,
  });

  test("splits published stories into found, kept, dropped and missed", () => {
    const pool = [
      entry("https://a.com/1", true, "AI Labs"),
      entry("https://a.com/2", false, "AI Labs"),
      entry("https://a.com/3", true, "Physical AI"),
      entry("https://a.com/4", false, null, { filtered: "roundup", jev: undefined }),
    ];
    const published = collectPublished(
      [
        { date: "2026-12-06", articles: [{ url: "https://a.com/9", title: "before shadow", beat: "AI Labs" }] },
        { date: "2026-12-07", articles: [
          { url: "https://a.com/1?utm_source=x", title: "one", beat: "AI Labs" },
          { url: "https://a.com/2", title: "two", beat: "AI Labs" },
          { url: "https://a.com/5", title: "five", beat: "Vertical AI" },
        ] },
        { date: "2026-12-08", articles: [{ url: "https://a.com/1", title: "one again", beat: "AI Labs" }] },
      ],
      "2026-12-07",
    );
    assert.equal(published.length, 3);
    const cmp = compareShadow(pool, published);
    assert.equal(cmp.found, 2);
    assert.equal(cmp.kept, 1);
    assert.equal(cmp.beatAgree, 1);
    assert.deepEqual(cmp.missedByRetrieval.map(p => p.key), ["https://a.com/5"]);
    assert.match(cmp.droppedByHarvest[0].why, /P\(meaningful\+\) 0\.30/);
    assert.deepEqual(cmp.harvestOnly.map(e => e.key), ["https://a.com/3"]);
    const md = renderShadowReport(cmp, [], pool, "2026-12-07");
    assert.match(md, /Harvest finds published stories \(>= 90%\) \| 2\/3 \(67%\) \| no/);
    assert.match(md, /\| roundup \| 1 \|/);
  });
});

describe("harvestNoiseReason: profile pages and broken titles (2026-12-24 readout)", () => {
  const drop = [
    "Figure AI · RoboWeekly",
    "1X Technologies · Companies · Physical AI Atlas",
    "Agility Robotics humanoid robots: models, customers, funding",
    "The AI Insider Funding Pulse",
    "AI neocloud Lambda raising up to at .5B… · AGI Hunt",
  ];
  const keep = [
    "Anthropic | Claude Opus 5.6",
    "Figure AI raises $1B to scale humanoid production · RoboWeekly",
    "Figure signs three deals: customers, funding and a new factory in Texas",
    "Lambda raising up to $4B at $14.5B valuation",
    "Nvidia grows data center revenue by 0.5B in a quarter",
    "Companies race to secure GPU supply as prices climb",
  ];
  for (const t of drop) test(`drops: ${t.slice(0, 50)}`, () => assert.notEqual(harvestNoiseReason(t), null));
  for (const t of keep) test(`keeps: ${t.slice(0, 50)}`, () => assert.equal(harvestNoiseReason(t), null));
});

describe("trusted sources in the harvest", () => {
  const judge = (a: { url: string }) =>
    a.url.includes("khumly") ? { role: "blocked" as const, host: "khumly.com", reason: "unlisted" as const } : { role: "full" as const, host: "ft.com" };

  test("a blocked story is counted and never pooled", () => {
    const items = [
      { article: article("https://khumly.com/news/sierra", "Sierra raises $1.75 billion for customer service AI agents"), origin: "exa" as const },
      { article: article("https://ft.com/a", "SAP to buy Pigment in a planning software deal"), origin: "rss" as const },
    ];
    const withJudge = admitNewItems(items, new Set(), NOW, judge);
    assert.deepEqual(withJudge.entries.map(e => e.url), ["https://ft.com/a"]);
    assert.deepEqual(withJudge.blocked, [{ host: "khumly.com", reason: "unlisted" }]);
    assert.equal(admitNewItems(items, new Set(), NOW).entries.length, 2);
  });

  test("switching on mid-day clears blocked sites out of today's stories", async () => {
    const old = (url: string) => ({ key: url, url, title: "Sierra raises $1.75 billion", source: "x", publishedAt: "2026-12-07T00:00:00Z", ogImage: null, origin: "exa", hint: "AI Labs", firstSeen: "2026-12-08T07:00:00Z", keep: true, beat: "AI Labs", jev: verdict({ meaningful: 0.9 }) });
    const store = memoryStore({ [poolKey("2026-12-08")]: [old("https://khumly.com/a"), old("https://ft.com/b")] });
    const deps = { store, alert: async () => {}, fetchRss: async () => [], fetchExa: async () => ({ articles: [article("https://cnbc.com/c", "OpenAI ships a model")], searches: 25, failures: 0 }), classify: async (items: Array<{ url: string }>) => new Map(items.map(i => [i.url, { verdict: verdict({ meaningful: 0.9 }), cost: 0 }])) };
    await runHarvest({ now: NOW, trusted: true, deps });
    assert.deepEqual((store.data.get(poolKey("2026-12-08")) as PoolEntry[]).map(e => e.url), ["https://ft.com/b", "https://cnbc.com/c"]);
  });

  test("an alert goes out when many feeds fail, and the run record lists them", async () => {
    const alerts: string[] = [];
    const go = (failed: string[]) => runHarvest({
      now: NOW,
      trusted: true,
      deps: {
        store: memoryStore(),
        alert: async slug => { alerts.push(slug); },
        fetchRss: async report => { report?.(failed); return [article("https://techcrunch.com/a", "OpenAI ships a model")]; },
        fetchExa: async () => ({ articles: [], searches: 25, failures: 0 }),
        classify: async items => new Map(items.map(i => [i.url, { verdict: verdict({ meaningful: 0.9 }), cost: 0 }])),
      },
    });
    assert.deepEqual((await go(["ft.com"])).failedFeeds, ["ft.com"]);
    assert.deepEqual(alerts, []);
    await go(Array.from({ length: 40 }, (_, i) => `site${i}.com`));
    assert.deepEqual(alerts, ["harvest-feeds-down"]);
  });

  test("a small company's deal release is kept only as evidence for other outlets", () => {
    const wire = (title: string) => admitNewItems([{ article: article("https://www.businesswire.com/x", title), origin: "exa" }], new Set(), NOW,
      () => ({ role: "blocked", host: "businesswire.com", reason: "wire-untracked" }));
    const deal = wire("Mujin Secures $168 Million in Series D Extension");
    assert.equal(deal.entries[0].filtered, "wire-untracked");
    assert.equal(deal.entries[0].text, undefined);
    assert.equal(wire("Mujin Names New Marketing Chief").entries.length, 0);
  });

  test("the run record names blocked sites, and a 7-day backfill fits in one 1 MB request", async () => {
    const store = memoryStore();
    const many = Array.from({ length: 1000 }, (_, i) => article(`https://techcrunch.com/2026/12/07/story-${i}`, `OpenAI ships model number ${i} with a fairly long headline for size`));
    const summary = await runHarvest({
      now: NOW,
      trusted: true,
      deps: {
        store,
        alert: async () => {},
        fetchRss: async () => many,
        fetchExa: async () => ({ articles: [article("https://khumly.com/a", "Sierra raises $1.75 billion"), article("https://khumly.com/b", "CoreWeave lines up $9.5 billion")], searches: 21, failures: 0 }),
        classify: async (items) => new Map(items.map((it, i) => [it.url, { verdict: verdict({ meaningful: i % 4 === 0 ? 0.9 : 0.1 }), cost: 0 }])),
      },
    });
    assert.equal(summary.blocked, 2);
    assert.deepEqual(summary.blockedSites, { "khumly.com": 2 });
    const stored = store.data.get(poolKey("2026-12-08")) as PoolEntry[];
    assert.equal(stored.length, 1000);
    assert.equal(stored.filter(e => e.text).length, 250);
    // Measured the way the KV client sends it: JSON inside a JSON command.
    const request = JSON.stringify(["setex", poolKey("2026-12-08"), 777600, JSON.stringify(stored)]);
    assert.ok(Buffer.byteLength(request) < 900_000, String(Buffer.byteLength(request)));
    assert.deepEqual(stored.find(e => !e.text)!.jev!.beatProbs, {});
  });
});
