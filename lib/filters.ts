import { COMPANIES } from "./companies";

export interface FilterableArticle {
  title: string;
  text?: string;
  source?: string;
  url?: string;
}

const TRACKED_NAMES_LOWER = COMPANIES
  .filter(c => c.name.trim().length >= 3)
  .map(c => {
    const name = c.name.trim();
    return {
      name,
      regex: c.titlePattern ?? new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i"),
    };
  });

function mentionsTrackedCompany(title: string): boolean {
  return TRACKED_NAMES_LOWER.some(entry => entry.regex.test(title));
}

const ROUNDUP_RE = /\b(weekly|monthly|daily)\s+(brief|roundup|recap|digest)\b|\bthis week in\b/i;
const MEDIA_CENTER_RE = /^(news|press|media center)\s*[:|\-]/i;

const SINGLE_HIT_EXCLUDED_TITLE: Array<{ reason: string; re: RegExp }> = [
  {
    reason: "healthcare",
    re: /\b(healthcare|patient|patients|nursemagic|hospital|clinical trial|telehealth|ehr|pharma|medtech)\b/i,
  },
  {
    reason: "cybersecurity",
    re: /\b(cybersecurity|ransomware|malware|endpoint security|siem|soc analyst|appsec|devsecops|supply[- ]chain security)\b/i,
  },
  {
    reason: "defense",
    re: /\b(military drone|weapons system|pentagon contract|defense contractor)\b/i,
  },
  {
    reason: "crypto",
    re: /\b(cryptocurrency|blockchain|web3|defi|nft|memecoin|token sale)\b/i,
  },
  {
    reason: "insurance",
    re: /\binsurance claims?\b/i,
  },
  {
    reason: "adtech",
    re: /\badtech\b/i,
  },
];

const MULTI_HIT_TERMS: Array<{ category: string; re: RegExp }> = [
  { category: "healthcare", re: /\b(patient|clinical|hospital|healthcare|ehr|hipaa|medical)\b/i },
  { category: "cybersecurity", re: /\b(cybersecurity|vulnerability|ransomware|malware|threat detection|ciso)\b/i },
  { category: "defense", re: /\b(military|pentagon|defense department|weaponry|battlefield)\b/i },
  { category: "crypto", re: /\b(blockchain|crypto|web3|defi|stablecoin|token)\b/i },
  { category: "insurance", re: /\b(insurance|underwriting|policyholder|claims processing)\b/i },
  { category: "adtech", re: /\b(adtech|programmatic advertising|ad spend)\b/i },
];

// Sites that republish old stories under today's date. Each supplied two or
// more stories that ran as fresh news between 2026-12-23 and 12-25.
const REPOST_SITES = ["agihunt.info", "newmarketperspective.com"];

export function isRepostSite(host: string): boolean {
  const h = host.toLowerCase();
  return REPOST_SITES.some(site => h === site || h.endsWith(`.${site}`));
}

export function isExcludedContent(article: FilterableArticle): { excluded: boolean; reason?: string } {
  const title = (article.title ?? "").trim();
  const source = (article.source ?? "").trim();
  let hostname = source;
  if (article.url) {
    try {
      hostname = new URL(article.url).hostname.replace(/^www\./, "");
    } catch {
      // Keep source string when URL is absent or invalid
    }
  }

  if (isRepostSite(hostname)) {
    return { excluded: true, reason: "repost site" };
  }
  if (/^ir\./i.test(hostname) || /^ir\./i.test(source)) {
    return { excluded: true, reason: "investor-relations subdomain" };
  }
  if (ROUNDUP_RE.test(title)) {
    return { excluded: true, reason: "periodic roundup" };
  }
  if (MEDIA_CENTER_RE.test(title)) {
    return { excluded: true, reason: "generic media-center page" };
  }

  // Keep stories whose headline explicitly names a tracked frontier company.
  if (mentionsTrackedCompany(title)) {
    return { excluded: false };
  }

  for (const rule of SINGLE_HIT_EXCLUDED_TITLE) {
    if (rule.re.test(title)) {
      return { excluded: true, reason: `excluded industry (${rule.reason})` };
    }
  }

  const combined = `${title} ${article.text ?? ""}`;
  for (const group of MULTI_HIT_TERMS) {
    const matches = combined.match(new RegExp(group.re.source, "gi"));
    if (matches && new Set(matches.map(m => m.toLowerCase())).size >= 2) {
      return { excluded: true, reason: `excluded industry excerpt (${group.category})` };
    }
  }

  return { excluded: false };
}

// ── Harvest-only noise filter ────────────────────────────────────────────────
// The Jev readout (2026-12-07) showed Jev keeps roundups, dated news digests,
// bare model cards and landing pages. The harvest drops them before Jev sees
// them. Not used by the legacy per-beat path, so live output is unchanged.
const MONTH = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?";
const HARVEST_NOISE_TITLE: Array<{ reason: string; re: RegExp }> = [
  { reason: "roundup", re: /\b(round-?up|recap|newsletter)\b/i },
  { reason: "roundup", re: /\b(news|robot(?:ics)?|ai)\s+(digest|briefing)\b/i },
  { reason: "roundup", re: /\b(weekly|daily|monthly)\b.*\b(report|news|brief|briefing|update|watch|digest)\b/i },
  { reason: "roundup", re: /\b(brief|issue|edition)\s+no\.?\s*\d+/i },
  { reason: "roundup", re: /^latest\s+(briefings?|news|ai funding|funding rounds?)\b/i },
  { reason: "roundup", re: new RegExp(`[—–:-]\\s*${MONTH}\\s+\\d{1,2}(?:\\s*[–-]\\s*\\d{1,2})?,?\\s+\\d{4}\\b`, "i") },
  { reason: "roundup", re: new RegExp(`\\bnews,\\s+${MONTH}\\s+\\d{1,2}\\b`, "i") },
  // A date range in a headline ("November 23–27, 2026") marks a periodic issue.
  { reason: "roundup", re: new RegExp(`\\b${MONTH}\\s+\\d{1,2}\\s*[–-]\\s*\\d{1,2},?\\s+\\d{4}\\b`, "i") },
  { reason: "roundup", re: /\b(?:deals?|funding|news)\s+tracker\b|\b(?:last|past)\s+(?:two|three|few|\d+)\s+weeks\b/i },
  { reason: "roundup", re: /\b(?:funding|deals?|people)\s+news\b|\bfunding,\s+valuations\b/i },
  // 2026-12-14 readout: periodic pages that Jev scored near 1.0.
  // "AI Infrastructure Judgment, Dec 7, 2026": a full date after a comma.
  { reason: "roundup", re: new RegExp(`,\\s*${MONTH}\\s+\\d{1,2},?\\s+\\d{4}\\b`, "i") },
  // "Autonomous & Robotics Watch: ...": a named column, not one story.
  { reason: "roundup", re: /^(?:[\w&]+\s+){1,4}watch\s*:/i },
  // 2026-12-18 first harvest edition: periodic pages that still got in.
  // "..., week of December 7, 2026 · Slicast": a weekly issue.
  { reason: "roundup", re: new RegExp(`\\bweek of\\s+${MONTH}\\s+\\d{1,2}\\b`, "i") },
  // "2026.50: Apple, Apps, and AI": a numbered weekly issue.
  { reason: "roundup", re: /^\d{4}\.\d{1,2}\s*:/ },
  // "Q4 2026 competitive brief": an analyst report, not news.
  { reason: "report", re: /\bcompetitive\s+(?:brief|landscape|analysis|intelligence)\b|\bQ[1-4]\s+\d{4}\b.*\b(?:brief|briefing|landscape|outlook)\b/i },
  // 2026-12-24 readout: standing pages with a fresh crawl date.
  // "The AI Insider Funding Pulse": a recurring deal list.
  { reason: "roundup", re: /\b(?:funding|deals?|news|market)\s+pulse\b/i },
  // "AI Agent Funding This Week: Cognition $3B, Baseten...": a weekly list.
  { reason: "roundup", re: /\bthis week\s*:|\b(?:funding|deals?|news)\s+this week\b/i },
  // "1X Technologies · Companies · Physical AI Atlas": a directory entry.
  { reason: "company profile", re: /\s[·|\/]\s+companies(?:\s+[·|\/]|\s*$)/i },
  // "Agility Robotics humanoid robots: models, customers, funding": three or more bare topics.
  { reason: "company profile", re: /:\s*(?:(?:and\s+|&\s*)?(?:models?|products?|customers?|funding|pricing|specs?|valuation|investors?|competitors?|founders?|team|news)\s*(?:,\s*|\s+(?=and\b|&)|$)){3,}$/i },
  // "raising up to at .5B…": the site's template ate "$4B" and "$14".
  { reason: "broken title", re: /(?:^|\s)\.\d+\s?[BMK]\b/i },
  { reason: "landing page", re: /\bofficial site\b|\bnews (?:and|&) (?:product )?announcements\b/i },
  // "Business & funding / AI Pulse": a site section, not a story.
  { reason: "index page", re: /^(?:business|funding|research|news|policy|startups|industry|enterprise|markets?|deals)(?:\s*(?:&|and)\s*[\w-]+)?\s*[\/·|]/i },
  // "world-labs-joins-amd · ainews radar": a URL slug as the title marks an aggregator case page.
  { reason: "index page", re: /^[a-z0-9]+(?:-[a-z0-9]+){2,}\s*(?:[·|\/]|$)/ },
  { reason: "model card", re: /^[\w.]+(?:-[\w.]+)*-\d+(?:\.\d+)?B(?:-A\d+(?:\.\d+)?B)?(?:-[\w.]+)*$/i },
];

const LIST_SMALL_WORDS = new Set(["a", "an", "and", "the", "of", "in", "on", "for", "to", "vs", "with"]);

// "Skydive, The Transition Period, Claude Widgets": a newsletter issue titled
// by its topics. Three or more comma segments, each a short title-case noun
// phrase. A lowercase verb ("Boston Dynamics, GF expand Spot deployment, plan
// Atlas testing") marks a real headline and keeps it.
export function isTopicListTitle(title: string): boolean {
  const segments = title.split(/,\s*/);
  if (segments.length < 3) return false;
  return segments.every(seg => {
    const words = seg.trim().split(/\s+/).filter(Boolean);
    return words.length >= 1 && words.length <= 4 && !/[:;|!?$·]/.test(seg) &&
      words.every(w => LIST_SMALL_WORDS.has(w.toLowerCase()) || /[A-Z0-9]/.test(w));
  });
}

const TRACKED_NAME_SET = new Set(COMPANIES.map(c => c.name.toLowerCase()));
const DIRECTORY_SITE_RE = /(?:weekly|daily|atlas|wiki|directory|database|tracker|observatory|profiles?|index)$/i;

// "Figure AI · RoboWeekly": a bare company name plus a directory-style site
// name. A product after the company ("Anthropic | Claude Opus 5.6") is news.
function isCompanyProfileTitle(title: string): boolean {
  const segments = title.split(/\s+[·|]\s+/);
  return segments.length === 2 && TRACKED_NAME_SET.has(segments[0].trim().toLowerCase()) && DIRECTORY_SITE_RE.test(segments[1].trim());
}

export function harvestNoiseReason(title: string): string | null {
  const t = (title ?? "").trim();
  if (!t) return "empty title";
  // One or two words is a landing or section page ("Microsoft AI"), not a story.
  if (t.split(/\s+/).length <= 2 && !/\d/.test(t)) return "landing page";
  for (const rule of HARVEST_NOISE_TITLE) {
    if (rule.re.test(t)) return rule.reason;
  }
  if (isTopicListTitle(t)) return "roundup";
  if (isCompanyProfileTitle(t)) return "company profile";
  return null;
}

export function filterNoisyArticles<T extends FilterableArticle>(
  articles: T[],
): { kept: T[]; dropped: Array<{ title: string; reason: string }> } {
  const kept: T[] = [];
  const dropped: Array<{ title: string; reason: string }> = [];
  for (const article of articles) {
    const verdict = isExcludedContent(article);
    if (verdict.excluded) {
      dropped.push({ title: article.title, reason: verdict.reason ?? "excluded" });
    } else {
      kept.push(article);
    }
  }
  return { kept, dropped };
}

const BANNED_HEDGES_RE = /\b(could|potentially|may|might|significant|significantly)\b/i;
const BANNED_CLICHES_RE = /(competitive pressure|new frontier|pivotal shift|signals a growing trend|for bd professionals|opens partnership avenues|creates a new competitive (?:offering|threat))/i;

export function cleanSoWhat(text: string): string {
  return text
    .trim()
    .replace(/^for\s+bd\s+(?:professionals|teams)\s*[,:\-]\s*/i, "")
    .trim();
}

export function lintSoWhat(text: string): { ok: boolean; wordCount: number; issues: string[] } {
  const cleaned = cleanSoWhat(text);
  const wordCount = cleaned ? cleaned.split(/\s+/).length : 0;
  const issues: string[] = [];

  if (wordCount === 0) {
    issues.push("empty");
  } else if (wordCount > 28) {
    issues.push(`too long (${wordCount} words)`);
  }

  const hedge = cleaned.match(BANNED_HEDGES_RE);
  if (hedge) {
    issues.push(`hedge word "${hedge[0].toLowerCase()}"`);
  }

  const cliche = cleaned.match(BANNED_CLICHES_RE);
  if (cliche) {
    issues.push(`cliche "${cliche[0].toLowerCase()}"`);
  }

  return { ok: issues.length === 0, wordCount, issues };
}
