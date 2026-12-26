import { test, describe } from "node:test";
import assert from "node:assert";
import { SOURCE_LIST } from "../lib/source-list";
import { isDealHeadline, judgeSource, resolveSource, rolePriority, trustedSourcesOn } from "../lib/source-policy";

const judge = (url: string, title = "Some AI news", text?: string) => {
  const v = judgeSource({ url, title, text });
  return v.reason ? `${v.role}:${v.reason}` : v.role;
};

describe("trusted source list", () => {
  test("no host appears twice", () => {
    const hosts = SOURCE_LIST.flatMap(s => [s.domain, ...(s.hosts ?? [])]);
    assert.deepEqual(hosts.filter((h, i) => hosts.indexOf(h) !== i), []);
  });

  test("the approved list is complete: 112 full, 42 supporting, 3 wires", () => {
    const count = (role: string) => SOURCE_LIST.filter(s => s.role === role).length;
    assert.deepEqual([count("full"), count("supporting"), count("press-release")], [112, 42, 3]);
  });

  test("every feed is an https or http address", () => {
    for (const s of SOURCE_LIST) if (s.feed) assert.match(s.feed, /^https?:\/\//, s.domain);
  });
});

describe("judgeSource", () => {
  test("the 2026-12-26 Sierra repost is blocked", () => {
    assert.equal(
      judge("https://khumly.com/news/sierra-raises-1-75-billion-at-a-30-billion-valuation-for-customer-service-ai", "Sierra raises $1.75 billion"),
      "blocked:unlisted",
    );
  });

  test("full, supporting and exact hosts", () => {
    assert.equal(judge("https://techcrunch.com/2026/12/23/x"), "full");
    assert.equal(judge("https://www.ft.com/content/x"), "full");
    assert.equal(judge("https://newsletter.semianalysis.com/p/x"), "supporting");
    assert.equal(judge("https://semianalysis.com/x"), "blocked:unlisted");
    assert.equal(judge("https://markets.ft.com/data/announce/x"), "blocked:host");
    assert.equal(judge("https://markets-origin.ft.com/x"), "blocked:host");
    assert.equal(judge("https://enterpriseai.economictimes.indiatimes.com/news/x"), "blocked:host");
    assert.equal(judge("https://jobs.a16z.com/x"), "blocked:host");
  });

  test("a company's site counts only for its own news", () => {
    assert.equal(judge("https://sierra.ai/blog/series-f-30b", "Series F", "Sierra has raised $1.75B"), "own-news");
    assert.equal(judge("https://sierra.ai/blog/x", "Anthropic launches Claude Opus 5.6", "A new model"), "blocked:not-own-news");
    assert.equal(judge("https://www.langchain.com/blog/x", "LangSmith BYOC is now available on AWS, Azure, and Google Cloud", "Run it"), "own-news");
    assert.equal(judge("https://emergent.sh/news/reflection-ai-beam", "Reflection AI releases Beam 2.0", "Emergent reports"), "blocked:blocked");
    assert.equal(judge("https://openai.com/index/introducing-voyager", "Introducing OpenAI Voyager"), "own-news");
  });

  test("wires need a tracked company in the title", () => {
    assert.equal(judge("https://www.businesswire.com/news/home/1", "CodeRabbit Acquires Cardinal, Bringing Observability to Software"), "press-release");
    assert.equal(judge("https://www.businesswire.com/news/home/2", "Unknown Robotics Co Raises $30M"), "blocked:wire-untracked");
    assert.equal(judge("https://www.businesswire.com/news/home/3", "Acme speeds up parallel computing"), "blocked:wire-untracked");
  });

  test("paths, topics and paid copy", () => {
    assert.equal(judge("https://vercel.com/changelog/glm-5-4"), "blocked:path");
    assert.equal(judge("https://www.techinasia.com/news/x"), "blocked:path");
    assert.equal(judge("https://www.trendforce.com/news/2026/12/24/news-minimax", "[News] MiniMax forms partnerships"), "blocked:path");
    assert.equal(judge("https://www.trendforce.com/presscenter/news/20261222-1.html", "DRAM contract prices rise"), "own-news");
    assert.equal(judge("https://www.manufacturingdive.com/spons/x/1/"), "blocked:path");
    assert.equal(judge("https://economictimes.indiatimes.com/markets/x"), "blocked:path");
    assert.equal(judge("https://economictimes.indiatimes.com/tech/x"), "full");
    assert.equal(judge("https://www.scmp.com/tech/x", "Alibaba's Qwen beats rivals"), "blocked:topic");
    assert.equal(judge("https://www.scmp.com/tech/x", "Unitree deploys humanoid robots"), "full");
    assert.equal(judge("https://www.eetimes.com/x", "MCU wins two honors", "Partner Content allows industry leaders"), "blocked:sponsored");
    assert.equal(judge("https://www.nextplatform.com/x", "HBM", "Sponsored Feature: memory"), "blocked:sponsored");
  });

  test("bad input is blocked, not thrown", () => {
    assert.equal(judge("not a url"), "blocked:bad-url");
    assert.equal(judge(""), "blocked:bad-url");
    assert.equal(judge("ftp://techcrunch.com/x"), "blocked:bad-url");
  });
});

describe("helpers", () => {
  test("deal headlines", () => {
    for (const t of ["Mujin raises $168M to expand software", "SAP to buy Pigment in $3bn deal", "Palo Alto Networks to Acquire Terra Security", "LangChain closes Series C", "SK hynix to invest US$10 bln in AI"])
      assert.equal(isDealHeadline(t), true, t);
    for (const t of ["TSMC and UMC raise prices", "US-China truce buys time for tariffs", "New CEO raises concerns", "Figure puts 400 humanoids in one building"])
      assert.equal(isDealHeadline(t), false, t);
  });

  test("priority follows role, and the switch is off by default", () => {
    assert.ok(rolePriority("techcrunch.com") < rolePriority("openai.com"));
    assert.ok(rolePriority("openai.com") < rolePriority("the-decoder.com"));
    assert.ok(rolePriority("the-decoder.com") < rolePriority("businesswire.com"));
    assert.ok(rolePriority("businesswire.com") < rolePriority("khumly.com"));
    assert.equal(trustedSourcesOn({}), false);
    assert.equal(trustedSourcesOn({ SOURCE_POLICY: "trusted" }), true);
    assert.equal(trustedSourcesOn({ SOURCE_POLICY: "off" }), false);
  });
});
