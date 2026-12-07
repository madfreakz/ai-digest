import { test, describe } from "node:test";
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  BEATS,
  BEAT_COLORS,
  BEAT_DISPLAY_ORDER,
  BEAT_NAMES,
  beatListProse,
  beatListQuoted,
  beatSlug,
  isBeat,
} from "../lib/beats";

// Snapshot of the lists that were hardcoded across the repo before lib/beats.ts
// (Digest v2 plan, 2a). The refactor must not change any of them. When the
// taxonomy changes on purpose (2b), update these alongside it.
const OLD_ENUM = ["Physical AI", "AI Infrastructure", "AI Labs", "Vertical AI"];
const OLD_DISPLAY = ["AI Labs", "Vertical AI", "AI Infrastructure", "Physical AI"];
const OLD_COLORS = {
  "Physical AI": "#1B3A6B",
  "AI Infrastructure": "#0369a1",
  "AI Labs": "#6d28d9",
  "Vertical AI": "#065f46",
};

describe("lib/beats single source of truth", () => {
  test("schema enum order is unchanged", () => {
    assert.deepEqual([...BEAT_NAMES], OLD_ENUM);
  });

  test("display order (site, email, weekly) is unchanged", () => {
    assert.deepEqual(BEAT_DISPLAY_ORDER, OLD_DISPLAY);
  });

  test("beat colors are unchanged", () => {
    assert.deepEqual(BEAT_COLORS, OLD_COLORS);
  });

  test("slugs match the old anchor rule, so shared /#links keep working", () => {
    for (const name of BEAT_NAMES) {
      assert.equal(beatSlug(name), name.toLowerCase().replace(/\s+/g, "-"));
    }
  });

  test("prompt phrases render exactly as the old hardcoded text", () => {
    assert.equal(beatListProse(), "Physical AI, AI Infrastructure, AI Labs, and Vertical AI");
    assert.equal(beatListQuoted(), '"AI Labs", "Vertical AI", "AI Infrastructure", "Physical AI"');
    assert.equal(BEAT_NAMES.join(" · "), "Physical AI · AI Infrastructure · AI Labs · Vertical AI");
  });

  test("isBeat accepts only known beats", () => {
    assert.equal(isBeat("AI Labs"), true);
    assert.equal(isBeat("ai labs"), false);
    assert.equal(isBeat(undefined), false);
  });

  test("names, slugs and display positions are unique", () => {
    assert.equal(new Set(BEATS.map(b => b.name)).size, BEATS.length);
    assert.equal(new Set(BEATS.map(b => b.slug)).size, BEATS.length);
    assert.equal(new Set(BEATS.map(b => b.order)).size, BEATS.length);
  });

  test("vercel.json has one refresh cron per beat at its cronHourUtc, all before send-digest", () => {
    const vercel = JSON.parse(readFileSync(join(__dirname, "..", "vercel.json"), "utf8")) as {
      crons: Array<{ path: string; schedule: string }>;
    };
    const beatCrons = vercel.crons.filter(c => c.path.startsWith("/api/beat?beat="));
    assert.equal(beatCrons.length, BEATS.length);
    const send = vercel.crons.find(c => c.path === "/api/send-digest");
    assert.ok(send, "send-digest cron missing");
    const sendHour = Number(send.schedule.split(" ")[1]);
    for (const b of BEATS) {
      const cron = beatCrons.find(c => decodeURIComponent(c.path.split("beat=")[1]) === b.name);
      assert.ok(cron, `no cron for ${b.name}`);
      const [minute, hour] = cron.schedule.split(" ");
      assert.equal(minute, "0");
      assert.equal(Number(hour), b.cronHourUtc);
      assert.ok(b.cronHourUtc < sendHour, `${b.name} refreshes after send-digest`);
    }
  });
});

describe("six-beat draft (lib/taxonomy-v2.ts)", async () => {
  const { V2_BEATS, V2_HARVEST_QUERIES, V2_FEED_CANDIDATES, LEGACY_BEAT_MAP, V2_COMPANY_ADDITIONS, V2_COMPANY_MOVES, V2_DROPPED_FEEDS } =
    await import("../lib/taxonomy-v2");
  const { beatRouting } = await import("../lib/jev-classify");
  const names = V2_BEATS.map(b => b.name);

  test("names, slugs, orders and cron hours are unique, and every cron runs before send-digest", () => {
    for (const key of ["name", "slug", "order", "cronHourUtc"] as const) {
      assert.equal(new Set(V2_BEATS.map(b => b[key])).size, V2_BEATS.length, key);
    }
    for (const b of V2_BEATS) assert.ok(b.cronHourUtc >= 8 && b.cronHourUtc < 14, b.name);
  });

  test("display order leads with Agentic Dev, Cloud & Hosting, Compute (Mark's order)", () => {
    const ordered = [...V2_BEATS].sort((a, b) => a.order - b.order).map(b => b.name);
    assert.deepEqual(ordered.slice(0, 3), ["Agentic Dev", "Cloud & Hosting", "Compute"]);
  });

  test("every beat has two harvest queries and at least two feeds; no dropped feed is still listed", () => {
    for (const n of names) {
      assert.equal(V2_HARVEST_QUERIES[n].length, 2, n);
      assert.ok(V2_FEED_CANDIDATES.filter(f => f.beat === n).length >= 2, n);
    }
    const urls = V2_FEED_CANDIDATES.flatMap(f => f.urls);
    for (const dropped of V2_DROPPED_FEEDS) assert.ok(!urls.includes(dropped), dropped);
  });

  test("legacy names, company additions and moves all point at real v2 beats", () => {
    for (const target of Object.values(LEGACY_BEAT_MAP)) assert.ok(names.includes(target));
    for (const c of V2_COMPANY_ADDITIONS) assert.ok(names.includes(c.beat), c.name);
    for (const target of Object.values(V2_COMPANY_MOVES)) assert.ok(names.includes(target));
  });

  test("Jev routing for the draft offers the six beats plus unrelated", () => {
    const routing = beatRouting(V2_BEATS);
    assert.deepEqual(Object.keys(routing.criteria), [
      "agentic_dev", "cloud_hosting", "compute", "models_labs", "enterprise_agents", "physical_ai", "unrelated",
    ]);
    assert.equal(routing.keyToName.get("cloud_hosting"), "Cloud & Hosting");
  });
});
