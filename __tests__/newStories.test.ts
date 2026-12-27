import { test, describe } from "node:test";
import assert from "node:assert";
import { markNewStories, sameEvent } from "../lib/new-stories";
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

describe("sameEvent: the repeats marked NEW on 2026-12-25", () => {
  const hkc24 = mk({ storyId: "ai2-hkc-deal", title: "9DOF | AI2 Robotics to supply 1,000 robots to HKC for nearly US$75m (nearly RMB500m)" });
  const hkc25 = mk({ storyId: "hkc-humanoid-order", companyTags: ["AI² Robotics"], title: "AI2 Robotics to supply 1,000 humanoids to HKC under 3-year deal｜News｜YuJun Robotics" });
  const dory24 = mk({ storyId: "dory-looped-lm", companyTags: ["NVIDIA"], title: "Dory2.0 4B: A Looped Language Model That Teaches Itself" });
  const dory25 = mk({ storyId: "nemotron-labs-dory", companyTags: ["NVIDIA"], title: "Nvidia releases Nemotron Labs Dory 2.0 4B" });

  test("neither is NEW the next day", () => {
    assert.equal(isNew(hkc25, hkc24), false);
    assert.equal(isNew(dory25, dory24), false);
  });
  test("order does not matter", () => {
    assert.equal(sameEvent(hkc24, hkc25), true);
    assert.equal(sameEvent(dory24, dory25), true);
  });
  test("a follow-up about the same model is still NEW", () => {
    const launch = mk({ storyId: "astra-launch", companyTags: ["OpenAI"], title: "OpenAI launches GPT-6.3 Astra with direct audio-video processing" });
    const price = mk({ storyId: "astra-pricing", companyTags: ["OpenAI"], title: "OpenAI cuts GPT-6.3 Astra prices for enterprise customers" });
    assert.equal(isNew(price, launch), true);
  });
  test("another Nvidia model of the same size is still NEW", () => {
    const other = mk({ storyId: "cosmos", companyTags: ["NVIDIA"], title: "Nvidia releases Cosmos Nano 4B for robot policies" });
    assert.equal(isNew(other, dory24), true);
  });
  test("a revenue milestone is not the funding round of the same size", () => {
    const raise = mk({ storyId: "litellm-raise", companyTags: ["LiteLLM"], title: "LiteLLM raises $24.7M to help companies control AI access and spending" });
    const arr = mk({ storyId: "litellm-arr", title: "LiteLLM passes $25M ARR as the on-prem switchboard for enterprise AI | Dealroom News" });
    assert.equal(isNew(arr, raise), true);
    assert.equal(isNew(raise, arr), true);
  });
  test("the same round is one event when a headline also mentions revenue", () => {
    const raise = mk({ storyId: "baseten-3b", companyTags: ["Baseten"], title: "Inference startup Baseten raises $3B at $30B valuation" });
    const both = mk({ storyId: "baseten-arr", title: "Baseten Grew ARR 3x Since Its Series F, Raising $3B Series G at $30B Valuation" });
    assert.equal(isNew(both, raise), false);
  });
  test("a shared year is not evidence", () => {
    const a = mk({ storyId: "a1", companyTags: ["Figure AI"], title: "Figure AI plans humanoid factory expansion for 2027" });
    const b = mk({ storyId: "b1", companyTags: ["Figure AI"], title: "Figure AI humanoid factory hiring freeze through 2027" });
    assert.equal(isNew(b, a), true);
  });
  test("stories without a company tag are left alone", () => {
    const a = mk({ storyId: "t1", title: "Startup ships 1,000 humanoid robots to factories" });
    const b = mk({ storyId: "t2", title: "Rival ships 1,000 humanoid robots to factories" });
    assert.equal(isNew(b, a), true);
  });
});
