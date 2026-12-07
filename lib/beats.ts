// Single source of truth for the digest's beats. Every beat list, enum,
// color map, display order and prompt phrase derives from BEATS, so a
// taxonomy change is a config change here (Digest v2 plan, section 2a).
//
// No imports: client components (UpdatedBeatSection) import this file, so it
// must never pull in server libraries.

export interface BeatSpec {
  name: string;
  /** Section anchor and URL fragment, e.g. /#physical-ai */
  slug: string;
  /** Beat accent color; every one is 4.8:1 or better as text on a 9% tint of itself. */
  color: string;
  /** Position on the site, in the email and in the weekly rollup (0 = first). */
  order: number;
  /** Hour (UTC) of the beat's refresh cron in vercel.json. */
  cronHourUtc: number;
  /** What belongs in the beat, in plain words. The harvest classifier (Jev) routes on it. */
  description: string;
}

// Canonical order. It is also the order of every schema enum.
export const BEATS = [
  {
    name: "Physical AI", slug: "physical-ai", color: "#1B3A6B", order: 3, cronHourUtc: 10,
    description: "Robotics, humanoids, autonomous vehicles and machines, embodied AI, and the models and hardware behind them",
  },
  {
    name: "AI Infrastructure", slug: "ai-infrastructure", color: "#0369a1", order: 2, cronHourUtc: 11,
    description: "Compute, GPUs and chips, data centers, cloud, inference and training platforms, and developer tooling for AI",
  },
  {
    name: "AI Labs", slug: "ai-labs", color: "#6d28d9", order: 0, cronHourUtc: 12,
    description: "AI model labs and their models, products, research, business, and leadership (OpenAI, Anthropic, Google DeepMind, Meta, xAI, Mistral, and others)",
  },
  {
    name: "Vertical AI", slug: "vertical-ai", color: "#065f46", order: 1, cronHourUtc: 13,
    description: "AI applications and companies built for a specific industry or job function",
  },
] as const satisfies readonly BeatSpec[];

export type Beat = (typeof BEATS)[number]["name"];

/** Beat names in canonical order, typed as a non-empty tuple for z.enum. */
export const BEAT_NAMES = BEATS.map(b => b.name) as unknown as [Beat, ...Beat[]];

/** Beat names in display order (site, email, weekly). */
export const BEAT_DISPLAY_ORDER: Beat[] = [...BEATS]
  .sort((a, b) => a.order - b.order)
  .map(b => b.name);

export const BEAT_COLORS = Object.fromEntries(BEATS.map(b => [b.name, b.color])) as Record<Beat, string>;

export function isBeat(value: unknown): value is Beat {
  return typeof value === "string" && (BEAT_NAMES as readonly string[]).includes(value);
}

export function beatSlug(beat: Beat): string {
  return BEATS.find(b => b.name === beat)?.slug ?? beat.toLowerCase().replace(/\s+/g, "-");
}

/** "Physical AI, AI Infrastructure, AI Labs, and Vertical AI" */
export function beatListProse(names: readonly Beat[] = BEAT_NAMES): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")}, and ${names[names.length - 1]}`;
}

/** "\"AI Labs\", \"Vertical AI\", ..." in display order, for prompts that ask for exact names. */
export function beatListQuoted(names: readonly Beat[] = BEAT_DISPLAY_ORDER): string {
  return names.map(n => `"${n}"`).join(", ");
}
