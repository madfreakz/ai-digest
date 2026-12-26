import { test, describe } from "node:test";
import assert from "node:assert";
import { SOURCE_LIST } from "../lib/source-list";
import { fetchTrustedFeeds, isAiRelevant } from "../lib/rss";
import { buildTrustedJobs } from "../lib/exa";

describe("isAiRelevant", () => {
  test("keeps AI, chips, robots and data centers", () => {
    for (const t of ["Nvidia ships new GPUs", "Unitree deploys humanoid robots", "OpenAI's plan", "New data centre in Leeds", "A.I. rules", "Waymo opens in Tokyo", "LLMs in court"])
      assert.equal(isAiRelevant(t), true, t);
  });
  test("drops the rest", () => {
    for (const t of ["J.C. Penney falls further behind", "He said he paid for the train", "Mountain claims fair price"])
      assert.equal(isAiRelevant(t), false, t);
  });
  test("reads the opening of the text too", () => {
    assert.equal(isAiRelevant("Pigment to be acquired", "SAP said the artificial intelligence planning firm"), true);
  });
});

const feed = (host: string, titles: string[]) =>
  `<rss><channel>${titles.map((t, i) => `<item><title>${t}</title><link>https://${host}/a${i}</link><pubDate>${new Date(Date.now() - 3_600_000).toUTCString()}</pubDate></item>`).join("")}</channel></rss>`;

describe("fetchTrustedFeeds", () => {
  const openai = SOURCE_LIST.find(s => s.domain === "openai.com")!.feed!;
  const verge = SOURCE_LIST.find(s => s.domain === "theverge.com")!.feed!;
  const slow = SOURCE_LIST.find(s => s.feed && s.feed !== openai && s.feed !== verge)!.feed!;

  test("gates mixed feeds, trusts AI-only feeds, and survives a feed that hangs", async () => {
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      if (url === openai) return new Response(feed("openai.com", ["Introducing Voyager"]));
      if (url === verge) return new Response(feed("www.theverge.com", ["The best mattress deals", "Claude is refusing to do math"]));
      if (url === slow) return new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("timeout"))));
      return new Response("nope", { status: 500 });
    }) as unknown as typeof fetch;
    const items = await fetchTrustedFeeds(fetchImpl, { timeoutMs: 50 });
    assert.deepEqual(items.map(i => i.title).sort(), ["Claude is refusing to do math", "Introducing Voyager"]);
  });
});

describe("buildTrustedJobs", () => {
  const now = new Date("2026-12-26T07:30:00Z");
  const jobs = buildTrustedJobs(now, 72, false);
  const domains = (j: (typeof jobs)[number]) => (j.opts.includeDomains as string[] | undefined) ?? [];

  test("21 searches, 22 on VC days", () => {
    assert.equal(jobs.length, 21);
    assert.equal(buildTrustedJobs(now, 72, true).length, 22);
  });

  test("outlets without a feed are searched; the ones with a feed are not", () => {
    const outlets = jobs.filter(j => domains(j).includes("reuters.com"));
    assert.equal(outlets.length, 8);
    const withFeed = new Set(SOURCE_LIST.filter(s => s.feed).map(s => s.domain));
    for (const j of outlets) {
      assert.equal(domains(j).includes("datacenterdynamics.com"), false);
      assert.deepEqual(domains(j).filter(d => withFeed.has(d)), []);
    }
    assert.equal(jobs.filter(j => domains(j).join() === "datacenterdynamics.com").length, 1);
    assert.equal(jobs.filter(j => domains(j).join() === "techcrunch.com").length, 4);
  });

  test("company sites get their own searches, and four open searches remain for the blocked-site log", () => {
    assert.equal(jobs.filter(j => domains(j).includes("sierra.ai")).length, 4);
    assert.equal(jobs.filter(j => domains(j).length === 0).length, 4);
    for (const j of jobs) assert.ok(domains(j).length < 1200);
  });
});
