// Old-news check. Reposter sites republish old stories under today's date:
// all six leads from 2026-12-19 to 12-24 were first reported between January
// and October. Before a story can lead, one Exa search asks who else covered
// it and when. It loses the lead if most matching coverage is old, or if its
// source is unknown and no trusted outlet has the story.
//
// The rest of the edition gets the same search for each NEW story from an
// unknown site: on 2026-12-25, at least two of those were weeks or months old.

import { COMPANIES } from "./companies";
import { normalizeUrl } from "./exa";
import { markNewStories } from "./new-stories";
import { getEffectivePriority } from "./sources";
import { storyWords } from "./story-words";
import { dollarAmounts, fallbackLead, leadCandidates, type DigestArticle, type LeadExclusion } from "./summarize";

export interface CoverageItem {
  title: string;
  url: string;
  publishedAt: string;
  text?: string;
}

export interface CoverageVerdict {
  stale: boolean;
  firstReportedAt?: string; // earliest matching report, set when stale
  corroborated: boolean; // a trusted outlet has the same story, recently
}

export type CoverageSearch = (article: DigestArticle) => Promise<CoverageItem[]>;

/** Finished checks by normalized URL, so no story is searched on two days. */
export type CoverageLog = Record<string, { checkedAt: string; firstReportedAt: string | null }>;

// Each search costs about $0.007.
export const MAX_LEAD_SEARCHES = 4; // a normal day uses 1 or 2
export const MAX_STORY_CHECKS = 15; // a normal day uses about 10
const STORY_CHECK_CONCURRENCY = 5;
const OLD_NEWS_MS = 5 * 24 * 60 * 60 * 1000;
const MIN_OLD_REPORTS = 2;
const HEADLINE_OVERLAP = 0.5;
const TRUSTED_MAX_PRIORITY = 2.5; // sources.ts tiers 0-2, paywalled included
const UNTRUSTED_PENALTY = 2; // impact points

const hostOf = (url: string): string => {
  try {
    return new URL(url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
};

const COMPANY_DOMAINS = new Map(COMPANIES.filter(c => c.domain).map(c => [c.name.toLowerCase(), c.domain!.toLowerCase()]));

const isTrustedHost = (host: string) => getEffectivePriority(host) <= TRUSTED_MAX_PRIORITY;

/** Known media (sources.ts tiers 0-2), or the tagged company's own site. */
export function isTrustedLeadSource(article: DigestArticle): boolean {
  const host = article.source.replace(/^www\./, "").toLowerCase();
  if (isTrustedHost(host)) return true;
  return article.companyTags.some(tag => {
    const domain = COMPANY_DOMAINS.get(tag.toLowerCase());
    return !!domain && (host === domain || host.endsWith(`.${domain}`));
  });
}

// The same event: one of the lead's companies is named, and the headline's
// dollar figure repeats. Figures that appear only in the summary are often
// background (a past valuation), so they count only when the headline has none,
// and then half must repeat. With no figures at all, half the headline's words must.
function coversSameStory(lead: DigestArticle, item: CoverageItem): boolean {
  const body = `${item.title} ${item.text ?? ""}`;
  const bodyWords = new Set(storyWords(body));
  const tags = lead.companyTags.map(storyWords).filter(t => t.length > 0);
  if (tags.length > 0 && !tags.some(t => t.every(w => bodyWords.has(w)))) return false;

  const found = dollarAmounts(body);
  const inTitle = [...dollarAmounts(lead.title)];
  if (inTitle.length > 0) return inTitle.some(a => found.has(a));
  const inSummary = [...dollarAmounts(lead.summary)];
  if (inSummary.length > 0) return inSummary.filter(a => found.has(a)).length / inSummary.length >= 0.5;

  const companyWords = new Set(tags.flat());
  const headline = [...new Set(storyWords(lead.title))].filter(w => !companyWords.has(w));
  if (headline.length === 0) return false;
  return headline.filter(w => bodyWords.has(w)).length / headline.length >= HEADLINE_OVERLAP;
}

export function judgeCoverage(lead: DigestArticle, items: CoverageItem[], now = Date.now()): CoverageVerdict {
  const ownUrl = normalizeUrl(lead.url);
  const ownHost = hostOf(lead.url);
  const old: CoverageItem[] = [];
  const fresh: CoverageItem[] = [];
  for (const item of items) {
    const published = Date.parse(item.publishedAt);
    if (Number.isNaN(published) || !coversSameStory(lead, item)) continue;
    const isOld = now - published > OLD_NEWS_MS;
    // The story's own page says nothing about who else has it, but an older
    // date on it than the one it was published under is a sign of a repost.
    if (normalizeUrl(item.url) === ownUrl && !isOld) continue;
    (isOld ? old : fresh).push(item);
  }
  // A majority, so an early rumour does not disqualify the confirmed event.
  const stale = old.length >= MIN_OLD_REPORTS && old.length > fresh.length;
  const firstReportedAt = stale
    ? old.reduce((a, b) => (Date.parse(b.publishedAt) < Date.parse(a.publishedAt) ? b : a)).publishedAt
    : undefined;
  const corroborated = fresh.some(i => {
    const host = hostOf(i.url);
    return host !== ownHost && isTrustedHost(host);
  });
  return { stale, firstReportedAt, corroborated };
}

/**
 * Pick the lead, checking candidates best-first. Returns the articles with
 * `firstReportedAt` set on any found to be old news. Never throws, and always
 * returns a lead: a failed search counts as "not verified", not as a blocker.
 */
export async function chooseVerifiedLead(
  articles: DigestArticle[],
  excluded: LeadExclusion | undefined,
  search: CoverageSearch,
  now = Date.now(),
): Promise<{ lead: DigestArticle; articles: DigestArticle[]; searches: number }> {
  const value = (a: DigestArticle) => a.impactScore - (isTrustedLeadSource(a) ? 0 : UNTRUSTED_PENALTY);
  const candidates = leadCandidates(articles, excluded, now).sort(
    (a, b) => value(b) - value(a) || Date.parse(b.publishedAt) - Date.parse(a.publishedAt),
  );

  const staleSince = new Map<DigestArticle, string>();
  let unverified: DigestArticle | undefined;
  let lead: DigestArticle | undefined;
  let searches = 0;
  for (const candidate of candidates) {
    const trusted = isTrustedLeadSource(candidate);
    let verdict: CoverageVerdict = { stale: false, corroborated: false };
    if (searches < MAX_LEAD_SEARCHES) {
      searches++;
      try {
        verdict = judgeCoverage(candidate, await search(candidate), now);
      } catch (err) {
        console.warn(`[lead-check] search failed for "${candidate.title.slice(0, 60)}":`, err instanceof Error ? err.message : String(err));
      }
    }
    if (verdict.stale) {
      staleSince.set(candidate, verdict.firstReportedAt!);
      console.log(`[lead-check] old news, first reported ${verdict.firstReportedAt}: "${candidate.title.slice(0, 80)}" (${candidate.source})`);
      continue;
    }
    if (trusted || verdict.corroborated) {
      lead = candidate;
      break;
    }
    console.log(`[lead-check] no trusted coverage: "${candidate.title.slice(0, 80)}" (${candidate.source})`);
    unverified ??= candidate;
  }

  const marked = articles.map(a => {
    const firstReportedAt = staleSince.get(a);
    return firstReportedAt ? { ...a, firstReportedAt } : a;
  });
  return { lead: lead ?? unverified ?? fallbackLead(marked, excluded), articles: marked, searches };
}

/** Re-mark stories an earlier run found to be old news. */
export function applyCoverageLog(articles: DigestArticle[], log: CoverageLog): DigestArticle[] {
  return articles.map(a => {
    const firstReportedAt = log[normalizeUrl(a.url)]?.firstReportedAt;
    return firstReportedAt ? { ...a, firstReportedAt } : a;
  });
}

/**
 * Check each NEW story from an unknown site for older coverage. Sets
 * `firstReportedAt` on old news and returns the log with today's results. A
 * failed search leaves its story alone and unlogged, so the next run retries.
 */
export async function checkNewStories(
  articles: DigestArticle[],
  previous: DigestArticle[],
  log: CoverageLog,
  search: CoverageSearch,
  now = Date.now(),
): Promise<{ articles: DigestArticle[]; log: CoverageLog; searches: number }> {
  const targets = markNewStories(articles, previous)
    .filter(a => a.isNew && !isTrustedLeadSource(a) && !log[normalizeUrl(a.url)])
    .slice(0, MAX_STORY_CHECKS);
  const next: CoverageLog = { ...log };
  for (let i = 0; i < targets.length; i += STORY_CHECK_CONCURRENCY) {
    await Promise.all(targets.slice(i, i + STORY_CHECK_CONCURRENCY).map(async story => {
      try {
        const verdict = judgeCoverage(story, await search(story), now);
        next[normalizeUrl(story.url)] = { checkedAt: new Date(now).toISOString(), firstReportedAt: verdict.firstReportedAt ?? null };
        if (verdict.stale) console.log(`[story-check] old news, first reported ${verdict.firstReportedAt}: "${story.title.slice(0, 80)}" (${story.source})`);
      } catch (err) {
        console.warn(`[story-check] search failed for "${story.title.slice(0, 60)}":`, err instanceof Error ? err.message : String(err));
      }
    }));
  }
  return { articles: applyCoverageLog(articles, next), log: next, searches: targets.length };
}
