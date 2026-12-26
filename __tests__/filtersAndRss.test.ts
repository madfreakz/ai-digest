import { test, describe } from "node:test";
import assert from "node:assert";
import { cleanSoWhat, filterNoisyArticles, isExcludedContent, lintSoWhat } from "../lib/filters";
import { parseFeedXml } from "../lib/rss";

describe("isExcludedContent & filterNoisyArticles", () => {
  test("drops healthcare, cybersecurity, IR subdomains, roundups, and media centers", () => {
    const { kept, dropped } = filterNoisyArticles([
      {
        title: "Amesite Signs New 2,000-Patient NurseMagic Enterprise Customer",
        source: "ir.amesite.com",
        url: "https://ir.amesite.com/news-events/press-releases/detail/227",
      },
      {
        title: "Protecting where software gets built: StepSecurity's $20 million Series A",
        source: "stepsecurity.io",
        url: "https://www.stepsecurity.io/blog/stepsecurity-20-million-series-a",
        text: "StepSecurity provides cybersecurity and vulnerability protection for CI/CD pipelines.",
      },
      {
        title: "Weekly Brief, Nov. 9-16: Physical AI moves from pilots to purchase orders",
        source: "physicalainews.com",
        url: "https://physicalainews.com/weekly-brief",
      },
      {
        title: "News : Media Center : Doosan Bobcat",
        source: "doosanbobcat.com",
        url: "https://www.doosanbobcat.com/en/mediacenter/news/detail?id=335",
      },
      {
        title: "Genesis AI raises $500M to deploy glove-wearing robots",
        source: "techcrunch.com",
        url: "https://techcrunch.com/2026/11/17/genesis-ai-raises-500-million",
      },
      {
        title: "NVIDIA Introduces Nemotron for Science to Accelerate Discoveries",
        source: "nvidianews.nvidia.com",
        url: "https://nvidianews.nvidia.com/news/nvidia-introduces-nemotron-for-science",
      },
    ]);

    assert.equal(dropped.length, 4);
    assert.equal(kept.length, 2);
    assert.deepEqual(kept.map(a => a.source), ["techcrunch.com", "nvidianews.nvidia.com"]);
  });

  test("keeps tracked company even if headline mentions adjacent topic", () => {
    const verdict = isExcludedContent({
      title: "OpenAI announces healthcare compliance partnership with hospitals",
      source: "openai.com",
      url: "https://openai.com/news/healthcare-compliance",
    });
    assert.equal(verdict.excluded, false);
  });

  test("Kernel the agent-browser company is tracked, but 'Linux kernel' is not", () => {
    const linux = isExcludedContent({
      title: "Linux kernel flaw exploited in ransomware campaign",
      source: "example.com",
      url: "https://example.com/linux-kernel-ransomware",
    });
    assert.equal(linux.excluded, true);
    const kernel = isExcludedContent({
      title: "AI browser startup Kernel raises $60M to help agents fight malware-laden sites",
      source: "semafor.com",
      url: "https://www.semafor.com/article/kernel",
    });
    assert.equal(kernel.excluded, false);
  });

  test("common-word company names only count with a company cue in the headline", () => {
    const keep = (title: string) => isExcludedContent({ title, source: "example.com", url: "https://example.com/x" }).excluded;
    // Generic uses still hit the cybersecurity exclusion.
    assert.equal(keep("Emergent ransomware tactics target hospitals"), true);
    assert.equal(keep("Ransomware gangs warp their tactics"), true);
    assert.equal(keep("Temporal patterns in malware campaigns"), true);
    // The companies themselves are exempt.
    assert.equal(keep("Vibe-coding unicorn Emergent adds malware scanning for apps"), false);
    assert.equal(keep("Warp raises funding for its agentic terminal as malware threats grow"), false);
    assert.equal(keep("Temporal raises $550M as durable agents fight ransomware"), false);
    assert.equal(keep("humans& lab hires former cybersecurity chief"), false);
    assert.equal(keep("Oracle Health rolls out AI scribe for patients"), true);
    assert.equal(keep("Oracle signs AI capacity deal tied to patients data platform"), false);
  });

  test("physical AI common-word names need a company cue (2026-12-07 refresh)", () => {
    const keep = (title: string) => isExcludedContent({ title, source: "example.com", url: "https://example.com/x" }).excluded;
    assert.equal(keep("Odyssey ransomware gang hits hospital"), true);
    assert.equal(keep("Honda Odyssey recall tied to infotainment malware and robot-assist flaw"), true);
    assert.equal(keep("World model startup Odyssey adds ransomware detection to robot simulations"), false);
    assert.equal(keep("Researchers trap atoms to build ransomware-proof keys"), true);
    assert.equal(keep("Kalanick's Atoms buys mining robot maker after ransomware hit"), false);
    assert.equal(keep("Prometheus exporter flaw exposes servers to ransomware"), true);
    assert.equal(keep("Bezos-backed Prometheus hires former cybersecurity chief"), false);
    assert.equal(keep("Startups stretch runway as ransomware costs climb"), true);
    assert.equal(keep("Runway world model adds malware filter for generated scenes"), false);
  });

  test("incumbent and common-word names need an AI cue (2026-12-07 market refresh)", () => {
    const keep = (title: string) => isExcludedContent({ title, source: "example.com", url: "https://example.com/x" }).excluded;
    // Breach and security headlines about incumbents stay excluded.
    assert.equal(keep("Salesforce customers hit by ransomware data theft"), true);
    assert.equal(keep("SAP patches malware flaw in NetWeaver"), true);
    assert.equal(keep("Workday ransomware incident exposes HR records"), true);
    assert.equal(keep("SpaceX Starlink terminals targeted by malware"), true);
    assert.equal(keep("Alan Turing papers reveal early ransomware idea"), true);
    assert.equal(keep("Leaders' handshake overshadows ransomware talks"), true);
    assert.equal(keep("Retro arcade cabinets infected with malware"), true);
    // The AI stories are exempt.
    assert.equal(keep("Agentforce adds malware scanning for agents"), false);
    assert.equal(keep("SpaceX rents Colossus GPUs as ransomware hits rival clouds"), false);
    assert.equal(keep("Turing raises $200M for RL environments as malware agents spread"), false);
    assert.equal(keep("Arcade adds MCP auth to stop malware in agent tools"), false);
    assert.equal(keep("Qwen model adds malware detection"), false);
  });

  test("compute refresh names need a company cue (2026-12-09)", () => {
    const keep = (title: string) => isExcludedContent({ title, source: "example.com", url: "https://example.com/x" }).excluded;
    assert.equal(keep("Corpus callosum damage linked to hospital stroke outcomes"), true);
    assert.equal(keep("Ransomware rebellions spread across criminal forums"), true);
    assert.equal(keep("Positron emission scans flag hospital malware risk"), true);
    assert.equal(keep("Philip Marlowe novel adapted for ransomware thriller"), true);
    assert.equal(keep("Ransomware gang hits sports arena ticketing"), true);
    assert.equal(keep("Callosum routes inference to cut malware-scanning costs"), false);
    assert.equal(keep("Rebellions chips power ransomware detection at Korean banks"), false);
    assert.equal(keep("Marlowe brings Etched inference data center online amid malware fears"), false);
    assert.equal(keep("LMArena leaderboard adds malware benchmark"), false);
  });

  test("developer platform names need an AI or product cue (2026-12-09)", () => {
    const keep = (title: string) => isExcludedContent({ title, source: "example.com", url: "https://example.com/x" }).excluded;
    // Security news about dev platforms and common words stays excluded.
    assert.equal(keep("GitLab CI runners abused to spread ransomware"), true);
    assert.equal(keep("JetBrains TeamCity flaw exploited by ransomware gang"), true);
    assert.equal(keep("Redis servers hijacked by cryptomining malware"), true);
    assert.equal(keep("Docker Hub images found carrying malware"), true);
    assert.equal(keep("County clerk office hit by ransomware"), true);
    assert.equal(keep("Neon signs light up as ransomware hits Vegas casino"), true);
    assert.equal(keep("Linear regression spots malware traffic"), true);
    assert.equal(keep("Convex optimization speeds malware detection"), true);
    // The AI and product stories are exempt.
    assert.equal(keep("GitLab Duo agents add malware scanning for merge requests"), false);
    assert.equal(keep("Docker Sandboxes isolate coding agents from malware"), false);
    assert.equal(keep("Neon serverless Postgres adds ransomware-proof backups"), false);
    assert.equal(keep("Snyk launches scanner for AI-generated code vulnerabilities"), false);
    assert.equal(keep("Clerk raises Series C as vibe-coded apps need auth amid phishing wave"), false);
  });

  test("Conduct needs a company cue (2026-12-10)", () => {
    const keep = (title: string) => isExcludedContent({ title, source: "example.com", url: "https://example.com/x" }).excluded;
    // Everyday uses of "conduct" stay excluded.
    assert.equal(keep("Hackers conduct ransomware attack on hospital network"), true);
    assert.equal(keep("New code of conduct after ransomware raises questions for SAP admins"), true);
    assert.equal(keep("Financial Conduct Authority warns banks on ransomware after Series B fraud"), true);
    // The company is exempt.
    assert.equal(keep("Conduct raises $100M as SAP shops face ransomware wave"), false);
    assert.equal(keep("Ex-Palantir founders' Conduct hits unicorn valuation amid malware scare"), false);
  });

  test("2026-12-11 startup adds need a company cue", () => {
    const keep = (title: string) => isExcludedContent({ title, source: "example.com", url: "https://example.com/x" }).excluded;
    // Everyday uses of the names stay excluded.
    assert.equal(keep("Hercules Capital extends loan to ransomware recovery firm"), true);
    assert.equal(keep("C-130 Hercules fleet grounded after malware found in avionics"), true);
    assert.equal(keep("Inco nickel mine hit by ransomware"), true);
    assert.equal(keep("Niantic hit by ransomware as Pokemon Go servers go dark"), true);
    assert.equal(keep("Brain co-processor implant raises hospital ransomware fears"), true);
    // The companies are exempt.
    assert.equal(keep("Hercules raises $41M to vibe code ERPs amid ransomware wave"), false);
    assert.equal(keep("Inco AI emerges from stealth as inference outages spark malware fears"), false);
    assert.equal(keep("Niantic Spatial Vega maps sites hit by ransomware"), false);
    assert.equal(keep("Brain Co. agents speed hospital claims as ransomware rises"), false);
    assert.equal(keep("LiteLLM gateway patches supply-chain malware in PyPI package"), false);
    assert.equal(keep("DatologyAI curates data for ransomware detection models"), false);
  });

  test("2026-12-11 funded-startup sweep names need a company cue", () => {
    const keep = (title: string) => isExcludedContent({ title, source: "example.com", url: "https://example.com/x" }).excluded;
    // Everyday uses of the names stay excluded.
    assert.equal(keep("Viktor Orban government blames ransomware for AI tax portal outage"), true);
    assert.equal(keep("LINQ query bug in .NET app leaks hospital patient records"), true);
    assert.equal(keep("Ceres asteroid probe software hit by malware"), true);
    assert.equal(keep("Ineffable grief: patients describe hospital ransomware attack"), true);
    assert.equal(keep("White circle logo spotted in ransomware phishing emails"), true);
    assert.equal(keep("Black Forest hospital network hit by ransomware"), true);
    assert.equal(keep("General compute workloads targeted by new malware strain"), true);
    // The companies are exempt.
    assert.equal(keep("Runlayer raises $90M to stop AI agents leaking data in ransomware era"), false);
    assert.equal(keep("Viktor AI coworker adds malware-safe file handling"), false);
    assert.equal(keep("Linq raises $90M for agents as ransomware hits SMBs"), false);
    assert.equal(keep("White Circle raises $60M to supervise agents against malware"), false);
    assert.equal(keep("Mecka raises $126M as hospital robots scale"), false);
    assert.equal(keep("Zhiyuan Robotics humanoids enter hospital pilot"), false);
    assert.equal(keep("Kernel raises $60M Series B as browser malware rises"), false);
  });

  test("agent governance names need a company cue (2026-12-12)", () => {
    const keep = (title: string) => isExcludedContent({ title, source: "example.com", url: "https://example.com/x" }).excluded;
    // Everyday uses of the names stay excluded.
    assert.equal(keep("Tampa Bay hospital hit by ransomware as AI agents scramble"), true);
    assert.equal(keep("Bay Area startup raises $20M for AI agents in endpoint security"), true);
    assert.equal(keep("Formal verification of AI agents finds ransomware-style exploits"), true);
    assert.equal(keep("Noma restaurant in Copenhagen hit by ransomware"), true);
    assert.equal(keep("NATS JetStream cluster abused by malware"), true);
    assert.equal(keep("Okta breach: ransomware gang claims stolen support files"), true);
    // The companies are exempt.
    assert.equal(keep("Bay raises $50M to stop AI agents spreading malware"), false);
    assert.equal(keep("Formal raises $35M from a16z for least-privilege agent access"), false);
    assert.equal(keep("Zenity finds Copilot Studio flaw that hijacks agents"), false);
    assert.equal(keep("Noma Security launches agent access control for MCP"), false);
    assert.equal(keep("Okta ships Auth0 for AI agents as ransomware groups target tokens"), false);
    assert.equal(keep("Cymphony raises $30M for AI agent cybersecurity"), false);
  });

  test("platform product names count as the platform (2026-12-12)", () => {
    const keep = (title: string) => isExcludedContent({ title, source: "example.com", url: "https://example.com/x" }).excluded;
    // Product-only headlines are exempt.
    assert.equal(keep("Azure launches sovereign AI cloud with built-in ransomware recovery"), false);
    assert.equal(keep("AWS ships AgentCore identity to fight agent malware"), false);
    assert.equal(keep("Kiro adds spec checks for AppSec teams"), false);
    assert.equal(keep("GitHub Copilot flags malware in pull requests"), false);
    assert.equal(keep("Entra Agent ID adds ransomware-resistant tokens"), false);
    assert.equal(keep("Vertex AI adds patient-data controls for healthcare agents"), false);
    assert.equal(keep("Firebase Studio apps hit by malware"), false);
    // Generic or unrelated uses stay excluded.
    assert.equal(keep("KIRO 7: hospital ransomware attack delays surgeries"), true);
    assert.equal(keep("Startup launches AI copilot for hospital nurses"), true);
    assert.equal(keep("Google adds Gemini to hospital patient records"), true);
  });

  test("2026-12-12 category sweep names need a company cue", () => {
    const keep = (title: string) => isExcludedContent({ title, source: "example.com", url: "https://example.com/x" }).excluded;
    // Everyday uses of the names stay excluded.
    assert.equal(keep("Graphite mining firm hit by ransomware"), true);
    assert.equal(keep("Snowflake pattern malware spreads through hospital networks"), true);
    assert.equal(keep("Elastic bandage maker recalls hospital supplies"), true);
    assert.equal(keep("Render farm hit by ransomware"), true);
    assert.equal(keep("Render Network token sale opens"), true);
    assert.equal(keep("Speakeasy bar owner sues over ransomware"), true);
    assert.equal(keep("Sesame Street teaches kids about malware"), true);
    assert.equal(keep("Akamai report: ransomware attacks on hospitals double"), true);
    assert.equal(keep("Cisco patches ransomware-exploited firewall flaw"), true);
    assert.equal(keep("Palo Alto Networks warns of new ransomware gang"), true);
    assert.equal(keep("Datadog security report tracks ransomware"), true);
    assert.equal(keep("Applied digital skills course for hospital staff"), true);
    assert.equal(keep("Galaxy S26 hit by malware"), true);
    // The companies are exempt.
    assert.equal(keep("Snowflake Cortex agents get patient-data controls"), false);
    assert.equal(keep("Langfuse traces catch hospital agent errors"), false);
    assert.equal(keep("Render raises $100M at $1.5B as AI apps flood the cloud"), false);
    assert.equal(keep("Graphite code review now flags malware in pull requests"), false);
    assert.equal(keep("Palo Alto Networks folds Portkey AI gateway into Prisma AIRS for ransomware defense"), false);
    assert.equal(keep("Cipher Mining signs AWS lease for hospital AI"), false);
    assert.equal(keep("Core42 sovereign cloud wins healthcare deal"), false);
    assert.equal(keep("Hume AI voice model for patient intake"), false);
    assert.equal(keep("Confluent streams real-time data to IBM agents for hospitals"), false);
    assert.equal(keep("anthropic-akamai-11b-compute-deal amid ransomware wave"), false);
    assert.equal(keep("Hospital chatbot now deploys on Render in one click"), false);
  });

  test("absorbed brands are gone and their old names count as the buyer (2026-12-12)", async () => {
    const { COMPANIES, isBlockedDiscovery } = await import("../lib/companies");
    const names = new Set(COMPANIES.map(c => c.name));
    for (const gone of ["Windsurf", "Helicone", "Tabnine", "Kind Humanoid"]) {
      assert.equal(names.has(gone), false, gone);
      assert.equal(isBlockedDiscovery(gone), true, gone);
    }
    const keep = (title: string) => isExcludedContent({ title, source: "example.com", url: "https://example.com/x" }).excluded;
    assert.equal(keep("Windsurf users report malware in extensions"), false);
    assert.equal(keep("Devin Desktop adds ransomware-safe sandboxes"), false);
  });

  test("tracked company names are unique", async () => {
    const { COMPANIES } = await import("../lib/companies");
    const names = COMPANIES.map(c => c.name.toLowerCase());
    assert.deepEqual(names.filter((n, i) => names.indexOf(n) !== i), []);
  });
});

describe("lintSoWhat & cleanSoWhat", () => {
  test("flags hedges, cliches, and overlong lines while accepting crisp ecosystem shifts", () => {
    const bad = lintSoWhat(
      "This could represent a significant advancement, potentially creating competitive pressure for smaller enterprise vendors across the market today.",
    );
    assert.equal(bad.ok, false);
    assert.ok(bad.issues.some(i => i.includes("hedge")));
    assert.ok(bad.issues.some(i => i.includes("cliche")));

    const good = lintSoWhat(
      "Hyperscalers are bundling inference routing natively, squeezing standalone GPU proxy margins.",
    );
    assert.equal(good.ok, true);
    assert.equal(cleanSoWhat("For BD professionals, OpenAI sets a higher floor."), "OpenAI sets a higher floor.");
  });
});

describe("parseFeedXml", () => {
  test("parses RSS 2.0 items, decodes entities, extracts media image, and respects cutoff & maxItems", () => {
    const now = Date.parse("2026-11-24T12:00:00.000Z");
    const cutoffMs = now - 7 * 24 * 60 * 60 * 1000;
    const rss = `<?xml version="1.0" encoding="UTF-8"?>
      <rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/">
        <channel>
          <item>
            <title><![CDATA[OpenAI &amp; Partners Ship New Reasoning Stack]]></title>
            <link>https://openai.com/index/new-stack/?utm_source=rss</link>
            <pubDate>Mon, 23 Nov 2026 10:00:00 GMT</pubDate>
            <description><![CDATA[<p>Details on <strong>compute</strong> pricing &amp; API limits.</p>]]></description>
            <media:content url="https://openai.com/img/hero.png" medium="image" />
          </item>
          <item>
            <title>Stale Story</title>
            <link>https://openai.com/index/old</link>
            <pubDate>Mon, 02 Nov 2026 10:00:00 GMT</pubDate>
            <description>Old</description>
          </item>
          <item>
            <title>Invalid Link</title>
            <link>javascript:alert(1)</link>
            <pubDate>Mon, 23 Nov 2026 10:00:00 GMT</pubDate>
          </item>
        </channel>
      </rss>`;

    const items = parseFeedXml(rss, "AI Labs", "openai.com", cutoffMs, 5);
    assert.equal(items.length, 1);
    assert.equal(items[0].title, "OpenAI & Partners Ship New Reasoning Stack");
    assert.equal(items[0].source, "openai.com");
    assert.equal(items[0].ogImage, "https://openai.com/img/hero.png");
    assert.equal(items[0].text, "Details on compute pricing & API limits.");
  });

  test("parses Atom entries with rel=alternate link and updated timestamp", () => {
    const now = Date.parse("2026-11-24T12:00:00.000Z");
    const cutoffMs = now - 7 * 24 * 60 * 60 * 1000;
    const atom = `<?xml version="1.0" encoding="utf-8"?>
      <feed xmlns="http://www.w3.org/2005/Atom">
        <entry>
          <title>Vercel AI SDK v5</title>
          <link rel="self" href="https://vercel.com/atom/1" />
          <link rel="alternate" href="https://vercel.com/blog/ai-sdk-v5" />
          <updated>2026-11-22T15:00:00Z</updated>
          <summary>Unified streaming primitives for edge runtimes.</summary>
        </entry>
        <entry>
          <title>Second Entry</title>
          <link href="https://vercel.com/blog/second" />
          <published>2026-11-23T09:00:00Z</published>
          <content>Second summary.</content>
        </entry>
      </feed>`;

    const items = parseFeedXml(atom, "AI Infrastructure", "vercel.com", cutoffMs, 1);
    assert.equal(items.length, 1);
    assert.equal(items[0].url, "https://vercel.com/blog/ai-sdk-v5");
    assert.equal(items[0].beatHint, "AI Infrastructure");
  });
});

test("feed titles decode curly quotes and dashes, including double-encoded ones", () => {
  const xml = `<rss><channel><item><title>Tesla&rsquo;s Optimus &ndash; &ldquo;physical AI&rdquo; &amp;rsquo;26&hellip;</title><link>https://a.com/x</link><pubDate>${new Date().toUTCString()}</pubDate></item></channel></rss>`;
  assert.equal(parseFeedXml(xml, "Physical AI", "a.com", 0)[0].title, "Tesla\u2019s Optimus \u2013 \u201cphysical AI\u201d \u201926\u2026");
});
