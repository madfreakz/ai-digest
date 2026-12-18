import { test, describe } from "node:test";
import assert from "node:assert";
import { pickFeaturedArticle, getSynthesisHero, fallbackLead, isSameStoryAsLead, dollarAmounts } from "../lib/summarize";
import type { Digest, DigestArticle } from "../lib/summarize";

function mkArticle(partial: Partial<DigestArticle>): DigestArticle {
  return {
    title: "stub",
    url: "https://example.com/",
    source: "stub",
    publishedAt: new Date().toISOString(),
    ogImage: null,
    beat: "AI Labs",
    category: "General",
    companyTags: [],
    summary: "",
    bdRelevance: "",
    relevanceScore: 5,
    impactScore: 5,
    impactReason: "",
    dealSignal: false,
    storyId: "test-stub",
    ...partial,
  };
}

describe("pickFeaturedArticle", () => {
  test("returns undefined for empty input", () => {
    assert.equal(pickFeaturedArticle([]), undefined);
  });

  test("picks the highest impactScore inside the 48h window", () => {
    const now = Date.now();
    const articles = [
      mkArticle({ title: "low",  impactScore: 5, publishedAt: new Date(now - 1_000).toISOString() }),
      mkArticle({ title: "high", impactScore: 9, publishedAt: new Date(now - 2_000).toISOString() }),
      mkArticle({ title: "mid",  impactScore: 7, publishedAt: new Date(now - 3_000).toISOString() }),
    ];
    assert.equal(pickFeaturedArticle(articles)?.title, "high");
  });

  test("returns undefined when nothing is within 48h (callers fall back)", () => {
    const fiveDays = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString();
    const tenDays  = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString();
    const articles = [
      mkArticle({ title: "5d/impact6",  impactScore: 6, publishedAt: fiveDays }),
      mkArticle({ title: "10d/impact9", impactScore: 9, publishedAt: tenDays }),
    ];
    assert.equal(pickFeaturedArticle(articles), undefined);
  });

  test("breaks impactScore ties by recency (newer wins)", () => {
    const now = Date.now();
    const articles = [
      mkArticle({ title: "older", impactScore: 8, publishedAt: new Date(now - 60_000).toISOString() }),
      mkArticle({ title: "newer", impactScore: 8, publishedAt: new Date(now - 1_000).toISOString() }),
    ];
    assert.equal(pickFeaturedArticle(articles)?.title, "newer");
  });

  test("ignores >48h articles when there is at least one recent one", () => {
    const now = Date.now();
    const articles = [
      mkArticle({ title: "old high impact", impactScore: 10, publishedAt: new Date(now - 5 * 24 * 60 * 60 * 1000).toISOString() }),
      mkArticle({ title: "recent low",      impactScore: 4,  publishedAt: new Date(now - 1_000).toISOString() }),
    ];
    assert.equal(pickFeaturedArticle(articles)?.title, "recent low");
  });

  test("never picks a future-dated article, even at higher impact", () => {
    // Exa misdated a preprint 4 days ahead on the 2026-10-18 edition. A
    // negative age used to pass the 48h window and win.
    const now = Date.now();
    const articles = [
      mkArticle({ title: "future high", impactScore: 10, publishedAt: new Date(now + 4 * 24 * 60 * 60 * 1000).toISOString() }),
      mkArticle({ title: "real recent", impactScore: 7,  publishedAt: new Date(now - 6 * 60 * 60 * 1000).toISOString() }),
    ];
    assert.equal(pickFeaturedArticle(articles)?.title, "real recent");
  });

  test("a future-dated article doesn't win an impact tie on recency", () => {
    const now = Date.now();
    const articles = [
      mkArticle({ title: "future", impactScore: 8, publishedAt: new Date(now + 2 * 24 * 60 * 60 * 1000).toISOString() }),
      mkArticle({ title: "today",  impactScore: 8, publishedAt: new Date(now - 1_000).toISOString() }),
    ];
    assert.equal(pickFeaturedArticle(articles)?.title, "today");
  });

  test("allows small clock skew (under an hour ahead)", () => {
    const now = Date.now();
    const articles = [mkArticle({ title: "skewed", publishedAt: new Date(now + 10 * 60 * 1000).toISOString() })];
    assert.equal(pickFeaturedArticle(articles)?.title, "skewed");
  });

  test("skips previously featured leads by URL or storyId", () => {
    const now = Date.now();
    const a1 = mkArticle({
      title: "yesterday-lead",
      url: "https://www.example.com/yesterday?utm_source=x",
      storyId: "yesterday-story",
      impactScore: 10,
      publishedAt: new Date(now - 2 * 60 * 60 * 1000).toISOString(),
    });
    const a2 = mkArticle({
      title: "same-story-id",
      url: "https://other.example.com/reprint",
      storyId: "yesterday-story",
      impactScore: 9,
      publishedAt: new Date(now - 3 * 60 * 60 * 1000).toISOString(),
    });
    const a3 = mkArticle({
      title: "fresh-unseen",
      url: "https://example.com/fresh",
      storyId: "fresh-story",
      impactScore: 8,
      publishedAt: new Date(now - 4 * 60 * 60 * 1000).toISOString(),
    });

    const picked = pickFeaturedArticle([a1, a2, a3], {
      urls: new Set(["https://example.com/yesterday"]),
      storyIds: new Set(["yesterday-story"]),
    });
    assert.equal(picked?.title, "fresh-unseen");
  });
});

describe("fallbackLead", () => {
  test("skips future-dated articles at the head of a newest-first list", () => {
    const now = Date.now();
    const articles = [
      mkArticle({ title: "future", publishedAt: new Date(now + 3 * 24 * 60 * 60 * 1000).toISOString() }),
      mkArticle({ title: "5d",     publishedAt: new Date(now - 5 * 24 * 60 * 60 * 1000).toISOString() }),
    ];
    assert.equal(fallbackLead(articles).title, "5d");
  });

  test("skips previously featured articles when a non-excluded fallback exists", () => {
    const now = Date.now();
    const prev = mkArticle({
      title: "old-lead",
      url: "https://example.com/old-lead",
      storyId: "old-lead",
      publishedAt: new Date(now - 3 * 24 * 60 * 60 * 1000).toISOString(),
    });
    const next = mkArticle({
      title: "fresh-fallback",
      url: "https://example.com/fresh-fallback",
      storyId: "fresh-fallback",
      publishedAt: new Date(now - 4 * 24 * 60 * 60 * 1000).toISOString(),
    });
    assert.equal(
      fallbackLead([prev, next], { urls: new Set(["https://example.com/old-lead"]) }).title,
      "fresh-fallback",
    );
  });

  test("returns the first article when every date is in the future", () => {
    const now = Date.now();
    const articles = [mkArticle({ title: "only", publishedAt: new Date(now + 3 * 24 * 60 * 60 * 1000).toISOString() })];
    assert.equal(fallbackLead(articles).title, "only");
  });
});

describe("getSynthesisHero (hero == editorial lead)", () => {
  function mkDigest(articles: DigestArticle[], featuredUrl?: string): Digest {
    return {
      articles,
      generatedAt: new Date().toISOString(),
      synthesis: featuredUrl
        ? { thesis: "stub", emailSubject: "stub", featuredArticleUrl: featuredUrl }
        : undefined,
    };
  }

  test("returns the article matching featuredArticleUrl", () => {
    const now = Date.now();
    const fresh = mkArticle({
      title: "fresh",
      url: "https://example.com/fresh",
      publishedAt: new Date(now - 6 * 60 * 60 * 1000).toISOString(),
    });
    const digest = mkDigest([fresh], "https://example.com/fresh");
    assert.equal(getSynthesisHero(digest)?.title, "fresh");
  });

  test("trusts featuredArticleUrl without re-applying a freshness gate (hero must match the thesis)", () => {
    // The lead is chosen deterministically upstream, so the hero must resolve
    // the SAME article the thesis describes — never silently swap to a fresher
    // one. A freshness re-gate here is exactly what split hero from top story.
    const now = Date.now();
    const lead = mkArticle({
      title: "lead-from-thesis",
      url: "https://example.com/lead",
      impactScore: 9,
      publishedAt: new Date(now - 40 * 60 * 60 * 1000).toISOString(), // old-ish but it IS the lead
    });
    const fresher = mkArticle({
      title: "fresher-but-not-the-lead",
      url: "https://example.com/fresher",
      impactScore: 6,
      publishedAt: new Date(now - 1 * 60 * 60 * 1000).toISOString(),
    });
    const digest = mkDigest([lead, fresher], "https://example.com/lead");
    assert.equal(getSynthesisHero(digest)?.title, "lead-from-thesis");
  });

  test("falls back to pickFeaturedArticle when featuredArticleUrl is not in the article set", () => {
    // Regression for the 2026-06-01 divergence: a stale-cached synthesis pointed
    // at a winbuzzer URL that had been deduped to a different source, so the hero
    // could never match it. With the deterministic lead this can't happen, but
    // the fallback must still stay consistent (freshest high-impact).
    const now = Date.now();
    const recent = mkArticle({
      title: "recent-fallback",
      url: "https://example.com/recent",
      impactScore: 6,
      publishedAt: new Date(now - 2 * 60 * 60 * 1000).toISOString(),
    });
    const digest = mkDigest([recent], "https://example.com/not-in-set");
    assert.equal(getSynthesisHero(digest)?.title, "recent-fallback");
  });
});

describe("same-story lead memory", () => {
  const piLead = { storyId: "physical-intelligence-15b-round", title: "Physical Intelligence, a startup building AI brains for real-world robots, raises $1.5B - SiliconANGLE" };

  test("dollarAmounts normalizes units to millions", () => {
    assert.deepEqual([...dollarAmounts("raises $1.5B")], [1500]);
    assert.deepEqual([...dollarAmounts("after raising $1.5 billion")], [1500]);
    assert.deepEqual([...dollarAmounts("$500M Series D and $7 billion valuation")], [500, 7000]);
  });

  test("same company and same dollar figure is the same story across outlets", () => {
    const a = mkArticle({
      title: "Physical Intelligence launches new model after raising $1.5 billion in new round - The Economic Times",
      storyId: "physical-intelligence-1-5b-funding-pi1",
      companyTags: ["Physical Intelligence"],
    });
    assert.equal(isSameStoryAsLead(a, piLead), true);
  });

  test("one launch reported with more detail is the same story", () => {
    const a = mkArticle({ title: "Introducing GPT-6.3 Astra", storyId: "openai-gpt-6-3-astra-launch", companyTags: ["OpenAI"] });
    const lead = { storyId: "openai-gpt-6-3-astra-audio-video-persistent-mode", title: "OpenAI launches GPT-6.3 Astra with direct audio-video processing" };
    assert.equal(isSameStoryAsLead(a, lead), true);
  });

  test("a different story about the same company is not blocked", () => {
    const a = mkArticle({ title: "Physical Intelligence unveils π1 robot model", storyId: "physical-intelligence-pi1-release", companyTags: ["Physical Intelligence"] });
    assert.equal(isSameStoryAsLead(a, piLead), false);
    const b = mkArticle({ title: "OpenAI cuts GPT-7 prices", storyId: "openai-gpt-7-pricing", companyTags: ["OpenAI"] });
    assert.equal(isSameStoryAsLead(b, { storyId: "openai-gpt-7-launch", title: "OpenAI launches GPT-7" }), false);
  });

  test("a different company with the same amount is not blocked", () => {
    const a = mkArticle({ title: "Skild AI raises $1.5B", storyId: "skild-ai-15b-round", companyTags: ["Skild AI"] });
    assert.equal(isSameStoryAsLead(a, piLead), false);
  });

  test("pickFeaturedArticle skips a re-led story and takes the next one", () => {
    const repeat = mkArticle({
      title: "Physical Intelligence launches new model after raising $1.5 billion",
      url: "https://example.com/et-pi",
      storyId: "physical-intelligence-1-5b-funding-pi1",
      companyTags: ["Physical Intelligence"],
      impactScore: 9,
    });
    const fresh = mkArticle({ title: "Rogo's AI Analyst inside 7 of 8 biggest banks", url: "https://example.com/rogo", storyId: "rogo-banks", companyTags: ["Rogo"], impactScore: 8 });
    const excluded = { urls: new Set<string>(), storyIds: new Set<string>(), leads: [piLead] };
    assert.equal(pickFeaturedArticle([repeat, fresh], excluded)?.title, fresh.title);
  });
});
