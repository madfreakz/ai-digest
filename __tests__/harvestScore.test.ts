import { test, describe } from "node:test";
import assert from "node:assert";
import { BEAT_CAP, buildBeatFromPool, capGeneral, rankPoolSlice, scoresKey, type Scorer, type ScoreCache } from "../lib/harvest-score";
import { normalizeUrl } from "../lib/exa";
import type { PoolEntry, PoolStore } from "../lib/harvest";
import type { HarvestVerdict } from "../lib/jev-classify";
import type { DigestArticle } from "../lib/summarize";
import { RUBRIC_VERSION, BEAT_ARTICLE_FLOOR } from "../lib/summarize";
import { retrievalMode } from "../lib/beat-digests";
import type { Beat } from "../lib/beats";

const NOW = new Date("2026-12-10T10:00:00Z");

function verdict(meaningful: number, beat: Beat | null = "AI Labs"): HarvestVerdict {
  return { shiftProbs: [1 - meaningful, 0, meaningful, 0], leverage: 0, valueTo: "none", beat, beatProbs: {} };
}

function entry(n: number, opts: { keep?: boolean; meaningful?: number; beat?: Beat | null; daysOld?: number; filtered?: string } = {}): PoolEntry {
  const beat = opts.beat === undefined ? "AI Labs" : opts.beat;
  const published = new Date(NOW.getTime() - (opts.daysOld ?? 0) * 86_400_000).toISOString();
  return {
    key: `https://ex.com/${n}`, url: `https://ex.com/${n}`, title: `Story ${n}`, source: "ex.com",
    publishedAt: published, text: "body", ogImage: null, origin: "exa", hint: "AI Labs",
    firstSeen: published, keep: opts.keep ?? true, beat,
    jev: opts.filtered ? undefined : verdict(opts.meaningful ?? 0.8, beat), filtered: opts.filtered,
  };
}

function digestArticle(url: string, title: string, beat: Beat = "Vertical AI"): DigestArticle {
  return {
    title, url, source: "ex.com", publishedAt: NOW.toISOString(), ogImage: null, beat, category: "General",
    companyTags: [], summary: "s", bdRelevance: "b", relevanceScore: 3, impactScore: 3, impactReason: "r",
    dealSignal: false, storyId: url,
  };
}

function memoryStore(seed: Record<string, unknown> = {}): PoolStore & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>(Object.entries(seed));
  return {
    data,
    get: async <T,>(k: string) => (data.has(k) ? (structuredClone(data.get(k)) as T) : null),
    setex: async (k: string, _ttl: number, v: unknown) => { data.set(k, structuredClone(v)); return "OK"; },
  };
}

/** Scores everything except titles in `exclude`; records each call's batch size. */
function fakeScorer(exclude: Set<string> = new Set(), calls: number[] = []): Scorer {
  return async (_beat, candidates) => {
    calls.push(candidates.length);
    return {
      // The LLM's beat ("Vertical AI") must be overridden by Jev's routing.
      enriched: candidates.filter(c => !exclude.has(c.title)).map(c => digestArticle(c.url, c.title)),
      discoveredCompanies: [],
      fallbackUsed: false,
    };
  };
}

const deps = (pool: PoolEntry[], store: PoolStore, scorer: Scorer) => ({
  store, scorer, readPoolEntries: async () => pool, logos: async () => {},
});

describe("retrievalMode", () => {
  test("only RETRIEVAL=harvest switches paths", () => {
    assert.equal(retrievalMode({ RETRIEVAL: "harvest" }), "harvest");
    assert.equal(retrievalMode({ RETRIEVAL: " Harvest " }), "harvest");
    assert.equal(retrievalMode({ RETRIEVAL: "legacy" }), "legacy");
    assert.equal(retrievalMode({}), "legacy");
  });
});

describe("rankPoolSlice", () => {
  test("splits the beat into kept and rest, ranked by P(meaningful+) minus an age penalty", () => {
    const pool = [
      entry(1, { meaningful: 0.9, daysOld: 5 }), // 0.65
      entry(2, { meaningful: 0.75, daysOld: 0 }), // 0.75
      entry(3, { keep: false, meaningful: 0.6 }),
      entry(4, { beat: "Physical AI" }),
      entry(5, { filtered: "roundup", keep: false }),
    ];
    const { kept, rest } = rankPoolSlice(pool, "AI Labs", NOW);
    assert.deepEqual(kept.map(e => e.title), ["Story 2", "Story 1"]);
    assert.deepEqual(rest.map(e => e.title), ["Story 3"]);
  });
});

describe("buildBeatFromPool (Jev-only gate)", () => {
  test("publishes Jev's picks whatever the LLM score, forces Jev's beat, and backfills to the floor", async () => {
    const pool = [entry(1), entry(2), entry(3), ...[4, 5, 6, 7, 8].map(n => entry(n, { keep: false, meaningful: 0.5 - n / 100 }))];
    const store = memoryStore();
    const r = await buildBeatFromPool("AI Labs", { now: NOW, deps: deps(pool, store, fakeScorer(new Set(["Story 2"]))) });
    // 2 kept survive (Story 2 excluded by the LLM), backfilled with the 4 best of the rest.
    assert.equal(r.articles.length, BEAT_ARTICLE_FLOOR);
    assert.equal(r.stats.backfilled, 4);
    assert.ok(r.articles.every(a => a.beat === "AI Labs"));
    assert.ok(!r.articles.some(a => a.title === "Story 2"));
    assert.ok(!r.articles.some(a => a.title === "Story 8"));
    const cache = store.data.get(scoresKey("AI Labs")) as ScoreCache;
    assert.equal(cache["https://ex.com/2"].article, null);
    assert.equal(cache["https://ex.com/1"].rubricVersion, RUBRIC_VERSION);
  });

  test("reuses cached scores on the next run, and re-scores after a rubric version change", async () => {
    const pool = [1, 2, 3, 4, 5, 6].map(n => entry(n));
    const store = memoryStore();
    const calls: number[] = [];
    await buildBeatFromPool("AI Labs", { now: NOW, deps: deps(pool, store, fakeScorer(new Set(), calls)) });
    assert.deepEqual(calls, [6]);
    const again = await buildBeatFromPool("AI Labs", { now: NOW, deps: deps(pool, store, fakeScorer(new Set(), calls)) });
    assert.deepEqual(calls, [6]);
    assert.equal(again.stats.newScores, 0);
    assert.equal(again.articles.length, 6);

    const stale = store.data.get(scoresKey("AI Labs")) as ScoreCache;
    for (const k of Object.keys(stale)) stale[k].rubricVersion = "old";
    store.data.set(scoresKey("AI Labs"), stale);
    await buildBeatFromPool("AI Labs", { now: NOW, deps: deps(pool, store, fakeScorer(new Set(), calls)) });
    assert.deepEqual(calls, [6, 6]);
  });

  test("caps the section at BEAT_CAP and scores at most cap + buffer in one run", async () => {
    const pool = Array.from({ length: 25 }, (_, i) => entry(i, { meaningful: 0.99 - i / 100 }));
    const calls: number[] = [];
    const r = await buildBeatFromPool("AI Labs", { now: NOW, deps: deps(pool, memoryStore(), fakeScorer(new Set(), calls)) });
    assert.equal(r.articles.length, BEAT_CAP);
    assert.deepEqual(calls, [15]);
    assert.ok(r.articles.some(a => a.title === "Story 0"));
    assert.ok(!r.articles.some(a => a.title === "Story 14"));
  });

  test("drops cache entries that left the pool", async () => {
    const store = memoryStore({
      [scoresKey("AI Labs")]: { "https://gone.com/x": { rubricVersion: RUBRIC_VERSION, scoredAt: "x", article: null } },
    });
    await buildBeatFromPool("AI Labs", { now: NOW, deps: deps([1, 2, 3, 4, 5, 6].map(n => entry(n)), store, fakeScorer()) });
    assert.equal((store.data.get(scoresKey("AI Labs")) as ScoreCache)["https://gone.com/x"], undefined);
  });

  test("throws when scoring fails and nothing is cached, so the old beat cache survives", async () => {
    const failing: Scorer = async () => { throw new Error("503"); };
    await assert.rejects(
      buildBeatFromPool("AI Labs", { now: NOW, deps: deps([1, 2, 3, 4, 5, 6].map(n => entry(n)), memoryStore(), failing) }),
      /scoring failed/,
    );
  });

  test("falls back on cached scores when today's scoring fails", async () => {
    const pool = [1, 2, 3, 4, 5, 6].map(n => entry(n));
    const store = memoryStore();
    await buildBeatFromPool("AI Labs", { now: NOW, deps: deps(pool, store, fakeScorer()) });
    const failing: Scorer = async () => { throw new Error("503"); };
    const r = await buildBeatFromPool("AI Labs", { now: NOW, deps: deps([...pool, entry(7)], store, failing) });
    assert.equal(r.articles.length, 6);
    assert.equal(r.stats.failedBatches, 1);
  });

  test("throws a recognizable error when the beat has nothing classified", async () => {
    await assert.rejects(
      buildBeatFromPool("AI Labs", { now: NOW, deps: deps([entry(1, { beat: "Physical AI" })], memoryStore(), fakeScorer()) }),
      /no classified pool entries/,
    );
  });
});

describe("buildBeatFromPool with trusted sources", () => {
  const at = (n: number, url: string, title: string, opts: Parameters<typeof entry>[1] = {}): PoolEntry => ({
    ...entry(n, opts), key: normalizeUrl(url), url, title, source: new URL(url).hostname.replace(/^www\./, ""),
  });
  const run = (pool: PoolEntry[], over: Record<string, unknown> = {}) =>
    buildBeatFromPool("AI Labs", {
      now: NOW,
      trusted: true,
      deps: {
        ...deps(pool, memoryStore(), fakeScorer()),
        group: async (items: unknown[]) => items.map((_, i) => ({ members: [i], type: "product" as const })),
        published: async () => [],
        ...over,
      },
    });
  const SITES = ["www.ft.com", "techcrunch.com", "www.cnbc.com", "www.axios.com"];
  const good = (n: number, opts: Parameters<typeof entry>[1] = {}) => at(n, `https://${SITES[n % 4]}/${n}`, `Story ${n}`, opts);

  test("an unlisted story already in the pool is not published", async () => {
    const r = await run([good(1), at(2, "https://khumly.com/news/sierra", "Sierra raises $1.75 billion")]);
    assert.deepEqual(r.articles.map(a => a.url), ["https://techcrunch.com/1"]);
  });

  test("near misses fill a quiet section; clear rejects never do", async () => {
    const r = await run([
      ...[1, 2, 3, 4].map(n => good(n)),
      good(5, { keep: false, meaningful: 0.6 }),
      good(6, { keep: false, meaningful: 0.3 }),
      good(7, { keep: false, meaningful: 0.45 }),
    ]);
    assert.deepEqual(r.articles.map(a => a.title).sort(), ["Story 1", "Story 2", "Story 3", "Story 4", "Story 5"]);
    assert.equal(r.stats.backfilled, 1);
  });

  test("near misses stay out once the section has 6", async () => {
    const r = await run([...[1, 2, 3, 4, 5, 6].map(n => good(n)), good(7, { keep: false, meaningful: 0.69 })]);
    assert.equal(r.articles.length, 6);
  });

  test("old news is dropped", async () => {
    const r = await run([good(1), at(2, "https://www.ft.com/x", "Sierra raises $1.75 billion at a $30 billion valuation")], {
      published: async () => [{ url: "https://techcrunch.com/sierra", title: "Sierra doubles valuation to $30B", companyTags: ["Sierra"], firstRun: "2026-11-25" }],
    });
    assert.deepEqual(r.articles.map(a => a.url), ["https://techcrunch.com/1"]);
  });

  test("other outlets' versions of an event that already ran go too; later developments stay", async () => {
    const on = (e: PoolEntry, day: string) => ({ ...e, publishedAt: `${day}T12:00:00Z` });
    const ran = on(at(1, "https://siliconangle.com/openhands", "Micro1 acquires AI agent startup OpenHands"), "2026-12-05");
    const sameDays = on(at(2, "https://www.businessinsider.com/openhands", "AI data startup Micro1 buys OpenHands"), "2026-12-06");
    const later = on(at(3, "https://www.axios.com/openhands", "Regulators question the OpenHands purchase"), "2026-12-09");
    const over = {
      group: async (items: unknown[]) => [{ members: items.map((_, i) => i), type: "deal" as const }],
      published: async () => [{ url: "https://siliconangle.com/openhands", title: "Micro1 acquires OpenHands", companyTags: ["OpenHands"], firstRun: "2026-12-05" }],
    };
    assert.deepEqual((await run([ran, sameDays, later], over)).articles.map(a => a.url), ["https://www.axios.com/openhands"]);
    await assert.rejects(run([ran, sameDays], over), /no (classified pool entries|publishable stories)/);
  });

  test("when the scorer drops one outlet's version of an event, the next outlet's is used, today and tomorrow", async () => {
    const dcd = at(1, "https://www.datacenterdynamics.com/nebius", "Nebius signs $778m GPU deal with State of Israel");
    const cna = at(2, "https://www.channelnewsasia.com/nebius", "Israel signs $780 million deal with Nebius for AI computing", { meaningful: 0.75 });
    const store = memoryStore();
    const calls: number[] = [];
    const over = {
      ...deps([dcd, cna], store, fakeScorer(new Set([dcd.title]), calls)),
      group: async (items: unknown[]) => [{ members: items.map((_, i) => i), type: "deal" as const }],
    };
    assert.deepEqual((await run([dcd, cna], over)).articles.map(a => a.url), ["https://www.channelnewsasia.com/nebius"]);
    assert.deepEqual(calls, [1, 1]);
    // Next day the rejected version is remembered, so nothing needs scoring again.
    assert.deepEqual((await run([dcd, cna], over)).articles.map(a => a.url), ["https://www.channelnewsasia.com/nebius"]);
    assert.deepEqual(calls, [1, 1]);
  });

  test("a supporting source's deal needs a second source anywhere in the pool, even a small company's own release", async () => {
    const tnw = at(2, "https://thenextweb.com/mujin", "Mujin raises $168M to expand the software that runs factory robots");
    const wire = { ...at(3, "https://www.businesswire.com/mujin", "Mujin Secures $168 Million in Series D Extension", { keep: false, filtered: "wire-untracked" }), beat: null };
    assert.deepEqual((await run([good(1), tnw])).articles.map(a => a.url), ["https://techcrunch.com/1"]);
    assert.deepEqual((await run([good(1), tnw, wire])).articles.map(a => a.url).sort(), ["https://techcrunch.com/1", "https://thenextweb.com/mujin"]);
  });

  test("a section with nothing allowed throws, so the previous one is kept", async () => {
    await assert.rejects(run([at(1, "https://khumly.com/a", "Sierra raises $1.75 billion")]), /no classified pool entries/);
  });

  test("a section with only clear rejects throws too, instead of saving an empty section", async () => {
    await assert.rejects(run([good(1, { keep: false, meaningful: 0.2 })]), /no publishable stories/);
  });

  test("year-in-review, opinion and column pieces are left out", async () => {
    const r = await run([good(1), at(2, "https://www.ft.com/r", "2026 review: record AI listings"), at(3, "https://www.ft.com/o", "Opinion: AI remembers you"), at(4, "https://www.ft.com/c", "The year in review for robots")]);
    assert.deepEqual(r.articles.map(a => a.url), ["https://techcrunch.com/1"]);
  });

  test("unreadable history does not stop the section", async () => {
    const r = await run([good(1)], { published: async () => { throw new Error("KV down"); } });
    assert.equal(r.articles.length, 1);
  });

  test("a story with a broken link or date does not crash the section", async () => {
    const r = await run([good(1), { ...good(2), url: "not a url", key: "bad" }, { ...good(3), publishedAt: "soon" }]);
    assert.ok(r.articles.some(a => a.url === "https://techcrunch.com/1"));
    assert.equal(r.articles.some(a => a.url === "not a url"), false);
  });
});

describe("capGeneral", () => {
  const mk = (n: number, category: DigestArticle["category"]) => ({ ...digestArticle(`https://a.com/${n}`, `S${n}`), category });
  const count = (list: DigestArticle[]) => list.filter(a => a.category === "General").length;

  test("keeps the 4 strongest general stories when company news can fill the section", () => {
    const list = [...[1, 2, 3, 4, 5, 6, 7].map(n => mk(n, "General")), ...[8, 9, 10, 11, 12].map(n => mk(n, "Funding"))];
    const out = capGeneral(list);
    assert.equal(count(out), 4);
    assert.deepEqual(out.map(a => a.title), ["S1", "S2", "S3", "S4", "S8", "S9", "S10", "S11", "S12"]);
  });

  test("never cuts a section below 6", () => {
    const out = capGeneral([...[1, 2, 3, 4, 5, 6, 7].map(n => mk(n, "General")), mk(8, "Funding")]);
    assert.equal(out.length, 6);
    assert.ok(out.some(a => a.title === "S8"));
  });
});
