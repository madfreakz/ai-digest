// Harvest classifier (Digest v2, 2g): one Jev call per new pool article decides
// keep/drop on value shift and routes it to a beat. Mark's decisions from the
// 2026-12-07 Jev readout: keep threshold P(meaningful+) >= 0.7 (not 0.8), a
// deterministic noise filter runs first (lib/filters.ts harvestNoiseReason),
// and Jev's "excluded industry" answer is not asked or used: the deterministic
// filter and the scoring LLM own exclusion. Deal-ness never admits a story.
//
// Never throws: a failed or timed-out call comes back as { error } and the
// harvest retries that article on its next run.

import { BEATS, type Beat, type BeatSpec } from "./beats";
import { DECISIONS_URL, JEV_MODEL, SHIFT_LEVELS, VALUE_TO_CRITERIA } from "./jev-shadow";

const CALL_TIMEOUT_MS = 15_000;
const CONCURRENCY = 10;

const UNRELATED = "unrelated";
const beatKey = (slug: string) => slug.replace(/-/g, "_");

export interface BeatRouting {
  criteria: Record<string, string>; // Jev choice key -> description
  keyToName: Map<string, string>;
}

/** Jev's beat choice for a beat list. The live harvest uses BEATS; eval-v2 passes the six-beat draft. */
export function beatRouting(specs: readonly BeatSpec[]): BeatRouting {
  return {
    criteria: {
      ...Object.fromEntries(specs.map(b => [beatKey(b.slug), b.description])),
      [UNRELATED]: "Not about AI, robotics, or AI infrastructure at all",
    },
    keyToName: new Map(specs.map(b => [beatKey(b.slug), b.name])),
  };
}

const CURRENT_ROUTING = beatRouting(BEATS);
export const HARVEST_BEAT_CRITERIA = CURRENT_ROUTING.criteria;

export interface ClassifyInput {
  url: string; // pool key (normalized)
  title: string;
  source: string;
  publishedAt: string;
  excerpt: string; // already sanitized
}

export interface HarvestVerdict {
  shiftProbs: number[]; // P(level 0..3), SHIFT_LEVELS order
  leverage: number; // P(changes who holds leverage)
  valueTo: string; // VALUE_TO_CRITERIA key
  beat: Beat | null; // null = unrelated to AI (with a custom routing, a name from that beat list)
  beatProbs: Record<string, number>;
}

export type ClassifyResult = { verdict: HarvestVerdict; cost: number } | { error: string };

export interface HarvestGate {
  structural: number;
  meaningful: number;
  leverageProb: number;
  leverageMeaningful: number;
}

export const HARVEST_GATE: HarvestGate = {
  structural: 0.5,
  meaningful: 0.7,
  leverageProb: 0.5,
  leverageMeaningful: 0.5,
};

export const pStructuralOf = (v: HarvestVerdict) => v.shiftProbs[3] ?? 0;
export const pMeaningfulOf = (v: HarvestVerdict) => (v.shiftProbs[2] ?? 0) + (v.shiftProbs[3] ?? 0);

export function harvestWouldKeep(v: HarvestVerdict, g: HarvestGate = HARVEST_GATE): boolean {
  if (!v.beat) return false;
  return (
    pStructuralOf(v) >= g.structural ||
    pMeaningfulOf(v) >= g.meaningful ||
    (v.leverage >= g.leverageProb && pMeaningfulOf(v) >= g.leverageMeaningful)
  );
}

export function buildClassifyRequest(a: ClassifyInput, routing: BeatRouting = CURRENT_ROUTING) {
  return {
    model: JEV_MODEL,
    state: {
      title: a.title,
      source: a.source,
      published: a.publishedAt.slice(0, 10),
      excerpt: a.excerpt,
    },
    questions: {
      shift: {
        type: "score",
        instructions:
          "How much does the news in `title` and `excerpt` change ecosystem strategy and where value accrues across " +
          "the AI stack (frontier models, compute and infrastructure, developer tooling, applications, robotics)?",
        criteria: [...SHIFT_LEVELS],
      },
      leverage: {
        type: "noul",
        instructions:
          "Does the news in `excerpt` change who holds leverage, meaning pricing power, distribution, switching " +
          "costs, or a moat, between companies or between layers of the AI stack?",
      },
      valueTo: {
        type: "choice",
        instructions: "If the news in `excerpt` shifts where value accrues in the AI stack, toward whom does it move?",
        criteria: VALUE_TO_CRITERIA,
      },
      beat: {
        type: "choice",
        instructions: "Which area of AI is the story in `title` and `excerpt` mainly about?",
        criteria: routing.criteria,
      },
    },
  };
}

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

export function parseClassifyResponse(body: unknown, routing: BeatRouting = CURRENT_ROUTING): HarvestVerdict {
  const answers = (body as { answers?: Record<string, Record<string, unknown>> })?.answers;
  if (!answers) throw new Error("no answers in response");
  const shiftRaw = (answers.shift?.probabilities ?? {}) as Record<string, unknown>;
  const shiftProbs = SHIFT_LEVELS.map((_, i) => num(shiftRaw[String(i)]) ?? 0);
  const leverage = num(answers.leverage?.noul);
  const valueTo = answers.valueTo?.choice;
  const beatChoice = answers.beat?.choice;
  if (
    num(answers.shift?.score) === null || leverage === null ||
    typeof valueTo !== "string" || typeof beatChoice !== "string"
  ) {
    throw new Error("missing or refused answer");
  }
  // Index probabilities by key, not position: Jev's key order varies between calls.
  const beatRaw = (answers.beat?.probabilities ?? {}) as Record<string, unknown>;
  const beatProbs = Object.fromEntries(Object.keys(routing.criteria).map(k => [k, num(beatRaw[k]) ?? 0]));
  return {
    shiftProbs,
    leverage,
    valueTo,
    beat: (routing.keyToName.get(beatChoice) ?? null) as Beat | null,
    beatProbs,
  };
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

async function classifyOne(
  a: ClassifyInput,
  apiKey: string,
  fetchImpl: FetchLike,
  signal: AbortSignal,
  routing: BeatRouting,
): Promise<ClassifyResult> {
  try {
    const res = await fetchImpl(DECISIONS_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(buildClassifyRequest(a, routing)),
      signal,
    });
    if (!res.ok) return { error: `HTTP ${res.status}` };
    const body = await res.json();
    const cost = num((body as { usage?: { cost?: unknown } })?.usage?.cost) ?? 0;
    return { verdict: parseClassifyResponse(body, routing), cost };
  } catch (err) {
    return { error: err instanceof Error ? err.message.slice(0, 120) : String(err).slice(0, 120) };
  }
}

/** Classify every article within `budgetMs`. Never throws. */
export async function classifyWithJev(
  articles: ClassifyInput[],
  opts: { fetchImpl?: FetchLike; timeoutMs?: number; budgetMs: number; apiKey?: string; beats?: readonly BeatSpec[] },
): Promise<Map<string, ClassifyResult>> {
  const out = new Map<string, ClassifyResult>();
  const apiKey = opts.apiKey ?? process.env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) {
    for (const a of articles) out.set(a.url, { error: "OPENROUTER_API_KEY not set" });
    return out;
  }
  const fetchImpl = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? CALL_TIMEOUT_MS;
  const budget = AbortSignal.timeout(opts.budgetMs);
  const routing = opts.beats ? beatRouting(opts.beats) : CURRENT_ROUTING;
  let next = 0;
  const worker = async () => {
    while (next < articles.length) {
      const a = articles[next++];
      if (budget.aborted) {
        out.set(a.url, { error: "classify budget exceeded" });
        continue;
      }
      out.set(a.url, await classifyOne(a, apiKey, fetchImpl, AbortSignal.any([budget, AbortSignal.timeout(timeoutMs)]), routing));
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, articles.length) }, worker));
  return out;
}
