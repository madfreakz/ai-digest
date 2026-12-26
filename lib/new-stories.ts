import { normalizeUrl } from "./exa";
import { isQuantity, storyWords } from "./story-words";
import { isSameStoryAsLead, type DigestArticle } from "./summarize";

const MIN_SHARED_WORDS = 2; // besides the company and the quantity

// The company check and quantity rule in one direction. Only `a`'s first
// company tag is matched: Nvidia is tagged on many unrelated deals, and two of
// them can be the same size.
function repeats(a: DigestArticle, b: DigestArticle): boolean {
  const companyTags = a.companyTags.slice(0, 1);
  if (isSameStoryAsLead({ ...a, companyTags }, b)) return true;

  const company = companyTags.flatMap(storyWords);
  if (company.length === 0) return false;
  const wordsB = new Set(storyWords(b.title));
  const sameCompany =
    company.every(w => wordsB.has(w)) || a.companyTags[0].toLowerCase() === b.companyTags[0]?.toLowerCase();
  if (!sameCompany) return false;

  const shared = [...new Set(storyWords(a.title))].filter(w => wordsB.has(w) && !company.includes(w));
  const others = shared.filter(w => !isQuantity(w) && w.length > 1);
  return shared.some(isQuantity) && others.length >= MIN_SHARED_WORDS;
}

/**
 * The same event from two outlets: same company, and either a dollar figure or
 * story ID match (isSameStoryAsLead), or a shared count or size ("1,000
 * robots", "4B") plus two more headline words.
 */
export function sameEvent(a: DigestArticle, b: DigestArticle): boolean {
  return repeats(a, b) || repeats(b, a);
}

/**
 * Set `isNew` against the previous edition. The same event from another outlet
 * is not new, and neither is a story the coverage check found to be old news.
 */
export function markNewStories(articles: DigestArticle[], previous: DigestArticle[]): DigestArticle[] {
  const ids = new Set(previous.map(a => a.storyId));
  const urls = new Set(previous.map(a => normalizeUrl(a.url)));
  return articles.map(a => {
    const seen =
      !!a.firstReportedAt ||
      ids.has(a.storyId) ||
      urls.has(normalizeUrl(a.url)) ||
      previous.some(p => sameEvent(a, p));
    return { ...a, isNew: !seen };
  });
}
