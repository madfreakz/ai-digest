import { test, describe } from "node:test";
import assert from "node:assert";
import { markNewStories } from "../lib/new-stories";
import { dollarAmounts, type DigestArticle } from "../lib/summarize";

function mk(p: Partial<DigestArticle>): DigestArticle {
  return {
    title: "stub", url: `https://example.com/${p.storyId}`, source: "example.com", publishedAt: "2026-12-22T00:00:00Z", ogImage: null,
    beat: "Physical AI", category: "General", companyTags: [], summary: "", bdRelevance: "", relevanceScore: 5, impactScore: 5,
    impactReason: "", dealSignal: false, storyId: "stub", ...p,
  };
}
const isNew = (today: DigestArticle, ...before: DigestArticle[]) => markNewStories([today], before)[0].isNew;

describe("markNewStories", () => {
  const agility22 = mk({ storyId: "agility-digit5-orders", companyTags: ["Agility Robotics"], title: "Agility Robotics Lines Up USD 300 Million in Digit 5 Orders" });
  const agility23 = mk({ storyId: "agility-300m", companyTags: ["Agility Robotics"], title: "Agility Robotics secures $300 million in orders for new Digit 5 humanoid" });

  test("Agility's $300M orders, NEW on 12-22 and again on 12-23, count once", () => assert.equal(isNew(agility23, agility22), false));
  test("a different event at the same company is still new", () => {
    const other = mk({ storyId: "agility-150m", companyTags: ["Agility Robotics"], title: "Agility Robotics secures $150 million to scale humanoid robot production" });
    assert.equal(isNew(other, agility22), true);
  });
  test("an investor both stories tag does not merge two deals of the same size", () => {
    const cw = mk({ storyId: "coreweave-nvidia-2b", companyTags: ["CoreWeave", "NVIDIA"], title: "Nvidia invests $2 billion in CoreWeave" });
    const ns = mk({ storyId: "nscale-nvidia-2b", companyTags: ["Nscale", "NVIDIA"], title: "Nscale lands $2 billion from Nvidia" });
    assert.equal(isNew(ns, cw), true);
  });
  test("same URL or storyId is not new", () => {
    assert.equal(isNew(mk({ storyId: "x" }), mk({ storyId: "x", url: "https://other.com/1" })), false);
    assert.equal(isNew(mk({ storyId: "y", url: "https://a.com/1?utm_source=z" }), mk({ storyId: "z", url: "https://a.com/1" })), false);
  });
  test("a story found to be old news is never new", () => {
    assert.equal(isNew(mk({ storyId: "q", firstReportedAt: "2026-01-26T00:00:00Z" })), false);
  });
  test("USD amounts read like dollar signs", () => assert.deepEqual([...dollarAmounts("USD 300 Million, US$75m")], [300, 75]));
});
