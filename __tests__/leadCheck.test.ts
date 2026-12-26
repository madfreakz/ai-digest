import { test, describe } from "node:test";
import assert from "node:assert";
import { carryStaleMarks, chooseVerifiedLead, isTrustedLeadSource, judgeCoverage, MAX_LEAD_SEARCHES, type CoverageItem } from "../lib/lead-check";
import { fallbackLead, getSynthesisHero, pickFeaturedArticle, type DigestArticle } from "../lib/summarize";
import { undatedAs } from "../lib/exa";

const NOW = Date.parse("2026-12-24T14:30:00Z");
const hoursAgo = (h: number, from = NOW) => new Date(from - h * 3_600_000).toISOString();

function mk(p: Partial<DigestArticle>): DigestArticle {
  return {
    title: "stub", url: `https://example.com/${p.storyId ?? "stub"}`, source: "example.com", publishedAt: hoursAgo(5),
    ogImage: null, beat: "AI Infrastructure", category: "Funding", companyTags: [], summary: "", bdRelevance: "",
    relevanceScore: 8, impactScore: 8, impactReason: "", dealSignal: true, storyId: "stub", ...p,
  };
}
const item = (publishedAt: string, url: string, title: string, text = ""): CoverageItem => ({ publishedAt, url, title, text });

// Real leads and trimmed real Exa results (2026-12-24 readout).
const NSCALE = mk({
  storyId: "nscale-raise", source: "newmarketperspective.com", companyTags: ["Nscale", "NVIDIA"],
  title: "Nvidia’s cash could reshape an AI cloud contender",
  summary: "The article says Nscale is negotiating to raise up to $3.5 billion ahead of a planned U.S. stock listing, citing Bloomberg. It also states Nvidia is expected to supply about $2 billion of that financing.",
});
const NSCALE_COVERAGE = [
  item("2026-09-04T17:41:48Z", "https://www.bloomberg.com/news/articles/2026-09-04/ai-cloud-firm-nscale-seeking-3-5-billion", "AI Cloud Firm Nscale in Talks to Raise $3.5 Billion Ahead of IPO - Bloomberg"),
  item("2026-09-04T21:12:11Z", "https://techcrunch.com/2026/09/04/ai-compute-provider-nscale-is-looking-for-3-5b-in-pre-ipo-financing/", "AI compute provider Nscale is looking for $3.5B in pre-IPO financing | TechCrunch"),
  item("2026-09-07T00:00:00Z", "https://www.datacenterdynamics.com/en/news/nscale-seeks-35bn/", "Nscale seeks $3.5bn in pre-IPO funding - report - DCD", "selling up to $1.5bn in convertible notes and aiming to secure the other $2bn from Nvidia."),
  item("2026-09-06T16:31:26Z", "https://informedamericantoday.com/nvidias-cash/", "Nvidia’s cash could reshape an AI cloud contender – Informed American Today"),
];
const COREWEAVE = mk({
  storyId: "coreweave-nvidia", source: "infomarine.net", companyTags: ["CoreWeave"],
  title: "Infomarine On-Line Maritime News - CoreWeave stock surges amid fresh $2 billion investment from Nvidia",
  summary: "Nvidia will invest an additional $2B in CoreWeave, with the deal aimed at building over five gigawatts of AI factory capacity by 2030.",
});
const COREWEAVE_COVERAGE = [
  item("2026-01-26T21:01:55Z", "https://finance.yahoo.com/news/coreweave-stock-surges", "CoreWeave stock surges amid fresh $2 billion investment from Nvidia"),
  item("2026-01-26T13:09:00Z", "https://www.reuters.com/technology/nvidia-invests-2-billion-coreweave", "Nvidia invests $2 billion in CoreWeave to boost data center build-out | Reuters"),
  item("2026-01-26T15:52:55Z", "https://techcrunch.com/2026/01/26/nvidia-invests-2b", "Nvidia invests $2B to help debt-ridden CoreWeave add 5GW of AI compute | TechCrunch"),
];
const GXO = mk({
  storyId: "gxo-apollo", source: "physicalainews.jp", companyTags: ["Apptronik"], category: "Partnerships",
  title: "GXO plans to deploy up to 1000 Apptronik Apollo robots, contingent on meeting KPIs",
  summary: "GXO and Apptronik will expand warehouse trials of Apollo.",
});
const GXO_COVERAGE = [
  item("2026-11-12T12:40:17Z", "https://www.humanoidsdaily.com/news/gxo", "GXO Signs Letter of Intent for Up to 1,000 Apptronik Apollo Humanoids | Humanoids Daily"),
  item("2026-12-15T00:17:54Z", "https://physicalainews.jp/en/news/gxo", "GXO plans to deploy up to 1,000 Apptronik Apollo robots, contingent on meeting KPIs | Physical AI News (Japan)"),
  item("2026-11-17T16:59:47Z", "https://roboticsweekly.com/articles/gxo", "GXO Signs Letter for Up to 1,000 Apptronik Apollo Humanoids", "expand trials of the Apollo humanoid robot, aiming for a potential commercial rollout of up to 1,000 units if operational and safety KPIs are met"),
  item("2026-11-12T23:33:31Z", "https://humanoidrobots.com/blog/gxo", "GXO plans up to 1,000 Apollo robots if warehouse trials succeed", "A larger rollout depends on Apollo meeting agreed performance and safety measures. GXO and Apptronik"),
];
const WONDERFUL = mk({
  storyId: "wonderful-arr", source: "calcalistech.com", companyTags: ["Wonderful"], category: "General",
  title: "Israeli AI startup Wonderful grows ARR from $1 million to $125 million in just 15 mon",
  summary: "Wonderful grew ARR from $1 million to $125 million in 15 months and reached a $5 billion valuation in its latest round.",
});
const WONDERFUL_COVERAGE = [
  item("2026-12-13T21:18:39Z", "https://dealroom.co/news/181420-wonderful", "Wonderful hits $125M ARR in 15 months, up from $70M in September | Dealroom News", "from $1 million to $125 million in 15 months"),
  item("2026-12-14T16:55:00Z", "https://en.globes.co.il/en/article-wonderful-arr", "Wonderful's ARR jumps to $125m in just 15 months - Globes"),
  // The September round shares only the $5B valuation: background, not the same news.
  item("2026-09-02T12:00:00Z", "https://techcrunch.com/2026/09/02/wonderful", "Wonderful more than doubles its valuation to $5B in under 6 months | TechCrunch", "raised $550 million"),
  item("2026-09-02T12:00:00Z", "https://siliconangle.com/2026/09/02/wonderful", "Wonderful raises $550M at $5B valuation for its AI automation platform"),
  item("2026-09-02T12:00:00Z", "https://aibusiness.com/wonderful", "Enterprise AI Startup Wonderful Now Valued at $5B"),
];

describe("judgeCoverage", () => {
  test("Nscale's $3.5B raise (led 12-24) was first reported in September", () => {
    const v = judgeCoverage(NSCALE, NSCALE_COVERAGE, NOW);
    assert.equal(v.stale, true);
    assert.equal(v.firstReportedAt, "2026-09-04T17:41:48Z");
  });
  test("CoreWeave's $2B (led 12-21) was January news", () => {
    assert.equal(judgeCoverage(COREWEAVE, COREWEAVE_COVERAGE, Date.parse("2026-12-21T14:30:00Z")).stale, true);
  });
  test("a story with no dollar figure is matched on its headline words", () => {
    assert.equal(judgeCoverage(GXO, GXO_COVERAGE, Date.parse("2026-12-16T14:30:00Z")).stale, true);
  });
  test("an older round that shares only a background figure does not make fresh news stale", () => {
    assert.equal(judgeCoverage(WONDERFUL, WONDERFUL_COVERAGE, Date.parse("2026-12-14T14:30:00Z")).stale, false);
  });
  test("early rumours do not outvote fresh coverage of the confirmed event", () => {
    const fresh = [1, 2, 3].map(i => item(hoursAgo(i), `https://f${i}.com/a`, "Nscale raises $3.5 billion with $2 billion from Nvidia"));
    assert.equal(judgeCoverage(NSCALE, [...NSCALE_COVERAGE.slice(0, 2), ...fresh], NOW).stale, false);
  });
  test("one old match alone is not enough", () => {
    assert.equal(judgeCoverage(NSCALE, NSCALE_COVERAGE.slice(0, 1), NOW).stale, false);
  });
  test("a fresh trusted outlet corroborates; the article's own page does not", () => {
    const own = { ...NSCALE, source: "techcrunch.com", url: "https://techcrunch.com/x" };
    const hit = item(hoursAgo(4), "https://techcrunch.com/x", "Nscale raises $3.5 billion, $2 billion from Nvidia");
    assert.equal(judgeCoverage(NSCALE, [hit], NOW).corroborated, true);
    assert.equal(judgeCoverage(own, [hit], NOW).corroborated, false);
  });
});

describe("isTrustedLeadSource", () => {
  test("known media and the company's own site are trusted; unknown reposters are not", () => {
    assert.equal(isTrustedLeadSource(mk({ source: "techcrunch.com" })), true);
    assert.equal(isTrustedLeadSource(mk({ source: "www.bloomberg.com" })), true);
    assert.equal(isTrustedLeadSource(mk({ source: "research.nvidia.com", companyTags: ["NVIDIA"] })), true);
    assert.equal(isTrustedLeadSource(mk({ source: "notnvidia.com", companyTags: ["NVIDIA"] })), false);
    assert.equal(isTrustedLeadSource(NSCALE), false);
    assert.equal(isTrustedLeadSource(mk({ source: "finance.yahoo.com" })), false);
  });
});

describe("chooseVerifiedLead", () => {
  const trusted = mk({ storyId: "tc", source: "techcrunch.com", title: "Acme raises $90M", companyTags: ["Acme"], impactScore: 7 });
  const noCoverage = async () => [];

  test("skips a stale lead, marks it, and takes the next story", async () => {
    const articles = [{ ...NSCALE, impactScore: 10 }, trusted];
    const r = await chooseVerifiedLead(articles, undefined, async a => (a.storyId === "nscale-raise" ? NSCALE_COVERAGE : []), NOW);
    assert.equal(r.lead.storyId, "tc");
    assert.equal(r.articles.find(a => a.storyId === "nscale-raise")?.firstReportedAt, "2026-09-04T17:41:48Z");
    assert.ok(r.articles.includes(r.lead), "lead must be one of the returned articles");
  });
  test("an unknown source needs a trusted outlet: a trusted story wins over a higher-impact uncorroborated one", async () => {
    const r = await chooseVerifiedLead([mk({ storyId: "agg", impactScore: 10 }), trusted], undefined, noCoverage, NOW);
    assert.equal(r.lead.storyId, "tc");
  });
  test("an unknown source with fresh trusted coverage can lead", async () => {
    const hit = item(hoursAgo(4), "https://www.reuters.com/x", "Nscale raises $3.5 billion, $2 billion from Nvidia");
    const r = await chooseVerifiedLead([{ ...NSCALE, impactScore: 10 }, trusted], undefined, async () => [hit], NOW);
    assert.equal(r.lead.storyId, "nscale-raise");
  });
  test("still picks a lead when nothing can be verified", async () => {
    const r = await chooseVerifiedLead([mk({ storyId: "agg" })], undefined, noCoverage, NOW);
    assert.equal(r.lead.storyId, "agg");
  });
  test("a failed search never blocks the edition; a trusted source is preferred", async () => {
    const r = await chooseVerifiedLead([mk({ storyId: "agg", impactScore: 10 }), trusted], undefined, async () => { throw new Error("exa down"); }, NOW);
    assert.equal(r.lead.storyId, "tc");
  });
  test("caps paid searches", async () => {
    let calls = 0;
    const many = Array.from({ length: 12 }, (_, i) => mk({ storyId: `agg${i}` }));
    await chooseVerifiedLead(many, undefined, async () => { calls++; return []; }, NOW);
    assert.equal(calls, MAX_LEAD_SEARCHES);
  });
  test("the usual one-search case: a trusted top story with no old coverage", async () => {
    let calls = 0;
    await chooseVerifiedLead([{ ...trusted, impactScore: 9 }, mk({ storyId: "b" })], undefined, async () => { calls++; return []; }, NOW);
    assert.equal(calls, 1);
  });
  test("respects lead memory", async () => {
    const r = await chooseVerifiedLead([trusted, mk({ storyId: "agg" })], { storyIds: new Set(["tc"]) }, noCoverage, NOW);
    assert.equal(r.lead.storyId, "agg");
  });
});

describe("stale stories never lead through the fallbacks", () => {
  const stale = mk({ storyId: "old", title: "old", impactScore: 10, publishedAt: new Date().toISOString(), firstReportedAt: "2026-09-04T00:00:00Z" });
  const ok = mk({ storyId: "ok", title: "ok", impactScore: 3, publishedAt: new Date(Date.now() - 3_600_000).toISOString() });
  test("pickFeaturedArticle", () => assert.equal(pickFeaturedArticle([stale, ok])?.title, "ok"));
  test("fallbackLead", () => assert.equal(fallbackLead([stale, ok]).title, "ok"));
});

describe("undatedAs", () => {
  test("an Exa result with no date gets the start of the search window, not today", () => {
    assert.equal(undatedAs(undefined, "2026-12-21T07:30:00.000Z"), "2026-12-21T07:30:00.000Z");
    assert.equal(undatedAs(undefined, "2026-12-17"), "2026-12-17T00:00:00.000Z");
    assert.equal(undatedAs("2026-12-23T01:00:00.000Z", "2026-12-21T07:30:00.000Z"), "2026-12-23T01:00:00.000Z");
  });
});

test("carryStaleMarks keeps yesterday's finding for the same URL only", () => {
  const prior = [{ ...NSCALE, firstReportedAt: "2026-09-04T17:41:48Z" }];
  const [same, other] = carryStaleMarks([{ ...NSCALE, url: `${NSCALE.url}?utm_source=x` }, GXO], prior);
  assert.equal(same.firstReportedAt, "2026-09-04T17:41:48Z");
  assert.equal(other.firstReportedAt, undefined);
});

test("the verified lead is the hero even when the synthesis call failed", () => {
  const now = Date.now();
  const repost = mk({ storyId: "agg", title: "agg", impactScore: 10, publishedAt: new Date(now - 1000).toISOString() });
  const verified = mk({ storyId: "tc", title: "tc", impactScore: 6, publishedAt: new Date(now - 9000).toISOString() });
  assert.equal(getSynthesisHero({ articles: [repost, verified], generatedAt: "", leadUrl: verified.url })?.title, "tc");
});

describe("the lead with trusted sources on", () => {
  const withPolicy = async <T,>(fn: () => Promise<T>): Promise<T> => {
    const before = process.env.SOURCE_POLICY;
    process.env.SOURCE_POLICY = "trusted";
    try {
      return await fn();
    } finally {
      if (before === undefined) delete process.env.SOURCE_POLICY;
      else process.env.SOURCE_POLICY = before;
    }
  };
  const supporting = mk({ storyId: "sup", source: "the-decoder.com", url: "https://the-decoder.com/a", impactScore: 10, title: "OpenAI ships a thing" });
  const wire = mk({ storyId: "wire", source: "businesswire.com", url: "https://www.businesswire.com/a", impactScore: 10, title: "CodeRabbit Acquires Cardinal" });
  const full = mk({ storyId: "full", source: "ft.com", url: "https://www.ft.com/a", impactScore: 6, title: "SAP to buy Pigment" });

  test("supporting sources and press releases never lead, even when corroborated", async () => {
    const corroborating = async () => [item(hoursAgo(3), "https://www.reuters.com/x", "OpenAI ships a thing")];
    const r = await withPolicy(() => chooseVerifiedLead([supporting, wire, full], undefined, corroborating, NOW));
    assert.equal(r.lead.storyId, "full");
    assert.equal(r.articles.length, 3);
  });

  test("a full source outside the 48-hour window still beats a supporting one", async () => {
    const older = { ...full, publishedAt: hoursAgo(72) };
    const r = await withPolicy(() => chooseVerifiedLead([supporting, older], undefined, async () => [], NOW));
    assert.equal(r.lead.storyId, "full");
  });

  test("with nothing better, the edition still has a lead", async () => {
    const r = await withPolicy(() => chooseVerifiedLead([supporting], undefined, async () => [], NOW));
    assert.equal(r.lead.storyId, "sup");
  });
});
