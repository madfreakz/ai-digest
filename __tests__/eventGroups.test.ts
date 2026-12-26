import { test, describe } from "node:test";
import assert from "node:assert";
import { parseGroups, pickSection, groupEvents, type RankedEntry } from "../lib/event-groups";
import type { PoolEntry } from "../lib/harvest";
import type { SourceRole } from "../lib/source-policy";

const e = (n: number, source: string, rank: number, role: SourceRole = "full", title = `Story ${n}`): RankedEntry => ({
  role, rank,
  entry: { key: `k${n}`, url: `https://${source}/${n}`, title, source, publishedAt: "2026-12-25T00:00:00Z", ogImage: null, origin: "rss", hint: "AI Labs", firstSeen: "2026-12-25T00:00:00Z", keep: true, beat: "AI Labs" } as PoolEntry,
});
const pick = (entries: RankedEntry[], groups: number[][], types: Record<string, number[]>, over: Partial<Parameters<typeof pickSection>[2]> = {}) =>
  pickSection(entries, parseGroups({ groups, types }, entries.length), { cap: 12, softCap: 3, perSite: 99, corroborated: () => false, ...over });

describe("parseGroups", () => {
  test("every story appears exactly once, whatever the model returns", () => {
    const groups = parseGroups({ groups: [[0, 1, 1], [1, 2], [99, -1, 3]], types: { deal: [0, 1, 2], policy: [3, 42] } }, 6);
    assert.deepEqual(groups.flatMap(g => g.members).sort((a, b) => a - b), [0, 1, 2, 3, 4, 5]);
    assert.deepEqual(groups[0].members, [0, 1]);
  });
  test("the majority label wins; unlabeled is other", () => {
    const [g, rest] = parseGroups({ groups: [[0, 1, 2]], types: { market: [0], deal: [1, 2], nonsense: [3] } }, 4);
    assert.equal(g.type, "deal");
    assert.equal(rest.type, "other");
  });
});

describe("pickSection", () => {
  test("one event gives one story, from the strongest source", () => {
    const t = "SAP to buy Pigment";
    const entries = [e(0, "the-decoder.com", 0.99, "supporting", t), e(1, "ft.com", 0.7, "full", t), e(2, "cnbc.com", 0.8, "full", t), e(3, "sap.example", 0.95, "own-news", t)];
    assert.deepEqual(pick(entries, [[0, 1, 2, 3]], { deal: [0, 1, 2, 3] }).map(r => r.entry.source), ["cnbc.com"]);
  });

  test("if the model merges in a stray headline, the event's own headline is still the one shown", () => {
    const entries = [
      e(0, "semafor.com", 0.99, "full", "Anthropic to block outsiders' use of some future releases"),
      e(1, "venturebeat.com", 0.7, "full", "Anthropic launches Claude Opus 5.6 and Sonnet 5.6"),
      e(2, "techcrunch.com", 0.6, "full", "Anthropic releases new Sonnet and Opus models"),
      e(3, "theverge.com", 0.5, "full", "Claude Opus 5.6 launches with 3D skills"),
    ];
    assert.deepEqual(pick(entries, [[0, 1, 2, 3]], { product: [0, 1, 2, 3] }).map(r => r.entry.key), ["k1"]);
  });

  test("wider coverage lifts an event over single-source filler, but not over a clearly bigger story", () => {
    const wide = [0, 1, 2, 3].map(i => e(i, `w${i}.com`, 0.7, "full", "SAP to buy Pigment"));
    const out = pick([...wide, e(4, "a.com", 0.75), e(5, "b.com", 0.95)], [[0, 1, 2, 3]], { deal: [0, 1, 2, 3, 4, 5] });
    assert.deepEqual(out.map(r => r.entry.key), ["k5", "k0", "k4"]);
  });

  test("31 copies of one bill take one slot", () => {
    const bill = Array.from({ length: 31 }, (_, i) => e(i, `site${i}.com`, 0.9));
    const deals = [31, 32, 33].map(i => e(i, "axios.com", 0.8));
    const out = pick([...bill, ...deals], [bill.map((_, i) => i)], { policy: bill.map((_, i) => i), deal: [31, 32, 33] });
    assert.equal(out.length, 4);
  });

  test("at most 3 policy or market events, unless 3 sites cover one", () => {
    const soft = [0, 1, 2, 3, 4].map(i => e(i, "scmp.com", 0.9 - i / 100));
    const wide = [5, 6, 7].map(i => e(i, `wide${i}.com`, 0.5));
    const deal = e(8, "axios.com", 0.4);
    const out = pick([...soft, ...wide, deal], [[5, 6, 7]], { market: [0, 1], policy: [2, 3, 4, 5, 6, 7], deal: [8] });
    assert.deepEqual(out.map(r => r.entry.key), ["k0", "k1", "k2", "k5", "k8"]);
  });

  test("the same site three times is not wide coverage", () => {
    const soft = [0, 1, 2].map(i => e(i, "scmp.com", 0.9));
    const same = [3, 4, 5].map(i => e(i, "digitimes.com", 0.8));
    assert.equal(pick([...soft, ...same], [[3, 4, 5]], { policy: [0, 1, 2, 3, 4, 5] }).length, 3);
  });

  test("events with no clear company news share the policy and market limit", () => {
    const entries = [0, 1, 2, 3, 4].map(i => e(i, `s${i}.com`, 0.9));
    assert.equal(pick(entries, [], { other: [0, 1], policy: [2], market: [3], deal: [4] }).length, 4);
  });

  test("at most 2 stories per site, using another outlet's version of the event when there is one", () => {
    const entries = [e(0, "technode.com", 0.99), e(1, "technode.com", 0.98), e(2, "technode.com", 0.9), e(3, "scmp.com", 0.6), e(4, "technode.com", 0.5)];
    const out = pick(entries, [[2, 3]], { product: [0, 1, 2, 3, 4] }, { perSite: 2 });
    assert.deepEqual(out.map(r => r.entry.key), ["k0", "k1", "k3"]);
  });

  test("opinion and roundups are dropped", () => {
    assert.deepEqual(pick([e(0, "ft.com", 0.9), e(1, "ft.com", 0.8), e(2, "ft.com", 0.7)], [], { opinion: [0], roundup: [1], deal: [2] }).map(r => r.entry.key), ["k2"]);
  });

  test("a supporting source cannot carry a deal alone", () => {
    const mujin = e(0, "thenextweb.com", 0.9, "supporting", "Mujin raises $168M to expand the software that runs factory robots");
    assert.equal(pick([mujin], [], { deal: [0] }).length, 0);
    assert.equal(pick([mujin], [], { deal: [0] }, { corroborated: () => true }).length, 1);
    const second = e(1, "trendingtopics.eu", 0.5, "supporting", "Mujin secures $168M");
    assert.equal(pick([mujin, second], [[0, 1]], { deal: [0, 1] }).length, 1);
    // Same outlet twice is still one source.
    assert.equal(pick([mujin, e(1, "thenextweb.com", 0.5, "supporting", "Mujin secures $168M")], [[0, 1]], { deal: [0, 1] }).length, 0);
  });

  test("respects the cap and keeps rank order", () => {
    const entries = Array.from({ length: 20 }, (_, i) => e(i, "ft.com", i / 20));
    const out = pick(entries, [], { deal: entries.map((_, i) => i) });
    assert.equal(out.length, 12);
    assert.equal(out[0].entry.key, "k19");
  });
});

describe("groupEvents", () => {
  test("a failed call drops nothing", async () => {
    const items = [{ title: "a", source: "x" }, { title: "b", source: "y" }];
    const groups = await groupEvents(items, async () => { throw new Error("503"); });
    assert.deepEqual(groups, [{ members: [0], type: "ungrouped" }, { members: [1], type: "ungrouped" }]);
    const entries = Array.from({ length: 6 }, (_, i) => e(i, `site${i}.com`, 0.9));
    const failed = await groupEvents(entries.map(x => ({ title: x.entry.title, source: x.entry.source })), async () => { throw new Error("503"); });
    assert.equal(pickSection(entries, failed, { cap: 12, softCap: 3, perSite: 2, corroborated: () => false }).length, 6);
  });
  test("no call for zero or one story", async () => {
    let calls = 0;
    const caller = async () => { calls++; return { groups: [], types: {} }; };
    assert.deepEqual(await groupEvents([], caller), []);
    assert.equal((await groupEvents([{ title: "a", source: "x" }], caller)).length, 1);
    assert.equal(calls, 0);
  });
});
