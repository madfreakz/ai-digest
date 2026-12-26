import { test, describe } from "node:test";
import assert from "node:assert";
import { SOURCE_LIST } from "../lib/source-list";
import { fetchTrustedFeeds, isOnTopic } from "../lib/rss";
import { buildTrustedJobs } from "../lib/exa";

describe("isOnTopic", () => {
  test("keeps AI, chips, robots, data centers and tracked companies", () => {
    for (const t of ["Nvidia ships new GPUs", "Unitree deploys humanoid robots", "OpenAI's plan", "New data centre in Leeds", "A.I. rules", "Waymo opens in Tokyo", "LLMs in court", "Razorpay opens a gateway to agentic commerce", "Sierra passes $500M in revenue", "SK Hynix seeks suppliers as HBM demand surges"])
      assert.equal(isOnTopic(t), true, t);
  });
  test("drops the rest, even when the text mentions AI in passing", () => {
    for (const t of ["J.C. Penney falls further behind", "He said he paid for the train", "Mountain claims fair price"])
      assert.equal(isOnTopic(t), false, t);
    assert.equal(isOnTopic("Cerberus, Rocket Lab complete space entity acquisitions", "MDA Space bought an AI-powered Earth geointelligence provider."), false);
  });
  test("keeps an unknown startup's funding round when the text says it is about AI", () => {
    assert.equal(isOnTopic("Earendil raises $25M seed", "The startup builds AI coding agents."), true);
    assert.equal(isOnTopic("Oatly raises $25M", "The oat milk maker."), false);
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
    let failed: string[] = [];
    // AbortSignal.timeout doesn't keep Node running by itself, and nothing else
    // does here, unlike a real request with an open socket.
    const keepAlive = setInterval(() => {}, 10);
    const items = await fetchTrustedFeeds(fetchImpl, { timeoutMs: 50, onFailed: f => { failed = f; } }).finally(() => clearInterval(keepAlive));
    assert.deepEqual(items.map(i => i.title).sort(), ["Claude is refusing to do math", "Introducing Voyager"]);
    const feeds = SOURCE_LIST.filter(s => s.feed && s.role !== "blocked").length;
    assert.equal(failed.length, feeds - 2);
  });
});

describe("buildTrustedJobs", () => {
  const now = new Date("2026-12-26T07:30:00Z");
  const jobs = buildTrustedJobs(now, 72, false);
  const domains = (j: (typeof jobs)[number]) => (j.opts.includeDomains as string[] | undefined) ?? [];

  test("26 searches, 27 on VC days", () => {
    assert.equal(jobs.length, 26);
    assert.equal(buildTrustedJobs(now, 72, true).length, 27);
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
    assert.equal(jobs.filter(j => domains(j).join() === "therobotreport.com").length, 1);
    assert.equal(jobs.filter(j => domains(j).join() === "techcrunch.com").length, 4);
  });

  test("press-release wires are searched in every section", () => {
    const wires = jobs.filter(j => domains(j).includes("businesswire.com"));
    assert.equal(wires.length, 4);
    assert.deepEqual(domains(wires[0]).sort(), ["businesswire.com", "globenewswire.com", "prnewswire.com"]);
  });

  test("company sites get their own searches, and four open searches remain for the blocked-site log", () => {
    assert.equal(jobs.filter(j => domains(j).includes("sierra.ai")).length, 4);
    assert.equal(jobs.filter(j => domains(j).length === 0).length, 4);
    for (const j of jobs) assert.ok(domains(j).length < 1200);
  });
});
