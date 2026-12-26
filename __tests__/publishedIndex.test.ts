import { test, describe } from "node:test";
import assert from "node:assert";
import { isRepeat, mergePublished, readPublishedIndex, recordPublished, type PublishedStory } from "../lib/published-index";

const TC = "https://techcrunch.com/2026/11/23/sierra-doubles-valuation-to-30b-within-six-months/";
const index: PublishedStory[] = [
  { url: TC, title: "Sierra doubles valuation to $30B within six months as demand for AI in CX takes off", companyTags: ["Sierra"], firstRun: "2026-11-25" },
  { url: "https://axios.com/a", title: "Harvey raises $200M", companyTags: ["Harvey"], firstRun: "2026-12-25" },
];

describe("isRepeat", () => {
  test("the 2026-12-26 Sierra repost matches the November story", () => {
    const hit = isRepeat({ url: "https://khumly.com/x", title: "Sierra raises $1.75 billion at a $30 billion valuation for customer service AI agents" }, index, "2026-12-26");
    assert.equal(hit?.firstRun, "2026-11-25");
  });
  test("the same link may run through day 3 and stops on day 4", () => {
    const story = { url: `${TC}?utm_source=x`, title: "anything" };
    assert.equal(isRepeat(story, index, "2026-11-28"), null);
    assert.ok(isRepeat(story, index, "2026-11-29"));
  });
  test("same figure, different company; same company, new figure; and yesterday's story are all fine", () => {
    assert.equal(isRepeat({ url: "https://a.com/1", title: "Decagon raises at a $30B valuation" }, index, "2026-12-26"), null);
    assert.equal(isRepeat({ url: "https://a.com/2", title: "Sierra passes $500M in revenue" }, index, "2026-12-26"), null);
    assert.equal(isRepeat({ url: "https://a.com/3", title: "Harvey raises $200 million" }, index, "2026-12-26"), null);
  });
});

describe("isRepeat, same figure in a different kind of deal", () => {
  test("a company bought at its old valuation is new news", () => {
    assert.equal(isRepeat({ url: "https://a.com/4", title: "Salesforce to acquire Sierra for $30 billion" }, index, "2026-12-26"), null);
  });
});

describe("mergePublished", () => {
  test("keeps the first run and forgets stories after 90 days", () => {
    const old: PublishedStory = { url: "https://old.com/a", title: "Old", companyTags: [], firstRun: "2026-09-01" };
    const next = mergePublished([...index, old], [{ url: TC, title: "t", companyTags: ["Sierra"] }, { url: "https://new.com/n", title: "New", companyTags: ["X"] }], "2026-12-26");
    assert.equal(next.find(s => s.url.includes("techcrunch"))?.firstRun, "2026-11-25");
    assert.equal(next.find(s => s.url === "https://new.com/n")?.firstRun, "2026-12-26");
    assert.equal(next.some(s => s.url === "https://old.com/a"), false);
    assert.equal(next.length, 3);
  });
});

describe("the saved index", () => {
  const memory = (seed: Record<string, unknown>) => {
    const data = new Map(Object.entries(seed));
    let reads = 0;
    const store = {
      get: async (k: string) => { reads++; return data.get(k) ?? null; },
      set: async (k: string, v: unknown) => { data.set(k, v); return "OK"; },
    } as unknown as Parameters<typeof readPublishedIndex>[1];
    return { store, data, reads: () => reads };
  };
  const story = { url: TC, title: "Sierra doubles valuation to $30B", companyTags: ["Sierra"] };
  const now = new Date("2026-12-26T14:00:00Z");

  test("built from the archive when missing, then read in one call", async () => {
    const m = memory({ "digest:archive:2026-11-25": { articles: [story] }, "digest:archive:2026-11-26": { articles: [story] } });
    assert.equal((await readPublishedIndex(now, m.store))[0].firstRun, "2026-11-25");
    await recordPublished([{ url: "https://ft.com/n", title: "New", companyTags: [] }], "2026-12-26", now, m.store);
    const before = m.reads();
    assert.equal((await readPublishedIndex(now, m.store)).length, 2);
    assert.equal(m.reads() - before, 1);
  });

  test("rebuilt when it has fallen behind", async () => {
    const m = memory({ "digest:published-index": { day: "2026-12-10", stories: [] }, "digest:archive:2026-12-20": { articles: [story] } });
    assert.equal((await readPublishedIndex(now, m.store)).length, 1);
  });
});
