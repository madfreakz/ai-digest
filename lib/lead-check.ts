// Lead verification. Reposter sites republish old stories under today's date:
// all six leads from 2026-12-19 to 12-24 were first reported between January
// and October. Before a story can lead, one Exa search asks who else covered
// it and when. It loses the lead if most matching coverage is old, or if its
// source is unknown and no trusted outlet has the story.

import { COMPANIES } from "./companies";
import { normalizeUrl } from "./exa";
import { trustedSourcesOn } from "./source-policy";
import { getEffectivePriority } from "./sources";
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

export const MAX_LEAD_SEARCHES = 4; // about $0.007 each; a normal day uses 1 or 2
const OLD_NEWS_MS = 5 * 24 * 60 * 60 * 1000;
const MIN_OLD_REPORTS = 2;
const HEADLINE_OVERLAP = 0.5;
const TRUSTED_MAX_PRIORITY = 2.5; // sources.ts tiers 0-2, paywalled included
const UNTRUSTED_PENALTY = 2; // impact points

const FILLER = new Set([
  "a", "an", "and", "are", "as", "at", "by", "for", "from", "in", "into", "is", "it", "its", "just", "new", "of", "on",
  "or", "over", "says", "that", "the", "to", "up", "with",
]);

const hostOf = (url: string): string => {
  try {
    return new URL(url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
};

const words = (text: string): string[] =>
  text
    .toLowerCase()
    .replace(/(\d),(?=\d{3})/g, "$1")
    .split(/[^a-z0-9]+/)
    .filter(w => w && !FILLER.has(w))
    .map(w => (w.length > 3 ? w.replace(/s$/, "") : w));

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
  const bodyWords = new Set(words(body));
  const tags = lead.companyTags.map(words).filter(t => t.length > 0);
  if (tags.length > 0 && !tags.some(t => t.every(w => bodyWords.has(w)))) return false;

  const found = dollarAmounts(body);
  const inTitle = [...dollarAmounts(lead.title)];
  if (inTitle.length > 0) return inTitle.some(a => found.has(a));
  const inSummary = [...dollarAmounts(lead.summary)];
  if (inSummary.length > 0) return inSummary.filter(a => found.has(a)).length / inSummary.length >= 0.5;

  const companyWords = new Set(tags.flat());
  const headline = [...new Set(words(lead.title))].filter(w => !companyWords.has(w));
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
    if (Number.isNaN(published) || normalizeUrl(item.url) === ownUrl || !coversSameStory(lead, item)) continue;
    (now - published > OLD_NEWS_MS ? old : fresh).push(item);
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

/** Keep yesterday's old-news findings, so the same reposts aren't searched again. */
export function carryStaleMarks(articles: DigestArticle[], prior: DigestArticle[]): DigestArticle[] {
  const marks = new Map(prior.filter(a => a.firstReportedAt).map(a => [normalizeUrl(a.url), a.firstReportedAt]));
  return articles.map(a => {
    const firstReportedAt = marks.get(normalizeUrl(a.url));
    return firstReportedAt ? { ...a, firstReportedAt } : a;
  });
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
  // With trusted sources on, supporting outlets and press releases never lead.
  const mayLead = (a: DigestArticle) => !trustedSourcesOn() || isTrustedLeadSource(a);
  const candidates = leadCandidates(articles, excluded, now).filter(mayLead).sort(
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
  const eligible = marked.filter(mayLead);
  return { lead: lead ?? unverified ?? fallbackLead(eligible.length > 0 ? eligible : marked, excluded), articles: marked, searches };
}
