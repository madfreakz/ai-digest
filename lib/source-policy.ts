// Judges one story at a time against the trusted source list. Pure: no network
// or KV. The harvest applies it on admission and the section builder applies it
// again on read, so stories pooled before a list change are covered too.

import { COMPANIES, type TrackedCompany } from "./companies";
import { SOURCE_LIST, type SourceRole, type SourceSpec } from "./source-list";

export type { SourceRole };

/** The switch. Off (the default) keeps the pre-list behavior everywhere. */
export function trustedSourcesOn(env: Record<string, string | undefined> = process.env): boolean {
  return (env.SOURCE_POLICY ?? "").trim().toLowerCase() === "trusted";
}

export type BlockReason =
  | "bad-url" | "unlisted" | "blocked" | "host" | "path" | "not-own-news" | "wire-untracked" | "topic" | "sponsored";

export interface SourceVerdict {
  role: SourceRole;
  host: string;
  reason?: BlockReason; // set when role is "blocked"
}

interface Judged {
  spec: SourceSpec;
  company?: TrackedCompany;
  exact: boolean;
}

const cleanHost = (host: string) => host.trim().toLowerCase().replace(/^www\./, "");

const LISTED = new Map<string, SourceSpec>();
for (const spec of SOURCE_LIST) for (const host of [spec.domain, ...(spec.hosts ?? [])]) LISTED.set(host, spec);

const TRACKED = new Map<string, TrackedCompany>();
for (const c of COMPANIES) if (c.domain) TRACKED.set(cleanHost(c.domain), c);

/** Walks from the full host up to its parents, so the most specific entry wins. */
function find(rawHost: string): Judged | null {
  const host = cleanHost(rawHost);
  const parts = host.split(".");
  for (let i = 0; i < parts.length - 1; i++) {
    const candidate = parts.slice(i).join(".");
    const spec = LISTED.get(candidate);
    const company = TRACKED.get(candidate);
    if (spec) return { spec, company, exact: i === 0 };
    if (company) return { spec: { domain: candidate, role: "own-news" }, company, exact: i === 0 };
  }
  return null;
}

export function resolveSource(host: string): SourceSpec | null {
  return find(host)?.spec ?? null;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Tracked names that are ordinary words. In a wire headline they count only as
// the first word, where the company issuing the release is named.
const COMMON_WORDS = new Set([
  "cognition", "dust", "factory", "gamma", "humanoid", "instinct", "lambda", "modal", "parallel", "profound", "render",
  "sierra", "writer",
]);

const COMPANY_RES = COMPANIES.map(c => {
  const name = escapeRe(c.name);
  return {
    company: c,
    any: c.titlePattern ?? new RegExp(`(?<!\\w)${name}(?!\\w)`, "i"),
    strict: c.titlePattern ?? new RegExp(COMMON_WORDS.has(c.name.toLowerCase()) ? `^${name}(?!\\w)` : `(?<!\\w)${name}(?!\\w)`),
  };
});
const RE_BY_COMPANY = new Map(COMPANY_RES.map(r => [r.company, r]));

const NON_NEWS_HOST = /^(jobs|careers|staging|docs|community|forum|events|shop|store|status|support|help|podcasts?)\./;
const NON_NEWS_PATH = /\/(jobs|careers|podcasts?|videos?|tag|tags|author|authors|category|topics?)\//i;
const PAID_PATH = /\/(spons|sponsored|sponsored-content|partner-content|press-releases?|brandpost|brand-studio)\//i;
const PAID_TEXT = /\bsponsored (content|post|feature|by)\b|\bpartner content\b|\bpaid (post|content)\b|\bbrought to you by\b/i;

const blocked = (host: string, reason: BlockReason): SourceVerdict => ({ role: "blocked", host, reason });

/** A company site speaks for itself: its own name appears, or no other tracked company opens the headline. */
function isOwnNews(company: TrackedCompany, title: string, text: string): boolean {
  if (RE_BY_COMPANY.get(company)!.any.test(`${title} ${text.slice(0, 300)}`)) return true;
  return !COMPANY_RES.some(r => r.company !== company && title.search(r.strict) === 0);
}

export function judgeSource(item: { url: string; title: string; text?: string }): SourceVerdict {
  let url: URL;
  try {
    url = new URL(item.url);
  } catch {
    return blocked("", "bad-url");
  }
  const host = cleanHost(url.hostname);
  if (url.protocol !== "http:" && url.protocol !== "https:") return blocked(host, "bad-url");

  const found = find(host);
  if (!found) return blocked(host, "unlisted");
  const { spec, company, exact } = found;
  if (spec.role === "blocked") return blocked(host, "blocked");

  // Outlets sell or syndicate on subdomains, so only listed hosts count. A
  // company's own subdomains are fine, except the ones that never carry news.
  const isCompanySite = !!company && spec.role === "own-news";
  if (!exact && (!isCompanySite || NON_NEWS_HOST.test(host))) return blocked(host, "host");

  const path = url.pathname.endsWith("/") ? url.pathname : `${url.pathname}/`;
  if (spec.onlyPaths && !spec.onlyPaths.some(p => path.startsWith(p))) return blocked(host, "path");
  if (spec.blockPaths?.some(p => path.includes(p)) || NON_NEWS_PATH.test(path)) return blocked(host, "path");

  const text = item.text ?? "";
  const opening = `${item.title} ${text.slice(0, 300)}`;
  if (spec.role === "full" || spec.role === "supporting") {
    if (PAID_PATH.test(path)) return blocked(host, "path");
    if (PAID_TEXT.test(opening)) return blocked(host, "sponsored");
  }
  if (spec.blockText && new RegExp(spec.blockText, "i").test(opening)) return blocked(host, "sponsored");
  if (spec.notAloneOn && new RegExp(`\\b(${spec.notAloneOn})\\b`, "i").test(item.title)) return blocked(host, "topic");

  if (spec.role === "own-news" && company && !isOwnNews(company, item.title, text)) return blocked(host, "not-own-news");
  if (spec.role === "press-release" && !namesTrackedCompany(item.title)) return blocked(host, "wire-untracked");

  return { role: spec.role, host };
}

/** Names a tracked company, reading ordinary-word names (Sierra, Parallel) only as the first word. */
export function namesTrackedCompany(title: string): boolean {
  return COMPANY_RES.some(r => r.strict.test(title));
}

const PRIORITY: Record<SourceRole, number> = { full: 1, "own-news": 1.5, supporting: 3, "press-release": 3.5, blocked: 4 };

/** Lower is better. Same scale as getEffectivePriority in lib/sources.ts. */
export function rolePriority(host: string): number {
  const spec = resolveSource(host);
  return spec ? PRIORITY[spec.role] : PRIORITY.blocked;
}

const MONEY = "[$€£¥]|\\bUS\\$";
const DEAL_RES = [
  new RegExp(`\\b(rais|secur|clos|land|bag|bank|net|haul)\\w*\\b.{0,50}(${MONEY}|\\bseries [a-h]\\b|\\bseed\\b|\\bfunding\\b)`, "i"),
  new RegExp(`\\b(invest|bet|stake|valu|funding|financing)\\w*\\b.{0,40}(${MONEY})|(${MONEY}).{0,40}\\b(invest|stake|valuation|funding|financing|deal|round)`, "i"),
  /\bto (buy|acquire)\b|\bbuys\b(?! time)|\b(acquires?|acquired|acquiring|acquisition|merger|takeover|buyout)\b/i,
];

export function isFundingHeadline(title: string): boolean {
  return DEAL_RES[0].test(title);
}

/** Funding, investment and acquisition headlines: the claims a supporting source may not make alone. */
export function isDealHeadline(title: string): boolean {
  return DEAL_RES.some(re => re.test(title));
}
