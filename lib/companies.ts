import { kv } from "@vercel/kv";
import { KV_CONFIGURED, DISCOVERED_INDEX_KEY } from "./kv-config";

import type { Beat } from "./beats";
export type { Beat };

export type DealSignalType =
  | "funding_round"
  | "partnership_announced"
  | "customer_win"
  | "hiring_signal"
  | "positioning_shift"
  | "competitive_move"
  | "product_launch";

export type DealVector =
  | "potential_customer"
  | "strategic_partner"
  | "competitive_threat"
  | "technology_dependency"
  | "acquisition_target";

export interface TrackedCompany {
  name: string;
  beat: Beat;
  tier: 1 | 2 | 3;
  dealVector: DealVector[];
  vcBacked: string[];
  addedAt: string;
  domain?: string;
  // Headline match for names that are also common words ("Kernel" vs "Linux
  // kernel"). When set, lib/filters.ts uses it instead of \bName\b.
  titlePattern?: RegExp;
}

export interface DiscoveredCompany {
  name: string;
  domain: string;
  beat: Beat;
  firstSeen: string;
  lastSeen: string;
  count: number;
}

// Names Gemini keeps rediscovering that the user has explicitly dismissed.
// Filtered out of both the discoveredCompanies pipeline and tag matching.
export const DISCOVERY_BLOCKLIST = new Set<string>([
  "sigma computing",
  // Brands absorbed or shut (2026-12-12 audit); see the COMPANIES header.
  "windsurf",
  "helicone",
  "tabnine",
  "kind humanoid",
  "ona",
]);

export function isBlockedDiscovery(name: string): boolean {
  return DISCOVERY_BLOCKLIST.has(name.toLowerCase().trim());
}

// A discovered company's inferredDomain comes from Gemini and is sometimes a
// description ("their website") rather than a real domain. Cheap plausibility
// gate (host.tld shape, no spaces, sane length) used both at write time and by
// the discovered-stats readout to flag phantom-candidate discoveries.
export function isPlausibleDomain(d: string): boolean {
  if (!d) return false;
  const s = d.trim().toLowerCase();
  if (s.includes(" ") || s.length < 4 || s.length > 80) return false;
  return /^([a-z0-9-]+\.)+[a-z]{2,}$/.test(s);
}

// Domain aliases for companies that appear as article tags but may not be in the COMPANIES list,
// or whose names differ from their domain. Used by logo pre-caching and live Clearbit lookup.
export const DOMAIN_ALIASES: Record<string, string> = {
  "google": "google.com",
  "meta": "meta.com",
  "microsoft": "microsoft.com",
  "nvidia": "nvidia.com",
  "amazon": "amazon.com",
  "apple": "apple.com",
  "stability ai": "stability.ai",
  "hugging face": "huggingface.co",
  "databricks": "databricks.com",
  "scale ai": "scale.com",
  "inflection": "inflection.ai",
  "adept": "adept.ai",
  "character ai": "character.ai",
  "perplexity": "perplexity.ai",
  "runway": "runwayml.com",
  "midjourney": "midjourney.com",
  "ricursive intelligence": "ricursive.ai",
  "recursive superintelligence": "recursive.com",
  "sunday robotics": "sundayrobotics.com",
  "zipline": "flyzipline.com",
  "deep robotics": "deeprobotics.cn",
  "xpeng robotics": "xpeng.com",
  "may mobility": "maymobility.com",
  "locus robotics": "locusrobotics.com",
  "kind humanoid": "kindhumanoid.com",
  "etched": "etched.com",
  "parallel": "parallel.ai",
  "san francisco compute": "sfcompute.com",
  "fal": "fal.ai",
  "lancedb": "lancedb.com",
  "cleanlab": "cleanlab.ai",
  "twelve labs": "twelvelabs.io",
  "contextual ai": "contextual.ai",
  "goodfire": "goodfire.ai",
  "matter intelligence": "matterintelligence.com",
  "dust": "dust.tt",
  "gamma": "gamma.app",
  "profound": "profound.co",
  "factory": "factory.ai",
  "cline": "cline.bot",
  "11x": "11x.ai",
  "vapi": "vapi.ai",
  "kernel": "kernel.sh",
  "browserbase": "browserbase.com",
};

export const COMPANIES: TrackedCompany[] = [
  // Audit 2026-12-07 (all beats): dropped Moveworks (ServiceNow), Cognigy (NICE),
  // Aleph Alpha (merged into Cohere), Cleanlab (Handshake). Cut to tier 3: Weights &
  // Biases (CoreWeave), Windsurf (Cognition), Inflection AI (team went to Microsoft).
  // Reka moved to Physical AI (merged with Moonvalley, now builds world models).
  // Cursor and xAI now belong to SpaceX; both names stay tracked.
  // Rule (2026-12-12): track only brands that still operate. Remove a company that
  // shuts down or whose brand is folded into its buyer, put its old name in the
  // buyer's titlePattern if the buyer is tracked, and add it to DISCOVERY_BLOCKLIST.
  // Keep acquired companies that still run under their own brand.
  // Audit 2026-12-12: removed Windsurf (now Devin Desktop; alias on Cognition),
  // Helicone (Mintlify 3/2026, then sold on to Experiential Labs 12/2026, which is
  // migrating it onto its own gateway), Tabnine (Tricentis,
  // folded into its platform), Kind Humanoid (1X, 2025). Kept, still own brand:
  // Cursor and Graphite (SpaceX/Cursor), Hugging Face (NVIDIA, announced 9/2026),
  // OpenRouter (Stripe, announced 8/2026), Arize AI (Dynatrace), Kilo Code
  // (Anaconda), Forethought (Zendesk), Cresta (Salesforce, announced 11/2026),
  // Modular (Qualcomm), Replicate (Cloudflare), Weights & Biases (inside CoreWeave
  // Forge), World Labs (AMD; Marble ends 1/2027, Atlas continues), Langfuse
  // (ClickHouse). Licence-and-hire, company still operating: Groq, Poolside
  // (NVIDIA), Contextual AI, Hume AI (DeepMind). Deals that fell through: Manus
  // (Meta, unwound 4/2026), Anyscale (Nscale, ended 12/9). AI21 Labs now sells only
  // its Maestro agent platform.
  // Audit 2026-12-07: Covariant cut to tier 3 (founders and model license went to
  // Amazon in 2024); Sarcos dropped (renamed Palladyne AI, left robot hardware).
  // ── Physical AI — tier 1 ──────────────────────────────────────────────────
  { name: "Physical Intelligence", beat: "Physical AI", tier: 1, dealVector: ["strategic_partner", "technology_dependency"], vcBacked: ["Sequoia", "Lux Capital"],           addedAt: "2024-01-01", domain: "physicalintelligence.com" },
  { name: "Figure AI",             beat: "Physical AI", tier: 1, dealVector: ["strategic_partner", "potential_customer"],     vcBacked: ["Microsoft", "Bezos Expeditions"],  addedAt: "2024-01-01", domain: "figure.ai" },
  { name: "1X Technologies",       beat: "Physical AI", tier: 1, dealVector: ["strategic_partner", "potential_customer"],     vcBacked: ["OpenAI", "EQT Ventures"],          addedAt: "2024-01-01", domain: "1xtechnologies.com" },
  { name: "Boston Dynamics",       beat: "Physical AI", tier: 1, dealVector: ["potential_customer", "competitive_threat"],    vcBacked: ["Hyundai"],                         addedAt: "2024-01-01", domain: "bostondynamics.com" },
  { name: "Agility Robotics",      beat: "Physical AI", tier: 1, dealVector: ["strategic_partner", "potential_customer"],     vcBacked: ["Amazon", "DCVC"],                  addedAt: "2024-01-01", domain: "agilityrobotics.com" },
  { name: "Tesla",                 beat: "Physical AI", tier: 1, dealVector: ["competitive_threat", "potential_customer"],    vcBacked: [],                                  addedAt: "2024-01-01", domain: "tesla.com" },
  { name: "Apptronik",             beat: "Physical AI", tier: 1, dealVector: ["strategic_partner", "potential_customer"],     vcBacked: ["Google"],                          addedAt: "2024-01-01", domain: "apptronik.com" },
  { name: "Unitree",               beat: "Physical AI", tier: 1, dealVector: ["competitive_threat", "potential_customer"],    vcBacked: [],                                  addedAt: "2024-01-01", domain: "unitree.com" },
  { name: "Sanctuary AI",          beat: "Physical AI", tier: 1, dealVector: ["strategic_partner", "potential_customer"],     vcBacked: ["SoftBank"],                        addedAt: "2024-01-01", domain: "sanctuaryai.com" },
  { name: "Covariant",             beat: "Physical AI", tier: 3, dealVector: ["technology_dependency", "strategic_partner"],  vcBacked: ["Bessemer", "Radical Ventures"],    addedAt: "2024-01-01", domain: "covariant.ai" },
  { name: "Genesis AI",            beat: "Physical AI", tier: 1, dealVector: ["strategic_partner", "potential_customer"],     vcBacked: ["Eclipse Ventures", "Khosla Ventures"], addedAt: "2024-01-01", domain: "genesis.ai" },
  { name: "Mind Robotics",         beat: "Physical AI", tier: 1, dealVector: ["strategic_partner", "potential_customer"],     vcBacked: ["Andreessen Horowitz", "Accel"],    addedAt: "2024-01-01", domain: "mindrobotics.com" },
  { name: "Bedrock Robotics",      beat: "Physical AI", tier: 1, dealVector: ["strategic_partner", "potential_customer"],     vcBacked: ["Eclipse Ventures"],                addedAt: "2024-01-01", domain: "bedrockrobotics.com" },
  { name: "Generalist AI",         beat: "Physical AI", tier: 1, dealVector: ["strategic_partner", "potential_customer"],     vcBacked: [],                                  addedAt: "2024-01-01", domain: "generalistai.com" },
  { name: "Skild AI",              beat: "Physical AI", tier: 1, dealVector: ["strategic_partner", "potential_customer"],     vcBacked: ["SoftBank", "NVIDIA"],              addedAt: "2024-01-01", domain: "skild.ai" },
  { name: "Intrinsic",             beat: "Physical AI", tier: 1, dealVector: ["technology_dependency", "strategic_partner"],  vcBacked: ["Google"],                          addedAt: "2024-01-01", domain: "intrinsic.ai" },
  { name: "Waymo",                 beat: "Physical AI", tier: 1, dealVector: ["competitive_threat", "strategic_partner"],     vcBacked: ["Alphabet"],                        addedAt: "2026-05-18", domain: "waymo.com" },
  { name: "Wayve",                 beat: "Physical AI", tier: 1, dealVector: ["technology_dependency", "strategic_partner"],  vcBacked: ["Eclipse Ventures", "NVIDIA"],      addedAt: "2026-05-18", domain: "wayve.ai" },
  { name: "Applied Intuition",     beat: "Physical AI", tier: 1, dealVector: ["technology_dependency", "strategic_partner"],  vcBacked: ["Lux Capital"],                     addedAt: "2026-05-18", domain: "appliedintuition.com" },
  { name: "Waabi",                 beat: "Physical AI", tier: 1, dealVector: ["strategic_partner", "potential_customer"],     vcBacked: ["Radical Ventures"],                addedAt: "2026-05-18", domain: "waabi.ai" },
  { name: "Aurora Innovation",     beat: "Physical AI", tier: 1, dealVector: ["strategic_partner", "potential_customer"],     vcBacked: ["Sequoia"],                         addedAt: "2026-05-18", domain: "aurora.tech" },
  { name: "Pony.ai",               beat: "Physical AI", tier: 1, dealVector: ["strategic_partner", "potential_customer"],     vcBacked: ["SoftBank", "Toyota"],              addedAt: "2026-05-18", domain: "pony.ai" },
  { name: "WeRide",                beat: "Physical AI", tier: 1, dealVector: ["strategic_partner", "potential_customer"],     vcBacked: ["NVIDIA", "Bosch"],                 addedAt: "2026-05-18", domain: "weride.ai" },
  { name: "World Labs",            beat: "Physical AI", tier: 1, dealVector: ["technology_dependency", "strategic_partner"],  vcBacked: ["a16z", "Sequoia"],                 addedAt: "2026-05-18", domain: "worldlabs.ai" },
  // Physical AI — tier 2–3
  { name: "Flexiv",            beat: "Physical AI", tier: 2, dealVector: ["strategic_partner", "potential_customer"],     vcBacked: [],                    addedAt: "2024-01-01" },
  { name: "Fourier Intelligence", beat: "Physical AI", tier: 2, dealVector: ["competitive_threat", "potential_customer"], vcBacked: [],                    addedAt: "2024-01-01" },
  { name: "Machina Labs",      beat: "Physical AI", tier: 2, dealVector: ["potential_customer", "strategic_partner"],     vcBacked: [],                    addedAt: "2024-01-01" },
  { name: "Bright Machines",   beat: "Physical AI", tier: 2, dealVector: ["potential_customer"],                         vcBacked: [],                    addedAt: "2024-01-01" },
  { name: "Symbotic",          beat: "Physical AI", tier: 2, dealVector: ["potential_customer", "competitive_threat"],   vcBacked: [],                    addedAt: "2024-01-01" },
  { name: "Nuro",              beat: "Physical AI", tier: 2, dealVector: ["potential_customer", "strategic_partner"],    vcBacked: ["GV", "NVIDIA"],      addedAt: "2026-05-18", domain: "nuro.ai" },
  { name: "Foxglove",          beat: "Physical AI", tier: 2, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: ["Eclipse Ventures"],  addedAt: "2026-05-18", domain: "foxglove.dev" },
  // Physical AI — new additions (2026-05-21)
  { name: "Sunday Robotics",  beat: "Physical AI", tier: 1, dealVector: ["strategic_partner", "potential_customer"],     vcBacked: [],                    addedAt: "2026-05-21", domain: "sundayrobotics.com" },
  { name: "Zipline",          beat: "Physical AI", tier: 1, dealVector: ["strategic_partner", "potential_customer"],     vcBacked: [],                    addedAt: "2026-05-21", domain: "flyzipline.com" },
  { name: "DEEP Robotics",    beat: "Physical AI", tier: 2, dealVector: ["strategic_partner", "potential_customer"],     vcBacked: [],                    addedAt: "2026-05-21", domain: "deeprobotics.cn" },
  { name: "XPENG Robotics",   beat: "Physical AI", tier: 2, dealVector: ["competitive_threat", "potential_customer"],   vcBacked: [],                    addedAt: "2026-05-21", domain: "xpeng.com" },
  { name: "May Mobility",     beat: "Physical AI", tier: 2, dealVector: ["strategic_partner", "potential_customer"],     vcBacked: [],                    addedAt: "2026-05-21", domain: "maymobility.com" },
  { name: "Locus Robotics",   beat: "Physical AI", tier: 2, dealVector: ["strategic_partner", "potential_customer"],     vcBacked: [],                    addedAt: "2026-05-21", domain: "locusrobotics.com" },
  { name: "HyperShell",       beat: "Physical AI", tier: 3, dealVector: ["strategic_partner"],                           vcBacked: [],                    addedAt: "2026-05-21" },
  { name: "NanoClaw",         beat: "Physical AI", tier: 3, dealVector: ["strategic_partner"],                           vcBacked: [],                    addedAt: "2026-05-21" },

  // ── AI Infrastructure — tier 1 ────────────────────────────────────────────
  { name: "Exa",               beat: "AI Infrastructure", tier: 1, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: ["Lightspeed"],                        addedAt: "2024-01-01", domain: "exa.ai" },
  { name: "Anyscale",          beat: "AI Infrastructure", tier: 1, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: ["a16z", "NEA"],                       addedAt: "2024-01-01", domain: "anyscale.com" },
  { name: "Modal",             beat: "AI Infrastructure", tier: 1, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: ["Redpoint"],                          addedAt: "2024-01-01", domain: "modal.com" },
  { name: "Replicate",         beat: "AI Infrastructure", tier: 1, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: ["a16z"],                              addedAt: "2024-01-01", domain: "replicate.com" },
  { name: "Together AI",       beat: "AI Infrastructure", tier: 1, dealVector: ["technology_dependency", "competitive_threat"], vcBacked: ["Salesforce Ventures"],              addedAt: "2024-01-01", domain: "together.ai" },
  { name: "Weights & Biases",  beat: "AI Infrastructure", tier: 3, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: ["GV", "Insight Partners"],            addedAt: "2024-01-01", domain: "wandb.com" },
  { name: "LangChain",         beat: "AI Infrastructure", tier: 1, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: ["Sequoia"],                           addedAt: "2024-01-01", domain: "langchain.com" },
  { name: "Weaviate",          beat: "AI Infrastructure", tier: 1, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: ["Index Ventures"],                    addedAt: "2024-01-01", domain: "weaviate.io" },
  { name: "Pinecone",          beat: "AI Infrastructure", tier: 1, dealVector: ["technology_dependency", "competitive_threat"], vcBacked: ["Andreessen Horowitz"],              addedAt: "2024-01-01", domain: "pinecone.io" },
  { name: "Firecrawl",         beat: "AI Infrastructure", tier: 1, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: [],                                    addedAt: "2024-01-01", domain: "firecrawl.dev" },
  { name: "OpenRouter",        beat: "AI Infrastructure", tier: 1, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: ["a16z", "Menlo Ventures"],            addedAt: "2024-01-01", domain: "openrouter.ai" },
  { name: "CoreWeave",         beat: "AI Infrastructure", tier: 1, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: ["NVIDIA"],                            addedAt: "2026-05-18", domain: "coreweave.com" },
  { name: "Groq",              beat: "AI Infrastructure", tier: 1, dealVector: ["technology_dependency", "competitive_threat"], vcBacked: ["a16z"],                             addedAt: "2026-05-18", domain: "groq.com" },
  { name: "Cerebras",          beat: "AI Infrastructure", tier: 1, dealVector: ["technology_dependency", "competitive_threat"], vcBacked: ["Benchmark"],                        addedAt: "2026-05-18", domain: "cerebras.net" },
  { name: "Fireworks AI",      beat: "AI Infrastructure", tier: 1, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: ["Benchmark"],                         addedAt: "2026-05-18", domain: "fireworks.ai" },
  { name: "Lambda",            beat: "AI Infrastructure", tier: 1, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: ["Andreessen Horowitz"],               addedAt: "2026-05-18", domain: "lambdalabs.com" },
  { name: "Crusoe",            beat: "AI Infrastructure", tier: 1, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: ["Radical Ventures"],                  addedAt: "2026-05-18", domain: "crusoe.ai" },
  { name: "Hugging Face",      beat: "AI Infrastructure", tier: 1, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: ["Lux Capital", "Salesforce Ventures"], addedAt: "2026-05-18", domain: "huggingface.co" },
  { name: "Baseten",           beat: "AI Infrastructure", tier: 1, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: ["Conviction Capital"],                addedAt: "2026-05-18", domain: "baseten.co" },
  { name: "Cartesia",          beat: "AI Infrastructure", tier: 1, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: ["Conviction Capital", "NVIDIA"],      addedAt: "2026-05-18", domain: "cartesia.ai" },
  { name: "Modular",           beat: "AI Infrastructure", tier: 1, dealVector: ["technology_dependency", "competitive_threat"], vcBacked: ["General Catalyst"],                 addedAt: "2026-05-18", domain: "modular.com" },
  // AI Infrastructure — tier 2–3
  { name: "Braintrust",  beat: "AI Infrastructure", tier: 2, dealVector: ["technology_dependency", "strategic_partner"],   vcBacked: [], addedAt: "2024-01-01" },
  { name: "Arize AI",    beat: "AI Infrastructure", tier: 2, dealVector: ["technology_dependency"],                         vcBacked: [], addedAt: "2024-01-01" },
  { name: "LlamaIndex",  beat: "AI Infrastructure", tier: 2, dealVector: ["technology_dependency"],                         vcBacked: [], addedAt: "2024-01-01" },
  { name: "Unstructured", beat: "AI Infrastructure", tier: 3, dealVector: ["technology_dependency"],                        vcBacked: [], addedAt: "2024-01-01" },
  // AI Infrastructure — new additions (2026-05-21)
  { name: "Ricursive Intelligence", beat: "AI Infrastructure", tier: 1, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: [],                addedAt: "2026-05-21", domain: "ricursive.ai" },
  { name: "Etched",                beat: "AI Infrastructure", tier: 1, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: [],                  addedAt: "2026-05-21", domain: "etched.com" },
  { name: "Parallel",              beat: "AI Infrastructure", tier: 1, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: [],                  addedAt: "2026-05-21", domain: "parallel.ai" },
  { name: "San Francisco Compute", beat: "AI Infrastructure", tier: 2, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: [],                  addedAt: "2026-05-21", domain: "sfcompute.com" },
  { name: "fal",                   beat: "AI Infrastructure", tier: 2, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: [],                  addedAt: "2026-05-21", domain: "fal.ai" },
  { name: "LanceDB",              beat: "AI Infrastructure", tier: 2, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: [],                  addedAt: "2026-05-21", domain: "lancedb.com" },
  // Browser infrastructure for agents (cloud browsers, agent identity, logins, payments).
  // $60M Series B at $600M, Lightspeed, 2026-12-01. Rival: Browserbase.
  { name: "Kernel", beat: "AI Infrastructure", tier: 1, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: ["Lightspeed", "Accel", "Y Combinator"], addedAt: "2026-12-07", domain: "kernel.sh",
    titlePattern: /^(?=.*\bkernel(?:\.sh)?\b)(?=.*\b(?:agents?|agentic|browsers?|computer use|lightspeed|raises?|series [a-z]|valuation)\b)/i },
  // Kernel's main rival: cloud browsers + Stagehand SDK; $40M Series B at $300M (Notable, 2025-06).
  { name: "Browserbase", beat: "AI Infrastructure", tier: 1, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: ["Notable Capital", "Kleiner Perkins", "CRV"], addedAt: "2026-12-07", domain: "browserbase.com" },

  // ── AI Labs — tier 1 ──────────────────────────────────────────────────────
  { name: "Anthropic",       beat: "AI Labs", tier: 1, dealVector: ["strategic_partner", "technology_dependency"], vcBacked: ["Google", "Spark Capital"],       addedAt: "2024-01-01", domain: "anthropic.com" },
  { name: "OpenAI",          beat: "AI Labs", tier: 1, dealVector: ["competitive_threat", "technology_dependency"], vcBacked: ["Microsoft"],                    addedAt: "2024-01-01", domain: "openai.com" },
  { name: "Google DeepMind", beat: "AI Labs", tier: 1, dealVector: ["competitive_threat", "strategic_partner"],    vcBacked: ["Google"],                        addedAt: "2024-01-01", domain: "deepmind.google" },
  { name: "Meta AI",         beat: "AI Labs", tier: 1, dealVector: ["competitive_threat", "technology_dependency"], vcBacked: ["Meta"],                         addedAt: "2024-01-01", domain: "meta.com" },
  { name: "Mistral",         beat: "AI Labs", tier: 1, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: ["Andreessen Horowitz", "Lightspeed"], addedAt: "2024-01-01", domain: "mistral.ai" },
  { name: "xAI",             beat: "AI Labs", tier: 1, dealVector: ["competitive_threat", "strategic_partner"],    vcBacked: [],                                addedAt: "2024-01-01", domain: "x.ai" },
  { name: "Cohere",          beat: "AI Labs", tier: 1, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: ["NVIDIA", "Salesforce Ventures"],  addedAt: "2024-01-01", domain: "cohere.ai" },
  // Big Tech — massive AI balance sheets and ecosystem influence
  { name: "NVIDIA",          beat: "AI Labs", tier: 1, dealVector: ["technology_dependency", "competitive_threat"], vcBacked: [],                               addedAt: "2026-05-18", domain: "nvidia.com" },
  { name: "Microsoft",       beat: "AI Labs", tier: 1, dealVector: ["strategic_partner", "competitive_threat"],    vcBacked: [],                                addedAt: "2026-05-18", domain: "microsoft.com",
    // Product names count too (2026-12-12): "Azure ..." or "GitHub Copilot ..." headlines
    // that never say Microsoft. Bare "copilot" is generic, so only named Copilots match.
    titlePattern: /\bmicrosoft\b|\bazure\b|\b(?:github|m365|microsoft 365|security) copilot\b|\bcopilot studio\b|\bentra\b|\bagent 365\b|\b(?:azure ai|microsoft) foundry\b/i },
  { name: "Apple",           beat: "AI Labs", tier: 1, dealVector: ["competitive_threat", "potential_customer"],   vcBacked: [],                                addedAt: "2026-05-18", domain: "apple.com" },
  { name: "Amazon",          beat: "AI Labs", tier: 1, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: [],                                addedAt: "2026-05-18", domain: "amazon.com",
    // Product names count too (2026-12-12). KIRO 7 is a Seattle TV station.
    titlePattern: /\bamazon\b|\baws\b|\bagentcore\b|\btrainium\d*\b|\bkiro\b(?! ?7\b)(?!-?tv\b)(?! (?:news)?radio\b)/i },
  // AI Labs — tier 2–3
  { name: "AI21 Labs",    beat: "AI Labs", tier: 2, dealVector: ["technology_dependency"], vcBacked: [], addedAt: "2024-01-01" },
  { name: "Inflection AI", beat: "AI Labs", tier: 3, dealVector: ["competitive_threat"],  vcBacked: [], addedAt: "2024-01-01" },
  { name: "Reka",         beat: "Physical AI", tier: 3, dealVector: ["technology_dependency"], vcBacked: [], addedAt: "2024-01-01" },
  // AI Labs — new additions (2026-05-21)
  { name: "Recursive Superintelligence", beat: "AI Labs", tier: 1, dealVector: ["strategic_partner", "competitive_threat"], vcBacked: ["GV", "Greycroft"], addedAt: "2026-05-21", domain: "recursive.com" },
  { name: "Twelve Labs",    beat: "AI Labs", tier: 2, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: [],  addedAt: "2026-05-21", domain: "twelvelabs.io" },
  { name: "Contextual AI",  beat: "AI Labs", tier: 2, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: [],  addedAt: "2026-05-21", domain: "contextual.ai" },
  { name: "Goodfire",       beat: "AI Labs", tier: 2, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: [],  addedAt: "2026-05-21", domain: "goodfire.ai" },
  { name: "Matter Intelligence", beat: "AI Labs", tier: 2, dealVector: ["technology_dependency"],                 vcBacked: [],  addedAt: "2026-05-21" },

  // ── Vertical AI — tier 1 ──────────────────────────────────────────────────
  { name: "Harvey",      beat: "Vertical AI", tier: 1, dealVector: ["strategic_partner", "potential_customer"],  vcBacked: ["Sequoia", "OpenAI"],                    addedAt: "2024-01-01", domain: "harvey.ai" },
  { name: "Rogo",        beat: "Vertical AI", tier: 1, dealVector: ["strategic_partner", "potential_customer"],  vcBacked: ["a16z"],                                 addedAt: "2024-01-01", domain: "rogo.com" },
  { name: "Sierra",      beat: "Vertical AI", tier: 1, dealVector: ["strategic_partner", "competitive_threat"],  vcBacked: ["Sequoia"],                              addedAt: "2024-01-01", domain: "sierra.ai" },
  { name: "Decagon",     beat: "Vertical AI", tier: 1, dealVector: ["strategic_partner", "competitive_threat"],  vcBacked: ["a16z"],                                 addedAt: "2024-01-01", domain: "decagon.ai" },
  { name: "Glean",       beat: "Vertical AI", tier: 1, dealVector: ["strategic_partner", "potential_customer"],  vcBacked: ["Sequoia", "Coatue"],                    addedAt: "2024-01-01", domain: "glean.com" },
  { name: "Writer",      beat: "Vertical AI", tier: 1, dealVector: ["strategic_partner", "competitive_threat"],  vcBacked: ["ICONIQ Growth"],                        addedAt: "2024-01-01", domain: "writer.com" },
  { name: "Cursor",      beat: "Vertical AI", tier: 1, dealVector: ["strategic_partner", "competitive_threat"],  vcBacked: ["Accel", "Coatue", "NVIDIA"],            addedAt: "2026-05-18", domain: "cursor.com" },
  { name: "Lovable",     beat: "Vertical AI", tier: 1, dealVector: ["strategic_partner", "competitive_threat"],  vcBacked: ["CapitalG", "Khosla Ventures", "NVIDIA"], addedAt: "2026-05-18", domain: "lovable.dev" },
  { name: "Vercel",      beat: "Vertical AI", tier: 1, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: ["Accel", "GV", "General Catalyst"],    addedAt: "2026-05-18", domain: "vercel.com" },
  { name: "Replit",      beat: "Vertical AI", tier: 1, dealVector: ["strategic_partner", "competitive_threat"],  vcBacked: ["Andreessen Horowitz", "GV"],             addedAt: "2026-05-18", domain: "replit.com" },
  { name: "ElevenLabs",  beat: "Vertical AI", tier: 1, dealVector: ["strategic_partner", "potential_customer"],  vcBacked: ["a16z"],                                 addedAt: "2026-05-18", domain: "elevenlabs.io" },
  { name: "Cognition",   beat: "Vertical AI", tier: 1, dealVector: ["strategic_partner", "competitive_threat"],  vcBacked: ["Lux Capital", "Khosla Ventures"],       addedAt: "2026-05-18", domain: "cognition.ai",
    // Windsurf became Devin Desktop (6/2026); old and new product names count as Cognition.
    titlePattern: /\bcognition\b|\bwindsurf\b|\bdevin (?:ai|desktop|cloud|cli|review)\b/i },
  { name: "Hebbia",      beat: "Vertical AI", tier: 1, dealVector: ["strategic_partner", "potential_customer"],  vcBacked: ["Radical Ventures"],                     addedAt: "2026-05-18", domain: "hebbia.ai" },
  // Vertical AI — tier 2–3
  { name: "Ironclad AI", beat: "Vertical AI", tier: 2, dealVector: ["potential_customer", "strategic_partner"], vcBacked: [],                                 addedAt: "2024-01-01" },
  { name: "Cresta",      beat: "Vertical AI", tier: 2, dealVector: ["strategic_partner", "competitive_threat"], vcBacked: ["Greylock"],                        addedAt: "2024-01-01" },
  { name: "Observe.AI",  beat: "Vertical AI", tier: 2, dealVector: ["strategic_partner", "competitive_threat"], vcBacked: [],                                 addedAt: "2024-01-01" },
  { name: "HeyGen",      beat: "Vertical AI", tier: 2, dealVector: ["strategic_partner", "potential_customer"], vcBacked: ["Benchmark", "NVIDIA"],            addedAt: "2026-05-18", domain: "heygen.com" },
  { name: "Mercor",      beat: "Vertical AI", tier: 2, dealVector: ["strategic_partner", "potential_customer"], vcBacked: ["Benchmark"],                       addedAt: "2026-05-18", domain: "mercor.com" },
  { name: "Reducto",     beat: "Vertical AI", tier: 2, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: ["Benchmark"],                   addedAt: "2026-05-18", domain: "reducto.ai" },
  { name: "Bolt.new",    beat: "Vertical AI", tier: 2, dealVector: ["strategic_partner", "competitive_threat"], vcBacked: ["GV", "Conviction Capital", "Greylock"], addedAt: "2026-05-18", domain: "bolt.new" },
  { name: "Forethought", beat: "Vertical AI", tier: 3, dealVector: ["competitive_threat"],                      vcBacked: [],                                 addedAt: "2024-01-01" },
  // Vertical AI — new additions (2026-05-21)
  { name: "Dust",        beat: "Vertical AI", tier: 1, dealVector: ["strategic_partner", "competitive_threat"], vcBacked: ["a16z"],                            addedAt: "2026-05-21", domain: "dust.tt" },
  { name: "Gamma",       beat: "Vertical AI", tier: 1, dealVector: ["strategic_partner", "potential_customer"], vcBacked: [],                                 addedAt: "2026-05-21", domain: "gamma.app" },
  { name: "Profound",    beat: "Vertical AI", tier: 2, dealVector: ["strategic_partner", "potential_customer"], vcBacked: [],                                 addedAt: "2026-05-21", domain: "profound.co" },
  { name: "Factory",     beat: "Vertical AI", tier: 2, dealVector: ["strategic_partner", "competitive_threat"], vcBacked: [],                                 addedAt: "2026-05-21", domain: "factory.ai" },
  { name: "Cline",       beat: "Vertical AI", tier: 2, dealVector: ["strategic_partner", "competitive_threat"], vcBacked: [],                                 addedAt: "2026-05-21", domain: "cline.bot" },
  { name: "11x",         beat: "Vertical AI", tier: 2, dealVector: ["strategic_partner", "competitive_threat"], vcBacked: [],                                 addedAt: "2026-05-21", domain: "11x.ai" },
  { name: "Vapi",        beat: "Vertical AI", tier: 2, dealVector: ["strategic_partner", "potential_customer"], vcBacked: [],                                 addedAt: "2026-05-21", domain: "vapi.ai" },
  // Vertical AI — new additions (2026-05-22)
  { name: "Pallet",      beat: "Vertical AI", tier: 1, dealVector: ["strategic_partner", "potential_customer"], vcBacked: ["General Catalyst", "Bain Capital Ventures", "Bessemer", "Activant Capital"], addedAt: "2026-05-22", domain: "pallet.com" },
  // Vertical AI — new additions (2026-05-27)
  { name: "Altara",      beat: "Vertical AI", tier: 2, dealVector: ["strategic_partner", "potential_customer"], vcBacked: ["Greylock", "Neo", "BoxGroup"],    addedAt: "2026-05-27", domain: "altara.co" },
  // Promoted from discovered companies (2026-10-18). Ranked by how long each
  // kept recurring, with every domain checked against its homepage: several
  // discovered domains were guesses (SSI was safesuperintelligence.com,
  // Humanoid humanoid.com, Elorian elorian.com). Backers left empty until
  // verified. Shortlist: vault Projects/Frontier AI Digest/Company-Promotion-Shortlist-2026-10-18.
  // Physical AI
  { name: "Humanoid",             beat: "Physical AI",       tier: 2, dealVector: ["strategic_partner", "potential_customer"],    vcBacked: [], addedAt: "2026-10-18", domain: "thehumanoid.ai" },
  { name: "Mecka AI",             beat: "Physical AI",       tier: 2, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: [], addedAt: "2026-10-18", domain: "mecka.ai",
    titlePattern: /\bmecka(?: ai)?\b/i },
  { name: "Agibot",               beat: "Physical AI",       tier: 2, dealVector: ["competitive_threat", "potential_customer"],   vcBacked: [], addedAt: "2026-10-18", domain: "agibot.com",
    titlePattern: /\bagibot\b|\bzhiyuan robotics\b/i },
  { name: "Minerva Humanoids",    beat: "Physical AI",       tier: 2, dealVector: ["strategic_partner", "potential_customer"],    vcBacked: [], addedAt: "2026-10-18", domain: "minervahumanoids.com" },
  { name: "Laplace Intelligence", beat: "Physical AI",       tier: 2, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: [], addedAt: "2026-10-18", domain: "laplaceintelligence.com" },
  // AI Infrastructure
  { name: "Nscale",               beat: "AI Infrastructure", tier: 2, dealVector: ["potential_customer", "strategic_partner"],    vcBacked: [], addedAt: "2026-10-18", domain: "nscale.com" },
  { name: "Fluidstack",           beat: "AI Infrastructure", tier: 2, dealVector: ["potential_customer", "strategic_partner"],    vcBacked: [], addedAt: "2026-10-18", domain: "fluidstack.io" },
  { name: "HUMAIN",               beat: "AI Infrastructure", tier: 2, dealVector: ["potential_customer", "strategic_partner"],    vcBacked: [], addedAt: "2026-10-18", domain: "humain.com" },
  { name: "GMI Cloud",            beat: "AI Infrastructure", tier: 2, dealVector: ["potential_customer", "strategic_partner"],    vcBacked: [], addedAt: "2026-10-18", domain: "gmicloud.ai" },
  { name: "Cornelis Networks",    beat: "AI Infrastructure", tier: 2, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: [], addedAt: "2026-10-18", domain: "cornelisnetworks.com" },
  // AI Labs
  { name: "Safe Superintelligence", beat: "AI Labs",         tier: 2, dealVector: ["strategic_partner", "competitive_threat"],    vcBacked: [], addedAt: "2026-10-18", domain: "ssi.inc" },
  { name: "Perplexity",           beat: "AI Labs",           tier: 2, dealVector: ["strategic_partner", "competitive_threat"],    vcBacked: [], addedAt: "2026-10-18", domain: "perplexity.ai" },
  { name: "Manus",                beat: "AI Labs",           tier: 2, dealVector: ["strategic_partner", "competitive_threat"],    vcBacked: [], addedAt: "2026-10-18", domain: "manus.ai" },
  { name: "Reflection AI",        beat: "AI Labs",           tier: 2, dealVector: ["strategic_partner", "competitive_threat"],    vcBacked: [], addedAt: "2026-10-18", domain: "reflection.ai" },
  { name: "Nous Research",        beat: "AI Labs",           tier: 2, dealVector: ["strategic_partner", "technology_dependency"], vcBacked: [], addedAt: "2026-10-18", domain: "nousresearch.com" },
  { name: "Arcee AI",             beat: "AI Labs",           tier: 2, dealVector: ["strategic_partner", "technology_dependency"], vcBacked: [], addedAt: "2026-10-18", domain: "arcee.ai" },
  { name: "Elorian",              beat: "AI Labs",           tier: 2, dealVector: ["strategic_partner", "competitive_threat"],    vcBacked: [], addedAt: "2026-10-18", domain: "elorian.ai" },
  // Vertical AI: agentic commerce (discovery filed it under AI Labs)
  { name: "Instinct",             beat: "Vertical AI",       tier: 2, dealVector: ["strategic_partner", "potential_customer"],    vcBacked: [], addedAt: "2026-10-18", domain: "instinct.com" },
  // ── MSFT-relevant refresh (2026-12-07) ──────────────────────────────────
  // Agentic dev: coding agents, app builders, code review. v2 beat: Agentic Dev.
  { name: "GitHub", beat: "Vertical AI", tier: 1, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: [], addedAt: "2026-12-07", domain: "github.com" },
  { name: "Emergent", beat: "Vertical AI", tier: 1, dealVector: ["strategic_partner", "potential_customer"], vcBacked: ["Lightspeed", "Khosla Ventures", "SoftBank"], addedAt: "2026-12-07", domain: "emergent.sh",
    titlePattern: /^(?=.*\bemergent\b)(?=.*\b(?:vibe|vibe-coding|app builder|apps|coding|raises|valuation|unicorn|arr)\b)/i },
  { name: "Poolside", beat: "Vertical AI", tier: 1, dealVector: ["technology_dependency", "competitive_threat"], vcBacked: ["NVIDIA", "Bain Capital Ventures"], addedAt: "2026-12-07", domain: "poolside.ai" },
  { name: "Base44", beat: "Vertical AI", tier: 2, dealVector: ["strategic_partner", "potential_customer"], vcBacked: [], addedAt: "2026-12-07", domain: "base44.com" },
  { name: "Retool", beat: "Vertical AI", tier: 2, dealVector: ["strategic_partner", "potential_customer"], vcBacked: ["Sequoia"], addedAt: "2026-12-07", domain: "retool.com" },
  { name: "Superblocks", beat: "Vertical AI", tier: 3, dealVector: ["strategic_partner", "potential_customer"], vcBacked: [], addedAt: "2026-12-07", domain: "superblocks.com" },
  { name: "CodeRabbit", beat: "Vertical AI", tier: 2, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: ["Atomico", "CRV"], addedAt: "2026-12-07", domain: "coderabbit.ai" },
  { name: "Greptile", beat: "Vertical AI", tier: 2, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: ["Benchmark"], addedAt: "2026-12-07", domain: "greptile.com" },
  { name: "Warp", beat: "Vertical AI", tier: 2, dealVector: ["strategic_partner", "potential_customer"], vcBacked: ["Lightspeed"], addedAt: "2026-12-07", domain: "warp.dev",
    titlePattern: /^(?=.*\bwarp\b)(?=.*\b(?:terminal|agents?|agentic|coding|developers?|raises|funding)\b)/i },
  { name: "Traversal", beat: "Vertical AI", tier: 2, dealVector: ["strategic_partner", "potential_customer"], vcBacked: ["Kleiner Perkins", "Sequoia"], addedAt: "2026-12-07", domain: "traversal.com",
    titlePattern: /^(?=.*\btraversal\b)(?=.*\b(?:sre|reliability|incidents?|agents?|raises|valuation)\b)/i },
  // Cloud & hosting: where AI-built apps and agents run, plus the data layer. v2 beat: Cloud & Hosting.
  { name: "Google Cloud", beat: "AI Infrastructure", tier: 1, dealVector: ["competitive_threat", "strategic_partner"], vcBacked: [], addedAt: "2026-12-07", domain: "cloud.google.com",
    // Product names count too (2026-12-12). Bare "Google" stays unmatched on purpose:
    // it would exempt every Google health and security headline.
    titlePattern: /\bgoogle cloud\b|\bgcp\b|\bvertex ai\b|\bgemini enterprise\b|\bfirebase\b|\bgoogle antigravity\b|\bagentspace\b/i },
  { name: "Cloudflare", beat: "AI Infrastructure", tier: 1, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: [], addedAt: "2026-12-07", domain: "cloudflare.com" },
  { name: "Supabase", beat: "AI Infrastructure", tier: 1, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: ["Accel", "GIC", "Coatue"], addedAt: "2026-12-07", domain: "supabase.com" },
  { name: "Databricks", beat: "AI Infrastructure", tier: 1, dealVector: ["competitive_threat", "strategic_partner"], vcBacked: ["a16z"], addedAt: "2026-12-07", domain: "databricks.com" },
  { name: "Daytona", beat: "AI Infrastructure", tier: 1, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: ["FirstMark"], addedAt: "2026-12-07", domain: "daytona.io" },
  { name: "E2B", beat: "AI Infrastructure", tier: 2, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: [], addedAt: "2026-12-07", domain: "e2b.dev" },
  { name: "Netlify", beat: "AI Infrastructure", tier: 2, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: [], addedAt: "2026-12-07", domain: "netlify.com" },
  { name: "Temporal", beat: "AI Infrastructure", tier: 2, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: ["Lightspeed", "Sequoia"], addedAt: "2026-12-07", domain: "temporal.io",
    titlePattern: /^(?=.*\btemporal\b)(?=.*\b(?:workflows?|durable|agents?|agentic|raises|valuation|series [a-z])\b)/i },
  { name: "PlanetScale", beat: "AI Infrastructure", tier: 3, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: [], addedAt: "2026-12-07", domain: "planetscale.com" },
  { name: "Railway", beat: "AI Infrastructure", tier: 3, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: [], addedAt: "2026-12-07", domain: "railway.com",
    titlePattern: /^(?=.*\brailway\b)(?=.*\b(?:deploy|deployments?|hosting|cloud|developers?|raises|funding)\b)/i },
  { name: "Fly.io", beat: "AI Infrastructure", tier: 3, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: [], addedAt: "2026-12-07", domain: "fly.io" },
  { name: "Ora", beat: "AI Infrastructure", tier: 2, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: ["Sequoia", "Bessemer"], addedAt: "2026-12-07", domain: "ora.ai" },
  // Compute and inference: chips, neoclouds, inference engines. v2 beat: Compute.
  { name: "Oracle", beat: "AI Infrastructure", tier: 1, dealVector: ["competitive_threat", "strategic_partner"], vcBacked: [], addedAt: "2026-12-07", domain: "oracle.com",
    titlePattern: /\boracle\b(?!\s+health)/i },
  { name: "AMD", beat: "AI Infrastructure", tier: 1, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: [], addedAt: "2026-12-07", domain: "amd.com" },
  { name: "Nebius", beat: "AI Infrastructure", tier: 1, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: ["NVIDIA"], addedAt: "2026-12-07", domain: "nebius.com" },
  { name: "Gimlet Labs", beat: "AI Infrastructure", tier: 1, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: ["a16z", "Menlo Ventures", "M12"], addedAt: "2026-12-07", domain: "gimletlabs.ai" },
  { name: "Inferact", beat: "AI Infrastructure", tier: 1, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: ["a16z", "Lightspeed"], addedAt: "2026-12-07", domain: "inferact.ai" },
  { name: "RadixArk", beat: "AI Infrastructure", tier: 2, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: ["Accel", "Spark Capital", "NVIDIA"], addedAt: "2026-12-07", domain: "radixark.com" },
  { name: "DeepInfra", beat: "AI Infrastructure", tier: 2, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: ["Felicis", "NVIDIA"], addedAt: "2026-12-07", domain: "deepinfra.com" },
  { name: "TensorWave", beat: "AI Infrastructure", tier: 2, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: ["AMD"], addedAt: "2026-12-07", domain: "tensorwave.com" },
  { name: "Fractile", beat: "AI Infrastructure", tier: 2, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: ["Lightspeed"], addedAt: "2026-12-07", domain: "fractile.ai" },
  // Models and labs. v2 beat: Models & Labs.
  { name: "Thinking Machines Lab", beat: "AI Labs", tier: 1, dealVector: ["competitive_threat", "strategic_partner"], vcBacked: ["a16z", "Accel", "Lightspeed", "NVIDIA"], addedAt: "2026-12-07", domain: "thinkingmachines.ai" },
  { name: "DeepSeek", beat: "AI Labs", tier: 1, dealVector: ["competitive_threat", "technology_dependency"], vcBacked: [], addedAt: "2026-12-07", domain: "deepseek.com" },
  { name: "Moonshot AI", beat: "AI Labs", tier: 2, dealVector: ["competitive_threat", "technology_dependency"], vcBacked: ["Alibaba"], addedAt: "2026-12-07", domain: "moonshot.ai" },
  { name: "humans&", beat: "AI Labs", tier: 2, dealVector: ["competitive_threat", "strategic_partner"], vcBacked: ["SV Angel", "NVIDIA", "GV"], addedAt: "2026-12-07", domain: "humansand.ai",
    titlePattern: /\bhumans&/i },
  { name: "Periodic Labs", beat: "AI Labs", tier: 2, dealVector: ["competitive_threat", "strategic_partner"], vcBacked: ["a16z", "NVIDIA"], addedAt: "2026-12-07", domain: "periodic.com" },
  { name: "AMI Labs", beat: "AI Labs", tier: 2, dealVector: ["competitive_threat", "strategic_partner"], vcBacked: ["Bezos Expeditions", "NVIDIA"], addedAt: "2026-12-07", domain: "amilabs.xyz" },
  { name: "Mirendil", beat: "AI Labs", tier: 2, dealVector: ["competitive_threat", "strategic_partner"], vcBacked: ["Kleiner Perkins", "Google"], addedAt: "2026-12-07", domain: "mirendil.com" },
  { name: "Decart", beat: "AI Labs", tier: 2, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: ["Sequoia", "Benchmark"], addedAt: "2026-12-07", domain: "decart.ai" },
  // Enterprise agents: incumbent agent platforms competing with M365 Copilot. v2 beat: Enterprise Agents.
  { name: "Salesforce", beat: "Vertical AI", tier: 1, dealVector: ["competitive_threat"], vcBacked: [], addedAt: "2026-12-07", domain: "salesforce.com",
    titlePattern: /\bagentforce\b|^(?=.*\bsalesforce\b)(?=.*\b(?:ai|agents?|agentic|copilot|llms?|models?)\\b)/i },
  { name: "ServiceNow", beat: "Vertical AI", tier: 1, dealVector: ["competitive_threat", "strategic_partner"], vcBacked: [], addedAt: "2026-12-07", domain: "servicenow.com",
    titlePattern: /^(?=.*\bservicenow\b)(?=.*\b(?:ai|agents?|agentic|copilot|llms?|models?)\\b)/i },
  // ── Physical AI refresh (2026-12-07) ───────────────────────────────────
  // 2026 money moved from robot bodies to robot brains and world models.
  // Defense autonomy (Anduril, Shield AI, Helsing, Saronic) left out on purpose:
  // the defense exclusion would be bypassed by a tracked name.
  // World models and robot brains
  { name: "Odyssey", beat: "Physical AI", tier: 1, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: ["Natural Capital", "Amazon", "GV", "AMD Ventures"], addedAt: "2026-12-07", domain: "odyssey.systems",
    titlePattern: /^(?=.*\bodyssey\b)(?=.*\b(?:world[- ]models?|simulat\w*|trainium|oliver cameron|robot\w*|ai (?:lab|startup)|starchild)\b)(?!.*\bhonda\b)/i },
  { name: "General Intuition", beat: "Physical AI", tier: 1, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: ["Khosla Ventures"], addedAt: "2026-12-07" },
  { name: "Prometheus", beat: "Physical AI", tier: 1, dealVector: ["potential_customer", "strategic_partner"], vcBacked: ["Bezos Expeditions"], addedAt: "2026-12-07",
    titlePattern: /^(?=.*\bprometheus\b)(?=.*\b(?:bezos|bajaj|physical ai|industrial ai|general engineer)\b)/i },
  { name: "FieldAI", beat: "Physical AI", tier: 1, dealVector: ["strategic_partner", "potential_customer"], vcBacked: [], addedAt: "2026-12-07", domain: "fieldai.com",
    titlePattern: /\bfield ?ai\b/i },
  { name: "Embo", beat: "Physical AI", tier: 2, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: ["a16z"], addedAt: "2026-12-07" },
  { name: "Rhoda AI", beat: "Physical AI", tier: 2, dealVector: ["strategic_partner", "potential_customer"], vcBacked: [], addedAt: "2026-12-07" },
  { name: "Dyna Robotics", beat: "Physical AI", tier: 2, dealVector: ["strategic_partner", "potential_customer"], vcBacked: ["CRV", "First Round Capital"], addedAt: "2026-12-07" },
  { name: "Walden Robotics", beat: "Physical AI", tier: 2, dealVector: ["strategic_partner", "potential_customer"], vcBacked: ["Toyota", "NVIDIA"], addedAt: "2026-12-07", domain: "waldenrobotics.com" },
  // Industrial, humanoid and home robots
  { name: "Atoms", beat: "Physical AI", tier: 1, dealVector: ["potential_customer", "strategic_partner"], vcBacked: ["a16z", "Uber"], addedAt: "2026-12-07", domain: "atoms.co",
    titlePattern: /^(?=.*\b(?:Atoms|ATOMS)\b)(?=.*\b(?:Kalanick|a16z|Andreessen|[Pp]hysical AI|[Rr]obot\w*|Pronto|[Mm]ining)\b)/ },
  { name: "NEURA Robotics", beat: "Physical AI", tier: 1, dealVector: ["strategic_partner", "potential_customer"], vcBacked: ["Tether", "Amazon", "NVIDIA", "Qualcomm"], addedAt: "2026-12-07", domain: "neura-robotics.com",
    titlePattern: /\bneura(?: robotics)?\b/i },
  { name: "Agile Robots", beat: "Physical AI", tier: 2, dealVector: ["strategic_partner", "potential_customer"], vcBacked: ["SoftBank"], addedAt: "2026-12-07", domain: "agile-robots.com" },
  { name: "The Bot Company", beat: "Physical AI", tier: 2, dealVector: ["strategic_partner", "potential_customer"], vcBacked: ["Greenoaks", "Spark Capital"], addedAt: "2026-12-07", domain: "bot.co",
    titlePattern: /\b(?:the )?bot company\b|\bbot\.co\b/i },
  { name: "UBTECH Robotics", beat: "Physical AI", tier: 2, dealVector: ["competitive_threat", "potential_customer"], vcBacked: [], addedAt: "2026-12-07",
    titlePattern: /\bubtech\b/i },
  { name: "Galbot", beat: "Physical AI", tier: 2, dealVector: ["competitive_threat", "potential_customer"], vcBacked: [], addedAt: "2026-12-07" },
  { name: "EngineAI", beat: "Physical AI", tier: 2, dealVector: ["competitive_threat", "potential_customer"], vcBacked: [], addedAt: "2026-12-07" },
  // Autonomy and delivery
  { name: "Zoox", beat: "Physical AI", tier: 1, dealVector: ["competitive_threat", "strategic_partner"], vcBacked: ["Amazon"], addedAt: "2026-12-07", domain: "zoox.com" },
  { name: "Serve Robotics", beat: "Physical AI", tier: 2, dealVector: ["strategic_partner", "potential_customer"], vcBacked: ["Uber", "NVIDIA"], addedAt: "2026-12-07", domain: "serverobotics.com" },
  // World model with a video-generation business. v2 beat: Models & Labs (legacy map).
  { name: "Runway", beat: "AI Labs", tier: 2, dealVector: ["competitive_threat", "technology_dependency"], vcBacked: ["General Atlantic", "NVIDIA"], addedAt: "2026-12-07", domain: "runwayml.com",
    titlePattern: /^(?=.*\brunway(?:ml)?\b)(?=.*\b(?:world models?|gwm|gen-\d|video (?:model|generat\w*)|ai video|aleph)\b)/i },
  // ── Market refresh, other layers (2026-12-07) ──────────────────────────
  // Large incumbents need an AI cue so their security and breach headlines do not
  // slip past the cybersecurity exclusion.
  // Compute: SpaceX owns xAI and Cursor and rents Colossus capacity to labs. v2: Compute.
  { name: "SpaceX", beat: "AI Infrastructure", tier: 1, dealVector: ["competitive_threat", "potential_customer"], vcBacked: [], addedAt: "2026-12-07", domain: "spacex.com",
    titlePattern: /^(?=.*\bspacex(?:ai)?\b)(?=.*\b(?:ai|xai|grok|cursor|colossus|gpus?|chips?|compute|data ?cent(?:er|re)s?|anthropic|models?)\b)/i },
  // Training data supply chain. v2: Models & Labs (legacy map).
  { name: "Scale AI", beat: "AI Labs", tier: 1, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: ["Meta"], addedAt: "2026-12-07", domain: "scale.com" },
  { name: "Surge AI", beat: "AI Labs", tier: 1, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: [], addedAt: "2026-12-07", domain: "surgehq.ai",
    titlePattern: /\bSurge AI\b|\bsurgehq\b/ },
  { name: "Handshake", beat: "AI Labs", tier: 2, dealVector: ["technology_dependency"], vcBacked: [], addedAt: "2026-12-07", domain: "joinhandshake.com",
    titlePattern: /\bhandshake ai\b|^(?=.*\bhandshake\b)(?=.*\b(?:garrett lord|mercor|scale ai|surge ai|data label+ing|training data|expert data|ai trainers?)\b)/i },
  { name: "micro1", beat: "AI Labs", tier: 2, dealVector: ["technology_dependency"], vcBacked: [], addedAt: "2026-12-07", domain: "micro1.ai" },
  { name: "Snorkel AI", beat: "AI Labs", tier: 2, dealVector: ["technology_dependency"], vcBacked: [], addedAt: "2026-12-07", domain: "snorkel.ai" },
  { name: "Turing", beat: "AI Labs", tier: 2, dealVector: ["technology_dependency"], vcBacked: [], addedAt: "2026-12-07", domain: "turing.com",
    titlePattern: /^(?!.*\b(?:alan turing|turing (?:award|test|prize|machine|complete))\b)(?=.*\bturing\b)(?=.*\b(?:siddharth|training data|rl environments?|ai training|coding data|raises|valuation)\b)/i },
  { name: "Invisible Technologies", beat: "AI Labs", tier: 3, dealVector: ["technology_dependency"], vcBacked: [], addedAt: "2026-12-07", domain: "invisibletech.ai" },
  // Chinese labs: the open-weight models clouds compete to host. v2: Models & Labs.
  { name: "Qwen", beat: "AI Labs", tier: 1, dealVector: ["competitive_threat", "technology_dependency"], vcBacked: ["Alibaba"], addedAt: "2026-12-07", domain: "qwen.ai",
    titlePattern: /\bqwen/i },
  { name: "Zhipu AI", beat: "AI Labs", tier: 2, dealVector: ["competitive_threat"], vcBacked: [], addedAt: "2026-12-07", domain: "z.ai",
    titlePattern: /\bzhipu\b|\bz\.ai\b|\bglm-\d/i },
  { name: "MiniMax", beat: "AI Labs", tier: 2, dealVector: ["competitive_threat"], vcBacked: ["Alibaba", "Tencent"], addedAt: "2026-12-07", domain: "minimax.io" },
  { name: "ByteDance", beat: "AI Labs", tier: 2, dealVector: ["competitive_threat"], vcBacked: [], addedAt: "2026-12-07", domain: "bytedance.com",
    titlePattern: /^(?=.*\bbytedance\b)(?=.*\b(?:ai|seed|doubao|models?|llms?|chips?|gpus?|volcano engine|seedance)\b)/i },
  { name: "Tencent Hunyuan", beat: "AI Labs", tier: 2, dealVector: ["competitive_threat"], vcBacked: [], addedAt: "2026-12-07",
    titlePattern: /\bhunyuan\b|^(?=.*\btencent\b)(?=.*\b(?:ai|models?|llms?|hy\d)\b)/i },
  // Enterprise agents. v2: Enterprise Agents (legacy map).
  { name: "Legora", beat: "Vertical AI", tier: 1, dealVector: ["potential_customer", "strategic_partner"], vcBacked: ["Atreides", "Benchmark", "Accel"], addedAt: "2026-12-07", domain: "legora.com" },
  { name: "EliseAI", beat: "Vertical AI", tier: 2, dealVector: ["potential_customer"], vcBacked: [], addedAt: "2026-12-07", domain: "eliseai.com" },
  { name: "Model ML", beat: "Vertical AI", tier: 2, dealVector: ["potential_customer"], vcBacked: ["General Atlantic", "QED Investors", "M12"], addedAt: "2026-12-07" },
  { name: "UiPath", beat: "Vertical AI", tier: 2, dealVector: ["competitive_threat", "strategic_partner"], vcBacked: [], addedAt: "2026-12-07", domain: "uipath.com" },
  { name: "Workday", beat: "Vertical AI", tier: 2, dealVector: ["competitive_threat", "strategic_partner"], vcBacked: [], addedAt: "2026-12-07", domain: "workday.com",
    titlePattern: /^(?=.*\bworkday\b)(?=.*\b(?:ai|agents?|agentic|copilot|llms?|models?)\b)/i },
  { name: "SAP", beat: "Vertical AI", tier: 2, dealVector: ["competitive_threat", "strategic_partner"], vcBacked: [], addedAt: "2026-12-07", domain: "sap.com",
    titlePattern: /^(?=.*\bSAP\b)(?=.*\b(?:AI|[Aa]gents?|[Aa]gentic|Joule|[Cc]opilot|LLMs?)\b)/ },
  // Agentic platform for enterprise IT and SAP/ERP modernization (London + NYC,
  // ex-Palantir founders). "Conduct" is a common word: needs a company cue and
  // excludes code of conduct and the Financial Conduct Authority.
  { name: "Conduct", beat: "Vertical AI", tier: 2, dealVector: ["potential_customer"], vcBacked: ["ICONIQ", "Index Ventures", "Creandum", "SAP"], addedAt: "2026-12-10", domain: "conduct.ai",
    titlePattern: /^(?!.*\bcode of conduct\b)(?!.*\bfinancial conduct authority\b)(?=.*\bconduct(?:\.ai)?\b)(?=.*\b(?:raises?|raised|funding|series [a-z]|valuation|unicorn|sap|erp|enterprise it|palantir|iconiq|index ventures|legacy)\b)/i },
  // ── Startup adds (2026-12-11) ──────────────────────────────────────────
  // Agents deployed inside insurers, banks and governments ($150M Series B, 12/8).
  // "Brain Co" must not match "brain co-processor" or Brain Corp.
  { name: "Brain Co.", beat: "Vertical AI", tier: 2, dealVector: ["potential_customer"], vcBacked: ["Kleiner Perkins", "Bezos Expeditions"], addedAt: "2026-12-11", domain: "brain.co",
    titlePattern: /\bbrain co\b(?!-)/i },
  // AI-native business software builder (ERP, CRM) for SMBs ($41M Series A, 12/9).
  // v2: Agentic Dev. Common name: needs a product cue; excludes the lender and the aircraft.
  { name: "Hercules", beat: "Vertical AI", tier: 2, dealVector: ["potential_customer", "strategic_partner"], vcBacked: ["General Catalyst", "a16z"], addedAt: "2026-12-11", domain: "hercules.app",
    titlePattern: /^(?!.*\bhercules capital\b)(?!.*\bc-?130\b)(?=.*\bhercules(?:\.app)?\b)(?=.*\b(?:ai|vibe[- ]cod\w*|app builder|apps?|software|erp|crm|general catalyst|series a|falk)\b)/i },
  // Training-data curation for enterprise-owned models ($100M Series B, 12/7).
  { name: "DatologyAI", beat: "AI Labs", tier: 2, dealVector: ["technology_dependency"], vcBacked: ["Bain Capital Ventures", "NEA", "Felicis"], addedAt: "2026-12-11", domain: "datologyai.com",
    titlePattern: /\bdatology(?:\s?ai)?\b/i },
  // Self-optimizing inference provider ($45M seed, 12/8). "Inco" alone is a
  // nickel miner and a crypto network, so the AI suffix or domain is required.
  { name: "Inco AI", beat: "AI Infrastructure", tier: 2, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: ["B Capital", "E14", "Tectonic"], addedAt: "2026-12-11", domain: "inco.ai",
    titlePattern: /\binco(?:\.ai|\s+ai)\b/i },
  // Open-source AI gateway: routing, spend control across model providers ($24.7M, 12/8).
  { name: "LiteLLM", beat: "AI Infrastructure", tier: 2, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: ["Kleiner Perkins", "Y Combinator"], addedAt: "2026-12-11", domain: "litellm.ai" },
  // Large Geospatial Model and Vega, a physical AI foundation model (12/8).
  // Needs a spatial or AI cue so Pokemon Go game news stays out.
  { name: "Niantic Spatial", beat: "Physical AI", tier: 2, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: [], addedAt: "2026-12-11", domain: "nianticspatial.com",
    titlePattern: /\bniantic spatial\b|^(?=.*\bniantic\b)(?=.*\b(?:ai|spatial|geospatial|vega|lgm|world models?|foundation model|robots?|robotics|physical ai|mapping|3d)\b)/i },
  // ── Funded-startup sweep (2026-12-11) ──────────────────────────────────
  // Untracked raises found in the harvest pool and recent mega-round coverage.
  // Labs (v2: Models & Labs)
  { name: "Discovery Loop", beat: "AI Labs", tier: 1, dealVector: ["competitive_threat", "strategic_partner"], vcBacked: [], addedAt: "2026-12-11" },
  { name: "Ineffable Intelligence", beat: "AI Labs", tier: 2, dealVector: ["competitive_threat", "strategic_partner"], vcBacked: ["Sequoia", "Lightspeed", "NVIDIA", "Google"], addedAt: "2026-12-11",
    titlePattern: /\bineffable intelligence\b|^(?=.*\bineffable\b)(?=.*\b(?:david silver|silver|deepmind|superlearner|raises?|seed|valuation|sequoia)\b)/i },
  { name: "Black Forest Labs", beat: "AI Labs", tier: 2, dealVector: ["competitive_threat", "strategic_partner"], vcBacked: ["a16z"], addedAt: "2026-12-11", domain: "bfl.ai",
    titlePattern: /\bblack forest labs\b|^(?=.*\bblack forest\b)(?=.*\b(?:ai|flux|flung|mimic|robotics|models?|acquires?|raises?)\b)/i },
  { name: "Sakana AI", beat: "AI Labs", tier: 2, dealVector: ["competitive_threat", "strategic_partner"], vcBacked: ["Khosla Ventures", "NEA", "Lux Capital"], addedAt: "2026-12-11", domain: "sakana.ai",
    titlePattern: /\bsakana(?: ai)?\b/i },
  // Enterprise agents, agent governance and orchestration (v2: Enterprise Agents)
  // Runlayer: agent control layer, competes with Microsoft's own agent controls.
  { name: "Runlayer", beat: "Vertical AI", tier: 1, dealVector: ["competitive_threat", "strategic_partner"], vcBacked: ["ICONIQ", "Khosla Ventures", "Felicis", "Headline"], addedAt: "2026-12-11", domain: "runlayer.com" },
  { name: "White Circle", beat: "Vertical AI", tier: 2, dealVector: ["strategic_partner"], vcBacked: ["DST Global"], addedAt: "2026-12-11",
    titlePattern: /^(?=.*\bwhite circle\b)(?=.*\b(?:ai|agents?|supervision|safety|raises?|series [a-z]|valuation)\b)/i },
  { name: "Viktor", beat: "Vertical AI", tier: 2, dealVector: ["potential_customer", "competitive_threat"], vcBacked: ["DST Global", "Balderton"], addedAt: "2026-12-11", domain: "viktor.com",
    titlePattern: /^(?!.*\borb[aá]n\b)(?=.*\bviktor(?:\.com)?\b)(?=.*\b(?:ai|agents?|coworker|employee|raises?|series [a-z]|valuation|unicorn)\b)/i },
  { name: "Rox", beat: "Vertical AI", tier: 2, dealVector: ["potential_customer", "competitive_threat"], vcBacked: ["Sequoia"], addedAt: "2026-12-11",
    titlePattern: /^(?=.*\brox\b)(?=.*\b(?:ai|agents?|sales|revenue|salesforce|raises?|series [a-z]|valuation|sequoia)\b)/i },
  { name: "n8n", beat: "Vertical AI", tier: 2, dealVector: ["strategic_partner", "competitive_threat"], vcBacked: ["Accel", "Sequoia", "SAP"], addedAt: "2026-12-11", domain: "n8n.io",
    titlePattern: /\bn8n\b/i },
  // Agent governance, security and identity: Runlayer's category (2026-12-12).
  // v2: Enterprise Agents (the beat covers agent identity and governance).
  // Tracked names are exempt from the cybersecurity exclusion, which is the
  // carve-out for agent governance. Common words need a company cue.
  { name: "Zenity", beat: "Vertical AI", tier: 1, dealVector: ["strategic_partner", "competitive_threat"], vcBacked: ["Norwest", "Intel Capital", "SoftBank"], addedAt: "2026-12-12", domain: "zenity.io" },
  { name: "Noma Security", beat: "Vertical AI", tier: 2, dealVector: ["strategic_partner", "competitive_threat"], vcBacked: ["Evolution Equity Partners"], addedAt: "2026-12-12", domain: "noma.security",
    titlePattern: /\bnoma security\b|^(?!.*\b(?:restaurant|copenhagen|redzepi|chef)\b)(?=.*\bnoma\b)(?=.*\b(?:ai|agents?|agentic|mcp|security|raises?)\b)/i },
  { name: "Bay", beat: "Vertical AI", tier: 2, dealVector: ["strategic_partner", "competitive_threat"], vcBacked: ["Battery Ventures", "YL Ventures", "M12"], addedAt: "2026-12-12", domain: "bay.io",
    titlePattern: /\bbay\.io\b|^(?!.*\b(?:tampa|green|hudson|monterey|chesapeake|half moon|montego|byron|thunder|botany|san francisco|massachusetts|biscayne) bay\b)(?!.*\bbay area\b)(?=.*\bbay\b)(?=.*\bagents?\b)(?=.*\b(?:raises?|funding|stealth|control plane|secur\w*|battery ventures)\b)/i },
  { name: "Formal", beat: "Vertical AI", tier: 2, dealVector: ["strategic_partner", "competitive_threat"], vcBacked: ["a16z", "Thrive"], addedAt: "2026-12-12", domain: "joinformal.com",
    titlePattern: /^(?!.*\bformal (?:verification|methods?|proofs?|complaint|request|education|wear|charges?|investigation|apology|agreement|offer|logic)\b)(?=.*\bformal\b)(?=.*\b(?:least[- ]privilege|mcp|a16z|andreessen|thrive|series a|access proxy)\b)/i },
  { name: "Cymphony", beat: "Vertical AI", tier: 2, dealVector: ["competitive_threat"], vcBacked: ["Sequoia"], addedAt: "2026-12-12" },
  { name: "Hush Security", beat: "Vertical AI", tier: 2, dealVector: ["competitive_threat"], vcBacked: ["Akamai"], addedAt: "2026-12-12" },
  { name: "Kindo", beat: "Vertical AI", tier: 2, dealVector: ["competitive_threat"], vcBacked: [], addedAt: "2026-12-12" },
  { name: "JetStream", beat: "Vertical AI", tier: 2, dealVector: ["competitive_threat", "strategic_partner"], vcBacked: [], addedAt: "2026-12-12",
    titlePattern: /^(?!.*\bnats\b)(?=.*\bjetstream\b)(?=.*\b(?:ai|agents?|agentic|mcp|governance|raises?)\b)/i },
  { name: "Baselayer", beat: "Vertical AI", tier: 2, dealVector: ["competitive_threat"], vcBacked: ["M13"], addedAt: "2026-12-12" },
  { name: "WhiteMatter", beat: "Vertical AI", tier: 3, dealVector: ["competitive_threat"], vcBacked: [], addedAt: "2026-12-12",
    titlePattern: /\bwhitematter\b|\bquilr ?ai\b/i },
  { name: "Mint Security", beat: "Vertical AI", tier: 3, dealVector: ["competitive_threat"], vcBacked: ["Accel", "Dell Technologies Capital"], addedAt: "2026-12-12" },
  { name: "Mintive", beat: "Vertical AI", tier: 3, dealVector: ["competitive_threat"], vcBacked: ["Cowboy Ventures", "Coatue"], addedAt: "2026-12-12" },
  // Incumbent agent identity (Auth0 for AI Agents), the rival to Entra Agent ID.
  { name: "Okta", beat: "Vertical AI", tier: 2, dealVector: ["competitive_threat", "strategic_partner"], vcBacked: [], addedAt: "2026-12-12", domain: "okta.com",
    titlePattern: /^(?=.*\b(?:okta|auth0)\b)(?=.*\b(?:ai|agents?|agentic|mcp|non-human|llms?)\b)/i },
  // AI gateway sold through the Microsoft Marketplace. v2: Cloud & Hosting.
  { name: "TrueFoundry", beat: "AI Infrastructure", tier: 3, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: [], addedAt: "2026-12-12", domain: "truefoundry.com" },
  // Agent infrastructure (v2: Cloud & Hosting via legacy map)
  { name: "Linq", beat: "AI Infrastructure", tier: 2, dealVector: ["technology_dependency"], vcBacked: ["a16z"], addedAt: "2026-12-11",
    titlePattern: /^(?=.*\blinq\b)(?=.*\b(?:agents?|raises?|funding|series [a-z]|valuation|a16z|andreessen|horowitz)\b)/i },
  // Compute: chips, inference neoclouds, AI data centers (v2: Compute)
  { name: "Nuvacore", beat: "AI Infrastructure", tier: 2, dealVector: ["technology_dependency", "competitive_threat"], vcBacked: ["Sequoia", "Coatue", "Arm"], addedAt: "2026-12-11" },
  { name: "Ceres", beat: "AI Infrastructure", tier: 3, dealVector: ["technology_dependency"], vcBacked: ["Sequoia", "Maverick Silicon", "Micron"], addedAt: "2026-12-11", domain: "ceres.cc",
    titlePattern: /^(?=.*\bceres\b)(?=.*\b(?:photonic\w*|chips?|inference|ai|compute|opticore)\b)/i },
  { name: "General Compute", beat: "AI Infrastructure", tier: 3, dealVector: ["technology_dependency"], vcBacked: ["Blackbird"], addedAt: "2026-12-11",
    titlePattern: /^(?=.*\bgeneral compute\b)(?=.*\b(?:raises?|funding|series [a-z]|neoclouds?|startup|inference chips?)\b)/i },
  { name: "Giga Energy", beat: "AI Infrastructure", tier: 3, dealVector: ["technology_dependency"], vcBacked: [], addedAt: "2026-12-11" },
  { name: "Neysa", beat: "AI Infrastructure", tier: 3, dealVector: ["technology_dependency"], vcBacked: ["Blackstone"], addedAt: "2026-12-11" },
  // Physical AI
  { name: "TerraFirma", beat: "Physical AI", tier: 2, dealVector: ["technology_dependency"], vcBacked: ["Felicis", "Kleiner Perkins"], addedAt: "2026-12-11",
    titlePattern: /\bterrafirma\b/i },
  { name: "Leju Robotics", beat: "Physical AI", tier: 3, dealVector: ["competitive_threat"], vcBacked: [], addedAt: "2026-12-11",
    titlePattern: /\bleju\b/i },
  // Agent tooling: tool-calling auth for agents. v2: Cloud & Hosting (legacy map).
  { name: "Arcade", beat: "AI Infrastructure", tier: 2, dealVector: ["technology_dependency"], vcBacked: [], addedAt: "2026-12-07", domain: "arcade.dev",
    titlePattern: /^(?=.*\barcade(?:\.dev)?\b)(?=.*\b(?:agents?|mcp|tool[- ]calling|auth\w*)\b)/i },
  // ── Compute and infra refresh (2026-12-09) ─────────────────────────────
  // Heavily funded chip and early-stage compute companies, including mega seeds
  // from top-tier VCs. v2 beat: Compute (Arena: Models & Labs).
  // Chips
  { name: "SambaNova", beat: "AI Infrastructure", tier: 1, dealVector: ["competitive_threat", "potential_customer"], vcBacked: ["General Atlantic", "Vista Equity Partners"], addedAt: "2026-12-09", domain: "sambanova.ai" },
  { name: "Tenstorrent", beat: "AI Infrastructure", tier: 1, dealVector: ["competitive_threat", "potential_customer"], vcBacked: [], addedAt: "2026-12-09", domain: "tenstorrent.com" },
  { name: "MatX", beat: "AI Infrastructure", tier: 1, dealVector: ["competitive_threat", "potential_customer"], vcBacked: ["Jane Street", "Situational Awareness"], addedAt: "2026-12-09", domain: "matx.com" },
  { name: "Unconventional AI", beat: "AI Infrastructure", tier: 1, dealVector: ["competitive_threat", "technology_dependency"], vcBacked: ["a16z", "Lightspeed", "Sequoia"], addedAt: "2026-12-09", domain: "unconv.ai" },
  { name: "Positron AI", beat: "AI Infrastructure", tier: 2, dealVector: ["competitive_threat", "potential_customer"], vcBacked: ["NEA"], addedAt: "2026-12-09", domain: "positron.ai",
    titlePattern: /\bpositron ai\b|^(?=.*\bpositron\b)(?=.*\b(?:inference|chips?|asimov|atlas|raises|funding|valuation|series [a-z])\b)/i },
  { name: "d-Matrix", beat: "AI Infrastructure", tier: 2, dealVector: ["competitive_threat", "potential_customer"], vcBacked: ["Temasek", "M12"], addedAt: "2026-12-09", domain: "d-matrix.ai" },
  { name: "Lightmatter", beat: "AI Infrastructure", tier: 2, dealVector: ["technology_dependency"], vcBacked: ["GV"], addedAt: "2026-12-09", domain: "lightmatter.co" },
  { name: "Ayar Labs", beat: "AI Infrastructure", tier: 2, dealVector: ["technology_dependency"], vcBacked: ["NVIDIA", "AMD"], addedAt: "2026-12-09", domain: "ayarlabs.com" },
  { name: "Rebellions", beat: "AI Infrastructure", tier: 2, dealVector: ["competitive_threat"], vcBacked: [], addedAt: "2026-12-09", domain: "rebellions.ai",
    titlePattern: /^(?=.*\brebellions\b)(?=.*\b(?:ai|npus?|chips?|chipmaker|inference|ipo|kospi|sapeon)\b)/i },
  { name: "FuriosaAI", beat: "AI Infrastructure", tier: 2, dealVector: ["competitive_threat"], vcBacked: [], addedAt: "2026-12-09", domain: "furiosa.ai",
    titlePattern: /\bfuriosa(?: ?ai)?\b/i },
  { name: "OLIX", beat: "AI Infrastructure", tier: 3, dealVector: ["competitive_threat"], vcBacked: ["Arm"], addedAt: "2026-12-09" },
  { name: "Axelera AI", beat: "AI Infrastructure", tier: 3, dealVector: ["competitive_threat"], vcBacked: ["Innovation Industries"], addedAt: "2026-12-09", domain: "axelera.ai" },
  // Inference clouds, orchestration and networking
  { name: "Marlowe", beat: "AI Infrastructure", tier: 1, dealVector: ["potential_customer", "competitive_threat"], vcBacked: ["Accel", "Eclipse Ventures", "Altimeter"], addedAt: "2026-12-09", domain: "marlowe.ai",
    titlePattern: /\bmarlowe ai\b|^(?=.*\bmarlowe\b)(?=.*\b(?:ai|inference|chips?|data ?cent(?:er|re)s?|etched|amd|dan lewis|seed)\b)/i },
  { name: "Callosum", beat: "AI Infrastructure", tier: 2, dealVector: ["technology_dependency", "potential_customer"], vcBacked: ["Atomico", "DCVC", "Plural"], addedAt: "2026-12-09", domain: "callosum.com",
    titlePattern: /^(?!.*\bcorpus callosum\b)(?=.*\bcallosum\b)/i },
  { name: "Nexthop AI", beat: "AI Infrastructure", tier: 2, dealVector: ["technology_dependency"], vcBacked: ["Lightspeed"], addedAt: "2026-12-09", domain: "nexthop.ai",
    titlePattern: /\bnexthop(?: ai)?\b/i },
  { name: "Perimeter Compute", beat: "AI Infrastructure", tier: 3, dealVector: ["potential_customer"], vcBacked: ["Prelude Ventures", "Jane Street"], addedAt: "2026-12-09" },
  { name: "Tigris Data", beat: "AI Infrastructure", tier: 3, dealVector: ["technology_dependency"], vcBacked: [], addedAt: "2026-12-09", domain: "tigrisdata.com" },
  // Model evaluation: the public leaderboard labs launch against.
  { name: "Arena", beat: "AI Labs", tier: 2, dealVector: ["technology_dependency"], vcBacked: ["Khosla Ventures", "Lightspeed"], addedAt: "2026-12-09", domain: "arena.ai",
    titlePattern: /\blm ?arena\b|\barena\.ai\b|^(?=.*\barena\b)(?=.*\b(?:leaderboard|model rankings?|ai models?|lmsys|khosla)\b)/i },
  // ── Developer platform partner layer (2026-12-09) ───────────────────────
  // Where AI-built apps get their data, auth, sandboxes and dev workflow, plus the
  // coding-agent and IDE ecosystem around GitHub. Incumbents and common words need
  // an AI cue so their security headlines stay excluded.
  // App builders. v2: Agentic Dev.
  { name: "Framer", beat: "Vertical AI", tier: 2, dealVector: ["strategic_partner", "potential_customer"], vcBacked: ["Atomico"], addedAt: "2026-12-09", domain: "framer.com",
    titlePattern: /\bframer\b(?!s)/i },
  { name: "Rork", beat: "Vertical AI", tier: 3, dealVector: ["strategic_partner", "potential_customer"], vcBacked: ["Left Lane Capital", "a16z"], addedAt: "2026-12-09", domain: "rork.com" },
  { name: "Builder.io", beat: "Vertical AI", tier: 3, dealVector: ["strategic_partner", "potential_customer"], vcBacked: [], addedAt: "2026-12-09", domain: "builder.io" },
  // Coding agents, IDEs and the GitHub ecosystem. v2: Agentic Dev.
  { name: "GitLab", beat: "Vertical AI", tier: 1, dealVector: ["competitive_threat", "strategic_partner"], vcBacked: [], addedAt: "2026-12-09", domain: "gitlab.com",
    titlePattern: /^(?=.*\bgitlab\b)(?=.*\b(?:ai|agents?|agentic|copilot|llms?|models?|mcp|coding|vibe[- ]coding|duo|devsecops|code review)\b)/i },
  { name: "JetBrains", beat: "Vertical AI", tier: 1, dealVector: ["strategic_partner", "potential_customer"], vcBacked: [], addedAt: "2026-12-09", domain: "jetbrains.com",
    titlePattern: /^(?=.*\bjetbrains\b)(?=.*\b(?:ai|agents?|agentic|copilot|llms?|models?|mcp|coding|vibe[- ]coding|junie|air|ide|acp|kotlin)\b)/i },
  { name: "Sourcegraph", beat: "Vertical AI", tier: 2, dealVector: ["competitive_threat", "strategic_partner"], vcBacked: [], addedAt: "2026-12-09", domain: "sourcegraph.com",
    titlePattern: /\bsourcegraph\b|\bamp code\b|^(?=.*\bamp\b)(?=.*\bcoding agents?\b)/i },
  { name: "Atlassian", beat: "Vertical AI", tier: 2, dealVector: ["competitive_threat", "strategic_partner"], vcBacked: [], addedAt: "2026-12-09", domain: "atlassian.com",
    titlePattern: /^(?=.*\batlassian\b)(?=.*\b(?:ai|agents?|agentic|copilot|llms?|models?|mcp|coding|vibe[- ]coding|rovo|bitbucket|jira)\b)/i },
  { name: "Linear", beat: "Vertical AI", tier: 2, dealVector: ["strategic_partner", "potential_customer"], vcBacked: ["Accel", "Sequoia"], addedAt: "2026-12-09", domain: "linear.app",
    titlePattern: /\blinear\.app\b|^(?=.*\blinear\b)(?=.*\b(?:issue track\w*|coding agents?|agents? (?:in|for) linear|cursor|codex|claude code|copilot|product development)\b)/i },
  { name: "Qodo", beat: "Vertical AI", tier: 2, dealVector: ["competitive_threat", "strategic_partner"], vcBacked: ["Susa Ventures", "TLV Partners"], addedAt: "2026-12-09", domain: "qodo.ai" },
  { name: "Kilo Code", beat: "Vertical AI", tier: 3, dealVector: ["competitive_threat", "strategic_partner"], vcBacked: [], addedAt: "2026-12-09", domain: "kilocode.ai" },
  { name: "Zed", beat: "Vertical AI", tier: 3, dealVector: ["competitive_threat", "strategic_partner"], vcBacked: ["Sequoia"], addedAt: "2026-12-09", domain: "zed.dev",
    titlePattern: /\bzed (?:editor|industries)\b|\bzed\.dev\b|^(?=.*\bzed\b)(?=.*\b(?:editor|ide|acp|coding agents?)\b)/i },
  { name: "Snyk", beat: "Vertical AI", tier: 2, dealVector: ["strategic_partner", "potential_customer"], vcBacked: [], addedAt: "2026-12-09", domain: "snyk.io",
    titlePattern: /^(?=.*\bsnyk\b)(?=.*\b(?:ai|agents?|agentic|copilot|llms?|models?|mcp|coding|vibe[- ]coding|ai-generated code|vibe-coded)\b)/i },
  { name: "Harness", beat: "Vertical AI", tier: 2, dealVector: ["competitive_threat", "strategic_partner"], vcBacked: [], addedAt: "2026-12-09", domain: "harness.io",
    titlePattern: /\bharness\.io\b|^(?=.*\bharness\b)(?=.*\b(?:augment|devops|ci\/cd|software delivery|raises|valuation)\b)/i },
  { name: "JFrog", beat: "Vertical AI", tier: 3, dealVector: ["strategic_partner", "potential_customer"], vcBacked: [], addedAt: "2026-12-09", domain: "jfrog.com",
    titlePattern: /^(?=.*\bjfrog\b)(?=.*\b(?:ai|agents?|agentic|copilot|llms?|models?|mcp|coding|vibe[- ]coding)\b)/i },
  { name: "Postman", beat: "Vertical AI", tier: 3, dealVector: ["strategic_partner", "potential_customer"], vcBacked: [], addedAt: "2026-12-09", domain: "postman.com",
    titlePattern: /^(?=.*\bpostman\b)(?=.*\b(?:ai|agents?|agentic|copilot|llms?|models?|mcp|coding|vibe[- ]coding|apis?)\b)/i },
  // Data, auth, sandboxes and agent backends for AI-built apps. v2: Cloud & Hosting.
  { name: "Neon", beat: "AI Infrastructure", tier: 2, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: ["Databricks"], addedAt: "2026-12-09", domain: "neon.com",
    titlePattern: /^(?=.*\bneon\b)(?=.*\b(?:postgres|database|databricks|serverless|lakebase)\b)/i },
  { name: "MongoDB", beat: "AI Infrastructure", tier: 2, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: [], addedAt: "2026-12-09", domain: "mongodb.com",
    titlePattern: /^(?=.*\bmongodb\b)(?=.*\b(?:ai|agents?|agentic|copilot|llms?|models?|mcp|coding|vibe[- ]coding|atlas|vector|database|azure)\b)/i },
  { name: "Redis", beat: "AI Infrastructure", tier: 2, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: [], addedAt: "2026-12-09", domain: "redis.io",
    titlePattern: /^(?=.*\bredis\b)(?=.*\b(?:ai|agents?|agentic|copilot|llms?|models?|mcp|coding|vibe[- ]coding|vector|cache|azure|langcache)\b)/i },
  { name: "Convex", beat: "AI Infrastructure", tier: 2, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: ["Insight Partners", "a16z"], addedAt: "2026-12-09", domain: "convex.dev",
    titlePattern: /\bconvex\.dev\b|^(?=.*\bconvex\b)(?!.*\bconvex (?:optimi[sz]ation|hull|function|set)s?\b)(?=.*\b(?:backend|database|raises|series [a-z]|agents?|ai)\b)/i },
  { name: "Clerk", beat: "AI Infrastructure", tier: 2, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: [], addedAt: "2026-12-09", domain: "clerk.com",
    titlePattern: /\bclerk\.(?:com|dev)\b|^(?=.*\bclerk\b)(?=.*\b(?:auth\w*|sign-in|login|developers?|raises|series [a-z])\b)(?!.*\bcounty clerk\b)/i },
  { name: "Turso", beat: "AI Infrastructure", tier: 3, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: [], addedAt: "2026-12-09", domain: "turso.tech" },
  { name: "Xata", beat: "AI Infrastructure", tier: 3, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: [], addedAt: "2026-12-09", domain: "xata.io" },
  { name: "Docker", beat: "AI Infrastructure", tier: 2, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: [], addedAt: "2026-12-09", domain: "docker.com",
    titlePattern: /^(?=.*\bdocker\b)(?=.*\b(?:ai|agents?|agentic|copilot|llms?|models?|mcp|coding|vibe[- ]coding|sandbox(?:es)?|mcp toolkit|model runner)\b)/i },
  { name: "Freestyle", beat: "AI Infrastructure", tier: 3, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: [], addedAt: "2026-12-09", domain: "freestyle.sh",
    titlePattern: /\bfreestyle\.sh\b|^(?=.*\bfreestyle\b)(?=.*\b(?:sandbox(?:es)?|vms?|coding agents?|app builders?|raises|seed)\b)/i },
  { name: "Runloop", beat: "AI Infrastructure", tier: 3, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: [], addedAt: "2026-12-09", domain: "runloop.ai" },
  { name: "Northflank", beat: "AI Infrastructure", tier: 3, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: [], addedAt: "2026-12-09", domain: "northflank.com" },
  { name: "Inngest", beat: "AI Infrastructure", tier: 3, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: ["a16z", "Notable Capital"], addedAt: "2026-12-09", domain: "inngest.com" },
  { name: "Mastra", beat: "AI Infrastructure", tier: 3, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: ["Spark Capital"], addedAt: "2026-12-09", domain: "mastra.ai" },
  { name: "Composio", beat: "AI Infrastructure", tier: 3, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: ["Lightspeed"], addedAt: "2026-12-09", domain: "composio.dev" },

  // ── Seat-relevant category sweep (2026-12-12) ──────────────────────────
  // Six layers around Azure PaaS and GitHub Copilot that were thin. Checked with
  // Exa first; left out because acquired or shut down in 2026: Augment Code
  // (Harness, already cued), Continue and Graphite's parent deal (Cursor), Roo Code
  // (shut), Stainless (Anthropic, wound down), Chroma (Replit), Galileo (Cisco),
  // Portkey (Palo Alto Networks), Patronus (platform retired), Confluent (IBM).
  // Acquirers with AI cues carry the old names in their patterns.
  //
  // Data layer: where AI apps keep data; Cosmos DB, Azure Postgres and Fabric
  // compete here. v2: Cloud & Hosting (legacy map).
  { name: "Snowflake", beat: "AI Infrastructure", tier: 1, dealVector: ["competitive_threat", "strategic_partner"], vcBacked: [], addedAt: "2026-12-12", domain: "snowflake.com",
    titlePattern: /^(?=.*\bsnowflake\b)(?=.*\b(?:ai|agents?|agentic|cortex|data|database|postgres|cloud|earnings|stock|shares|revenue|acquires?|acquisition|summit|databricks|openai|anthropic|microsoft|azure)\b)/i },
  { name: "ClickHouse", beat: "AI Infrastructure", tier: 2, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: [], addedAt: "2026-12-12", domain: "clickhouse.com",
    titlePattern: /\bclickhouse\b|\blangfuse\b/i },
  { name: "Elastic", beat: "AI Infrastructure", tier: 2, dealVector: ["technology_dependency", "competitive_threat"], vcBacked: [], addedAt: "2026-12-12", domain: "elastic.co",
    titlePattern: /^(?=.*\belastic(?:search)?\b)(?=.*\b(?:ai|agents?|agentic|llms?|vector|mcp|genai)\b)/i },
  { name: "IBM", beat: "AI Infrastructure", tier: 2, dealVector: ["competitive_threat", "strategic_partner"], vcBacked: [], addedAt: "2026-12-12", domain: "ibm.com",
    titlePattern: /\bwatsonx\b|^(?=.*\b(?:ibm|confluent)\b)(?=.*\b(?:ai|agents?|agentic|granite|llms?|models?|kafka|data streaming|real-time data)\b)/i },
  { name: "Qdrant", beat: "AI Infrastructure", tier: 3, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: ["AVP", "Spark Capital"], addedAt: "2026-12-12", domain: "qdrant.tech" },
  { name: "turbopuffer", beat: "AI Infrastructure", tier: 3, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: [], addedAt: "2026-12-12", domain: "turbopuffer.com" },
  { name: "MotherDuck", beat: "AI Infrastructure", tier: 3, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: ["a16z", "Felicis"], addedAt: "2026-12-12", domain: "motherduck.com" },
  { name: "Prisma", beat: "AI Infrastructure", tier: 3, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: [], addedAt: "2026-12-12", domain: "prisma.io",
    titlePattern: /\bprisma (?:postgres|orm)\b|^(?=.*\bprisma\b)(?!.*\bprisma (?:airs|cloud|access|sase)\b)(?=.*\b(?:postgres|orm|typescript|database|raises?)\b)/i },
  { name: "Upstash", beat: "AI Infrastructure", tier: 3, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: [], addedAt: "2026-12-12", domain: "upstash.com" },
  // Hosting rivals to App Service and Container Apps. v2: Cloud & Hosting (legacy map).
  // Render raised $100M at $1.5B (2/17) as the runtime for AI-built apps. "Render" is a
  // verb and a crypto token, so it needs a funding or platform cue.
  { name: "Render", beat: "AI Infrastructure", tier: 2, dealVector: ["competitive_threat", "strategic_partner"], vcBacked: ["Georgian", "Bessemer", "General Catalyst"], addedAt: "2026-12-12", domain: "render.com",
    titlePattern: /\brender\.com\b|\b(?:deploys?|deployed|hosted|runs?) on render\b|^(?!.*\brender (?:network|token)\b)(?!.*\brndr\b)(?=.*\brender\b)(?=.*\b(?:raises|valuation|series [a-z]|heroku|paas|cloud runtime|cloud platform|developer platform|developer cloud)\b)/i },
  { name: "DigitalOcean", beat: "AI Infrastructure", tier: 2, dealVector: ["competitive_threat", "strategic_partner"], vcBacked: [], addedAt: "2026-12-12", domain: "digitalocean.com" },
  { name: "Vultr", beat: "AI Infrastructure", tier: 3, dealVector: ["competitive_threat", "strategic_partner"], vcBacked: ["AMD Ventures", "LuminArx"], addedAt: "2026-12-12", domain: "vultr.com" },
  { name: "Heroku", beat: "AI Infrastructure", tier: 3, dealVector: ["competitive_threat"], vcBacked: [], addedAt: "2026-12-12", domain: "heroku.com" },
  { name: "Akamai", beat: "AI Infrastructure", tier: 3, dealVector: ["competitive_threat", "strategic_partner"], vcBacked: [], addedAt: "2026-12-12", domain: "akamai.com",
    titlePattern: /^(?=.*\bakamai\b)(?=.*\b(?:ai|inference|compute|gpus?|agents?|agentic|llms?|nvidia|anthropic|openai)\b)/i },
  { name: "Fastly", beat: "AI Infrastructure", tier: 3, dealVector: ["competitive_threat", "strategic_partner"], vcBacked: [], addedAt: "2026-12-12", domain: "fastly.com",
    titlePattern: /^(?=.*\bfastly\b)(?=.*\b(?:ai|inference|compute|gpus?|agents?|agentic|llms?|nvidia|anthropic|openai)\b)/i },
  // Coding agents and dev workflow around Copilot. v2: Agentic Dev.
  { name: "Blitzy", beat: "Vertical AI", tier: 2, dealVector: ["competitive_threat", "strategic_partner"], vcBacked: ["Northzone", "PSG", "Battery Ventures"], addedAt: "2026-12-12", domain: "blitzy.com" },
  { name: "OpenHands", beat: "Vertical AI", tier: 3, dealVector: ["competitive_threat", "strategic_partner"], vcBacked: ["Madrona", "Menlo Ventures"], addedAt: "2026-12-12", domain: "openhands.dev",
    titlePattern: /\bopenhands\b|\ball hands ai\b/i },
  { name: "Tessl", beat: "Vertical AI", tier: 3, dealVector: ["competitive_threat", "strategic_partner"], vcBacked: ["Index Ventures", "Accel"], addedAt: "2026-12-12", domain: "tessl.io" },
  // Cursor-owned since 12/2025 but still its own brand. Graphite is also a mineral.
  { name: "Graphite", beat: "Vertical AI", tier: 3, dealVector: ["competitive_threat", "strategic_partner"], vcBacked: [], addedAt: "2026-12-12", domain: "graphite.dev",
    titlePattern: /\bgraphite\.dev\b|^(?=.*\bgraphite\b)(?!.*\b(?:mine|mines|mining|anodes?|battery|batteries|electrodes?|graphene|ore)\b)(?=.*\b(?:code review|pull requests?|cursor|developers?|stacked diffs?)\b)/i },
  { name: "QA Wolf", beat: "Vertical AI", tier: 3, dealVector: ["strategic_partner", "potential_customer"], vcBacked: [], addedAt: "2026-12-12", domain: "qawolf.com" },
  { name: "Momentic", beat: "Vertical AI", tier: 3, dealVector: ["strategic_partner", "potential_customer"], vcBacked: ["Standard Capital", "Dropbox Ventures"], addedAt: "2026-12-12", domain: "momentic.ai" },
  { name: "Mintlify", beat: "Vertical AI", tier: 3, dealVector: ["strategic_partner", "potential_customer"], vcBacked: ["a16z", "Salesforce Ventures"], addedAt: "2026-12-12", domain: "mintlify.com" },
  { name: "Speakeasy", beat: "Vertical AI", tier: 3, dealVector: ["strategic_partner", "potential_customer"], vcBacked: [], addedAt: "2026-12-12", domain: "speakeasy.com",
    titlePattern: /\bspeakeasy\.com\b|^(?=.*\bspeakeasy\b)(?=.*\b(?:apis?|sdks?|mcp|agents?|gram|raises|series [a-z])\b)/i },
  // Sovereign AI and capacity deals. v2: Compute.
  // G42/Core42: Microsoft invested $1.5B (2024). Ex-bitcoin miners now lease AI
  // capacity to hyperscalers (Cipher: 300 MW to AWS, 300 MW to Fluidstack/Google).
  { name: "G42", beat: "AI Infrastructure", tier: 1, dealVector: ["strategic_partner", "potential_customer"], vcBacked: ["Microsoft", "MGX"], addedAt: "2026-12-12", domain: "g42.ai",
    titlePattern: /\bg42\b|\bcore42\b/i },
  { name: "SoftBank", beat: "AI Infrastructure", tier: 1, dealVector: ["strategic_partner", "competitive_threat"], vcBacked: [], addedAt: "2026-12-12", domain: "softbank.jp" },
  { name: "Applied Digital", beat: "AI Infrastructure", tier: 2, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: [], addedAt: "2026-12-12", domain: "applieddigital.com",
    titlePattern: /\bapplied digital\b(?! (?:skills?|technolog\w*|transformation|marketing|learning|media)\b)/i },
  { name: "Cipher Digital", beat: "AI Infrastructure", tier: 2, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: [], addedAt: "2026-12-12", domain: "cipherdigital.com",
    titlePattern: /\bcipher (?:digital|mining)\b/i },
  { name: "TeraWulf", beat: "AI Infrastructure", tier: 2, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: [], addedAt: "2026-12-12", domain: "terawulf.com" },
  { name: "Galaxy Digital", beat: "AI Infrastructure", tier: 3, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: [], addedAt: "2026-12-12", domain: "galaxy.com",
    titlePattern: /\bgalaxy digital\b|^(?=.*\bgalaxy\b)(?=.*\bhelios\b)(?=.*\b(?:data cent(?:er|re)s?|coreweave|ai|hpc)\b)/i },
  // LLM observability, evals and gateways: the incumbents bought this layer in 2026
  // (Cisco/Splunk took Galileo, Palo Alto took Portkey, ClickHouse took Langfuse).
  // Foundry observability competes. Incumbents need an AI cue so their security
  // headlines stay excluded. v2: Cloud & Hosting (Palo Alto: Enterprise Agents).
  { name: "Datadog", beat: "AI Infrastructure", tier: 2, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: [], addedAt: "2026-12-12", domain: "datadoghq.com",
    titlePattern: /^(?=.*\bdatadog\b)(?=.*\b(?:ai|agents?|agentic|llms?|observability|mcp|bits ai|evals?)\b)/i },
  { name: "Cisco", beat: "AI Infrastructure", tier: 2, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: [], addedAt: "2026-12-12", domain: "cisco.com",
    titlePattern: /^(?=.*\b(?:cisco|splunk)\b)(?=.*\b(?:ai|agents?|agentic|llms?|galileo|gpus?|nvidia|silicon one|data cent(?:er|re)s?)\b)/i },
  { name: "Palo Alto Networks", beat: "Vertical AI", tier: 2, dealVector: ["competitive_threat", "strategic_partner"], vcBacked: [], addedAt: "2026-12-12", domain: "paloaltonetworks.com",
    titlePattern: /^(?=.*\bpalo alto networks\b)(?=.*\b(?:ai|agents?|agentic|llms?|mcp|prisma airs|portkey|ai gateway)\b)/i },
  { name: "Not Diamond", beat: "AI Infrastructure", tier: 3, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: ["Defy"], addedAt: "2026-12-12", domain: "notdiamond.ai",
    titlePattern: /^(?=.*\bnot ?diamond\b)(?=.*\b(?:ai|models?|router|routing|llms?|raises|agents?)\b)/i },
  // Voice and real-time AI: Azure AI Speech and Voice Live compete. LiveKit runs
  // ChatGPT voice mode. v2: Cloud & Hosting (Sesame, Hume: Models & Labs).
  { name: "Deepgram", beat: "AI Infrastructure", tier: 2, dealVector: ["technology_dependency", "competitive_threat"], vcBacked: ["AVP", "Madrona"], addedAt: "2026-12-12", domain: "deepgram.com" },
  { name: "LiveKit", beat: "AI Infrastructure", tier: 2, dealVector: ["technology_dependency", "strategic_partner"], vcBacked: ["Index Ventures", "Altimeter", "Redpoint"], addedAt: "2026-12-12", domain: "livekit.io" },
  { name: "Sesame", beat: "AI Labs", tier: 3, dealVector: ["competitive_threat"], vcBacked: ["Sequoia", "Spark Capital"], addedAt: "2026-12-12", domain: "sesame.com",
    titlePattern: /\bsesame ai\b|^(?!.*\bsesame street\b)(?=.*\bsesame\b)(?=.*\b(?:voice|ai|glasses|companion|iribe|raises|series [a-z])\b)/i },
  // CEO and engineers went to Google DeepMind (1/2026, licensing deal). The company
  // stays independent but ended its TTS and EVI APIs on 11/13; it now sells voice
  // data, evals and post-training to labs.
  { name: "Hume AI", beat: "AI Labs", tier: 3, dealVector: ["technology_dependency"], vcBacked: ["Aegis Ventures"], addedAt: "2026-12-12", domain: "hume.ai",
    titlePattern: /\bhume ai\b|^(?=.*\bhume\b)(?=.*\b(?:voice|evi|empathic|emotion\w*|octave)\b)/i },
];

export function getStaticCompanyNames(beat?: Beat): string[] {
  return (beat ? COMPANIES.filter(c => c.beat === beat) : COMPANIES).map(c => c.name);
}

export async function getCompanyNames(beat?: Beat): Promise<string[]> {
  const staticNames = getStaticCompanyNames(beat);
  if (!KV_CONFIGURED) return staticNames;
  try {
    // Fast path: read a single index key maintained by storeDiscoveredCompanies.
    const indexed = await kv.get<string[]>(DISCOVERED_INDEX_KEY);
    if (indexed && indexed.length > 0) {
      return [...new Set([...staticNames, ...indexed])];
    }
    // Cold path (index missing or empty): rebuild it by scanning, write it back.
    const keys = await kv.keys("discovered:*");
    const relevantKeys = keys.filter(k => k !== DISCOVERED_INDEX_KEY);
    if (relevantKeys.length === 0) return staticNames;
    const discovered = await Promise.all(relevantKeys.map(k => kv.get<DiscoveredCompany>(k)));
    const dynamicNames = discovered.filter(Boolean).map(d => d!.name);
    if (dynamicNames.length > 0) {
      try { await kv.set(DISCOVERED_INDEX_KEY, dynamicNames); } catch {}
    }
    return [...new Set([...staticNames, ...dynamicNames])];
  } catch {
    return staticNames;
  }
}

export function getCompanyContext(beat: Beat): string {
  return COMPANIES
    .filter(c => c.beat === beat && c.tier <= 2)
    .map(c => `${c.name}: ${c.dealVector.join(", ")}`)
    .join("\n");
}

// Normalize: lowercase, collapse whitespace, drop punctuation.
// "Hugging-Face" → "hugging face", "Exa Labs" → "exa labs".
function normalizeForMatch(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Tokens shorter than this length are not considered safe to standalone-match.
// Avoids "AI" matching "AI21 Labs", "ML" matching anything, etc.
const MIN_MATCH_LEN = 3;

/**
 * Resolve an arbitrary tag (whatever Gemini returned, e.g. "Exa Labs") to a
 * canonical tracked company name (e.g. "Exa") when possible. Matches in order:
 *   1. case-insensitive exact
 *   2. normalized exact (whitespace/punctuation collapsed)
 *   3. word-boundary prefix: tag starts with canonical name + space (catches
 *      "Exa Labs" → "Exa") provided canonical name is >= MIN_MATCH_LEN
 * Only matches against COMPANIES, not DOMAIN_ALIASES — so "Google DeepMind"
 * won't collapse to "Google" (Google lives only in aliases).
 * Returns the input tag unchanged if no match.
 */
export function resolveCanonicalCompanyName(tag: string): string {
  const lowered = tag.toLowerCase();
  for (const c of COMPANIES) {
    if (c.name.toLowerCase() === lowered) return c.name;
  }
  const normTag = normalizeForMatch(tag);
  if (normTag.length === 0) return tag;
  for (const c of COMPANIES) {
    if (normalizeForMatch(c.name) === normTag) return c.name;
  }
  for (const c of COMPANIES) {
    const normCanon = normalizeForMatch(c.name);
    if (normCanon.length < MIN_MATCH_LEN) continue;
    if (normTag.startsWith(normCanon + " ")) return c.name;
  }
  return tag;
}
