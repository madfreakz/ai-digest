// Six-beat taxonomy for Digest v2 (plan sections 2b-2c). DRAFT: nothing in
// production imports this yet. The swap (2b) happens only after the harvest
// cutover, measured against the Phase 0 baseline. At that point BEATS in
// lib/beats.ts takes V2_BEATS, BEAT_RSS_FEEDS takes the verified feeds, and the
// harvest takes V2_HARVEST_QUERIES.
//
// The descriptions matter: the harvest classifier (Jev) routes on them. Each
// names its edge cases so neighbouring beats don't blur (hosting vs compute,
// coding agents vs enterprise agents).

import type { BeatSpec } from "./beats";

export const V2_BEATS = [
  {
    name: "Agentic Dev", slug: "agentic-dev", color: "#9a3412", order: 0, cronHourUtc: 13,
    description:
      "AI coding agents and AI app builders and the developer tools around them: GitHub Copilot, Claude Code, Codex, " +
      "Cursor, Cognition and Devin, Windsurf, Factory, Lovable, Replit, Bolt, v0, Base44. Their launches, pricing, " +
      "funding, deploy and publish features, and agent protocols such as MCP",
  },
  {
    name: "Cloud & Hosting", slug: "cloud-hosting", color: "#0369a1", order: 1, cronHourUtc: 12,
    description:
      "Where AI apps and agents run: hyperscaler and developer clouds (Azure, AWS, Google Cloud, Vercel, Cloudflare, " +
      "Netlify), app hosting and deploy targets, agent sandboxes and runtimes, managed databases and the data layer " +
      "(Supabase, Neon, Postgres), agent platforms (Foundry, Bedrock AgentCore, Vertex), inference APIs, and cloud marketplaces",
  },
  {
    name: "Compute", slug: "compute", color: "#374151", order: 2, cronHourUtc: 9,
    description:
      "Chips, GPUs and custom AI silicon, neoclouds and GPU capacity providers, data center construction, power and " +
      "financing, and compute capacity deals between AI labs and chip or cloud providers",
  },
  {
    name: "Models & Labs", slug: "models-labs", color: "#6d28d9", order: 3, cronHourUtc: 10,
    description:
      "Frontier and open AI models and the labs that build them (OpenAI, Anthropic, Google DeepMind, Meta, xAI, " +
      "Mistral and others): model releases, research, pricing, safety, leadership, and lab funding or distribution deals",
  },
  {
    name: "Enterprise Agents", slug: "enterprise-agents", color: "#065f46", order: 4, cronHourUtc: 11,
    description:
      "AI agents and AI applications inside companies: Microsoft 365 Copilot, Microsoft IQ, Agent 365, Salesforce " +
      "Agentforce, ServiceNow and similar platforms, agent identity and governance, and vertical AI apps built for a " +
      "specific industry or job function",
  },
  {
    name: "Physical AI", slug: "physical-ai", color: "#1B3A6B", order: 5, cronHourUtc: 8,
    description:
      "Robotics, humanoids, autonomous vehicles and machines, embodied AI, and the models and hardware behind them",
  },
] as const satisfies readonly BeatSpec[];

export type V2Beat = (typeof V2_BEATS)[number]["name"];

/** Old beat name -> new beat, for archive rendering and discovered-company remapping. */
export const LEGACY_BEAT_MAP: Record<string, V2Beat> = {
  "Vertical AI": "Enterprise Agents",
  "AI Infrastructure": "Cloud & Hosting",
  "AI Labs": "Models & Labs",
  "Physical AI": "Physical AI",
};

// Two layer queries per beat, plus the broad TechCrunch, VC and watchlist
// queries the harvest already runs (lib/exa.ts).
export const V2_HARVEST_QUERIES: Record<V2Beat, string[]> = {
  "Agentic Dev": [
    "AI coding agents and AI app builders launching features, changing pricing, or raising capital",
    "AI app builders and coding agents changing where generated apps are deployed or hosted",
  ],
  "Cloud & Hosting": [
    "cloud platforms launching AI agent runtimes, sandboxes, or hosting for AI-built applications",
    "managed databases and developer platforms partnering with AI app builders or hyperscalers",
  ],
  "Compute": [
    "AI chips, GPU capacity, and data center deals between AI labs, hyperscalers, and neoclouds",
    "neocloud and AI data center financing, power, and construction milestones",
  ],
  "Models & Labs": [
    "frontier and open-weight AI model releases, pricing changes, and research breakthroughs",
    "AI lab funding, valuations, leadership moves, and distribution deals with cloud providers",
  ],
  "Enterprise Agents": [
    "enterprise AI agent platforms and copilots signing customers or launching governance features",
    "vertical AI applications winning enterprise customers or reaching revenue milestones",
  ],
  "Physical AI": [
    "humanoid and embodied robotics companies announcing deployments, partnerships, or funding",
    "autonomous vehicles and robotics platforms reaching commercial milestones",
  ],
};

export interface FeedCandidate {
  beat: V2Beat;
  name: string;
  urls: string[]; // tried in order; scripts/check-feeds.ts keeps the first that parses
}

// Candidates only. scripts/check-feeds.ts verifies each before it is used.
export const V2_FEED_CANDIDATES: FeedCandidate[] = [
  { beat: "Agentic Dev", name: "GitHub blog", urls: ["https://github.blog/feed/"] },
  { beat: "Agentic Dev", name: "GitHub changelog", urls: ["https://github.blog/changelog/feed/"] },
  { beat: "Agentic Dev", name: "Cursor changelog", urls: ["https://cursor.com/changelog/rss.xml", "https://www.cursor.com/changelog/rss.xml", "https://cursor.com/rss.xml"] },
  { beat: "Agentic Dev", name: "Replit blog", urls: ["https://blog.replit.com/feed.xml", "https://blog.replit.com/rss", "https://replit.com/blog/rss.xml"] },
  { beat: "Agentic Dev", name: "Lovable blog", urls: ["https://lovable.dev/blog/rss.xml", "https://lovable.dev/rss.xml", "https://lovable.dev/feed.xml"] },
  { beat: "Agentic Dev", name: "Simon Willison", urls: ["https://simonwillison.net/atom/everything/"] },
  { beat: "Agentic Dev", name: "Latent Space", urls: ["https://www.latent.space/feed"] },
  { beat: "Agentic Dev", name: "Pragmatic Engineer", urls: ["https://newsletter.pragmaticengineer.com/feed"] },
  { beat: "Cloud & Hosting", name: "Azure blog", urls: ["https://azure.microsoft.com/en-us/blog/feed/", "https://azure.microsoft.com/en-us/blog/feed"] },
  { beat: "Cloud & Hosting", name: "Azure Updates", urls: ["https://www.microsoft.com/releasecommunications/api/v2/azure/rss", "https://azurecomcdn.azureedge.net/en-us/updates/feed/"] },
  { beat: "Cloud & Hosting", name: "Microsoft DevBlogs (Foundry)", urls: ["https://devblogs.microsoft.com/foundry/feed/", "https://devblogs.microsoft.com/azure-sdk/feed/"] },
  { beat: "Cloud & Hosting", name: "AWS News blog", urls: ["https://aws.amazon.com/blogs/aws/feed/"] },
  { beat: "Cloud & Hosting", name: "Google Cloud blog", urls: ["https://cloud.google.com/blog/rss/", "https://cloudblog.withgoogle.com/rss/"] },
  { beat: "Cloud & Hosting", name: "Vercel", urls: ["https://vercel.com/atom"] },
  { beat: "Cloud & Hosting", name: "Cloudflare (AI)", urls: ["https://blog.cloudflare.com/tag/ai/rss/"] },
  { beat: "Cloud & Hosting", name: "Supabase blog", urls: ["https://supabase.com/rss.xml", "https://supabase.com/blog/rss.xml"] },
  { beat: "Compute", name: "NVIDIA blog", urls: ["https://blogs.nvidia.com/feed/"] },
  { beat: "Compute", name: "The Next Platform", urls: ["https://www.nextplatform.com/feed/"] },
  { beat: "Compute", name: "Data Center Dynamics", urls: ["https://www.datacenterdynamics.com/en/rss/"] },
  { beat: "Compute", name: "SemiAnalysis", urls: ["https://newsletter.semianalysis.com/feed", "https://semianalysis.com/feed/"] },
  { beat: "Models & Labs", name: "OpenAI", urls: ["https://openai.com/news/rss.xml"] },
  { beat: "Models & Labs", name: "Google DeepMind", urls: ["https://deepmind.google/blog/rss.xml"] },
  { beat: "Models & Labs", name: "Google AI", urls: ["https://blog.google/technology/ai/rss/"] },
  { beat: "Models & Labs", name: "Hugging Face", urls: ["https://huggingface.co/blog/feed.xml"] },
  { beat: "Models & Labs", name: "The Decoder", urls: ["https://the-decoder.com/feed/"] },
  { beat: "Enterprise Agents", name: "Microsoft 365 blog", urls: ["https://www.microsoft.com/en-us/microsoft-365/blog/feed/"] },
  { beat: "Enterprise Agents", name: "Official Microsoft Blog", urls: ["https://blogs.microsoft.com/feed/"] },
  { beat: "Enterprise Agents", name: "TechCrunch AI", urls: ["https://techcrunch.com/category/artificial-intelligence/feed/"] },
  { beat: "Enterprise Agents", name: "Sequoia", urls: ["https://www.sequoiacap.com/feed/"] },
  { beat: "Enterprise Agents", name: "Greylock", urls: ["https://greylock.com/feed/"] },
  { beat: "Enterprise Agents", name: "Stratechery", urls: ["https://stratechery.com/feed/"] },
  { beat: "Physical AI", name: "The Robot Report", urls: ["https://www.therobotreport.com/feed/"] },
  { beat: "Physical AI", name: "IEEE Spectrum robotics", urls: ["https://spectrum.ieee.org/feeds/topic/robotics.rss"] },
  { beat: "Physical AI", name: "Waymo", urls: ["https://waymo.com/blog/rss.xml"] },
];

// Companies for 2d. Additions are tracked at the swap; moves re-home companies
// that today sit in the old beats. Checked against /api/admin/discovered-companies
// on 2026-12-07: Nebius (3 sightings), Ora (5) and E2B (1) already recur;
// GitHub, Supabase, Daytona, Base44 and Netlify have not surfaced yet, because
// no current query or feed covers them. Lambda and Crusoe are already tracked.
export const V2_COMPANY_ADDITIONS: Array<{ name: string; domain: string; beat: V2Beat; tier: 1 | 2 | 3 }> = [
  { name: "GitHub", domain: "github.com", beat: "Agentic Dev", tier: 1 },
  { name: "Base44", domain: "base44.com", beat: "Agentic Dev", tier: 2 },
  { name: "Superblocks", domain: "superblocks.com", beat: "Agentic Dev", tier: 3 },
  { name: "Retool", domain: "retool.com", beat: "Agentic Dev", tier: 2 },
  { name: "Supabase", domain: "supabase.com", beat: "Cloud & Hosting", tier: 1 },
  { name: "Databricks", domain: "databricks.com", beat: "Cloud & Hosting", tier: 1 },
  { name: "E2B", domain: "e2b.dev", beat: "Cloud & Hosting", tier: 2 },
  { name: "Daytona", domain: "daytona.io", beat: "Cloud & Hosting", tier: 2 },
  { name: "Netlify", domain: "netlify.com", beat: "Cloud & Hosting", tier: 2 },
  { name: "Railway", domain: "railway.com", beat: "Cloud & Hosting", tier: 3 },
  { name: "Render", domain: "render.com", beat: "Cloud & Hosting", tier: 3 },
  { name: "Fly.io", domain: "fly.io", beat: "Cloud & Hosting", tier: 3 },
  { name: "Ora", domain: "ora.ai", beat: "Cloud & Hosting", tier: 3 },
  { name: "Nebius", domain: "nebius.com", beat: "Compute", tier: 1 },
];

export const V2_COMPANY_MOVES: Record<string, V2Beat> = {
  Microsoft: "Cloud & Hosting",
  Amazon: "Cloud & Hosting",
  Vercel: "Cloud & Hosting",
  Modal: "Cloud & Hosting",
  Kernel: "Cloud & Hosting",
  CoreWeave: "Compute",
  Lambda: "Compute",
  Crusoe: "Compute",
  Cursor: "Agentic Dev",
  Windsurf: "Agentic Dev",
  Cognition: "Agentic Dev",
  Factory: "Agentic Dev",
  Lovable: "Agentic Dev",
  Replit: "Agentic Dev",
  "Bolt.new": "Agentic Dev",
  // Every other Vertical AI company moves to Enterprise Agents and every other
  // AI Infrastructure company to Cloud & Hosting or Compute by what it sells;
  // that pass happens at the swap, with the full list in front of us.
};

// Feeds dropped from the v2 set: Boston Dynamics' feed returned 0 items in
// the 2026-12-07 check (also dead in today's Physical AI feeds).
export const V2_DROPPED_FEEDS = ["https://bostondynamics.com/feed/"];
