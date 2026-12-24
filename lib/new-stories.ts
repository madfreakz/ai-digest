import { normalizeUrl } from "./exa";
import { isSameStoryAsLead, type DigestArticle } from "./summarize";

/**
 * Set `isNew` against the previous edition. The same event from another outlet
 * is not new, and neither is a story the lead check found to be old news.
 * Only an article's first company tag is matched: Nvidia is tagged on many
 * unrelated deals, and two of them can be the same size.
 */
export function markNewStories(articles: DigestArticle[], previous: DigestArticle[]): DigestArticle[] {
  const ids = new Set(previous.map(a => a.storyId));
  const urls = new Set(previous.map(a => normalizeUrl(a.url)));
  return articles.map(a => {
    const primary = { ...a, companyTags: a.companyTags.slice(0, 1) };
    const seen =
      !!a.firstReportedAt ||
      ids.has(a.storyId) ||
      urls.has(normalizeUrl(a.url)) ||
      previous.some(p => isSameStoryAsLead(primary, p));
    return { ...a, isNew: !seen };
  });
}
