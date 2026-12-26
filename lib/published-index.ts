// What the digest has already run, so old news can't come back under a new
// date (SOURCE_POLICY=trusted). On 2026-12-26 a repost of Sierra's $1.75B round
// ran a month after the original.

import { kv } from "@vercel/kv";
import { normalizeUrl } from "./exa";
import { KV_CONFIGURED } from "./kv-config";
import { dollarAmounts } from "./summarize";

export interface PublishedStory {
  url: string; // normalized
  title: string;
  companyTags: string[];
  firstRun: string; // YYYY-MM-DD of the first edition that ran it
}

interface SavedIndex {
  day: string; // last edition merged in
  stories: PublishedStory[];
}

const PUBLISHED_INDEX_KEY = "digest:published-index";
const KEEP_DAYS = 90;
const REPEAT_AFTER_DAYS = 4;

const dayNumber = (day: string) => Math.floor(Date.parse(`${day}T00:00:00Z`) / 86_400_000);

export function mergePublished(
  index: PublishedStory[],
  articles: Array<{ url: string; title: string; companyTags: string[] }>,
  day: string,
): PublishedStory[] {
  const byUrl = new Map(index.map(s => [normalizeUrl(s.url), s]));
  for (const a of articles) {
    const url = normalizeUrl(a.url);
    const known = byUrl.get(url);
    if (!known || known.firstRun > day) byUrl.set(url, { url, title: a.title, companyTags: a.companyTags, firstRun: day });
  }
  return [...byUrl.values()].filter(s => dayNumber(day) - dayNumber(s.firstRun) < KEEP_DAYS);
}

const words = (text: string) => ` ${text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).join(" ")} `;
const isAcquisition = (title: string) => /\b(acquir\w*|acquisition|to buy|buys|buyout|takeover|merger)\b/i.test(title);

/**
 * The earlier story this one repeats, if it first ran at least 4 days ago: the
 * same link, or the same company with the same dollar figure in the headline. A
 * figure that moves between a funding round and an acquisition is new news.
 */
export function isRepeat(entry: { url: string; title: string }, index: PublishedStory[], day: string): PublishedStory | null {
  const url = normalizeUrl(entry.url);
  const amounts = dollarAmounts(entry.title);
  const title = words(entry.title);
  for (const prior of index) {
    if (dayNumber(day) - dayNumber(prior.firstRun) < REPEAT_AFTER_DAYS) continue;
    if (prior.url === url || normalizeUrl(prior.url) === url) return prior;
    if (amounts.size === 0 || isAcquisition(prior.title) !== isAcquisition(entry.title)) continue;
    if (!prior.companyTags.some(tag => words(tag).trim() !== "" && title.includes(words(tag)))) continue;
    for (const a of dollarAmounts(prior.title)) if (amounts.has(a)) return prior;
  }
  return null;
}

type IndexStore = Pick<typeof kv, "get" | "set">;
interface ArchivedEdition {
  articles?: Array<{ url: string; title: string; companyTags: string[] }>;
}

const shiftDay = (day: string, by: number) => new Date(Date.parse(`${day}T00:00:00Z`) + by * 86_400_000).toISOString().slice(0, 10);

/** Read the index, or rebuild it from the archived editions when it is missing or has fallen behind. */
export async function readPublishedIndex(now: Date, store: IndexStore = kv): Promise<PublishedStory[]> {
  if (store === kv && !KV_CONFIGURED) return [];
  const today = now.toISOString().slice(0, 10);
  const saved = await store.get<SavedIndex>(PUBLISHED_INDEX_KEY);
  if (saved && dayNumber(today) - dayNumber(saved.day) <= 2) return saved.stories;

  const days = Array.from({ length: KEEP_DAYS }, (_, i) => shiftDay(today, i - KEEP_DAYS + 1)); // oldest first
  const editions = await Promise.all(days.map(d => store.get<ArchivedEdition>(`digest:archive:${d}`)));
  return days.reduce<PublishedStory[]>((index, d, i) => mergePublished(index, editions[i]?.articles ?? [], d), []);
}

/** Called once an edition is published. */
export async function recordPublished(
  articles: Array<{ url: string; title: string; companyTags: string[] }>,
  day: string,
  now: Date,
  store: IndexStore = kv,
): Promise<void> {
  const stories = mergePublished(await readPublishedIndex(now, store), articles, day);
  await store.set(PUBLISHED_INDEX_KEY, { day, stories } satisfies SavedIndex);
}
