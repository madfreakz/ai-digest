import type { Beat } from "./companies";
import type { ExaArticle } from "./exa";
import { normalizeUrl } from "./exa";
import { SOURCE_LIST } from "./source-list";
import { isFundingHeadline, namesTrackedCompany } from "./source-policy";

export interface RssFeedSpec {
  domain: string;
  url: string;
  maxItems?: number;
}

export const BEAT_RSS_FEEDS: Record<Beat, RssFeedSpec[]> = {
  "AI Labs": [
    { domain: "openai.com",       url: "https://openai.com/news/rss.xml" },
    { domain: "deepmind.google",  url: "https://deepmind.google/blog/rss.xml" },
    { domain: "blog.google",      url: "https://blog.google/technology/ai/rss/" },
    { domain: "huggingface.co",   url: "https://huggingface.co/blog/feed.xml" },
    { domain: "the-decoder.com",  url: "https://the-decoder.com/feed/" },
    { domain: "simonwillison.net", url: "https://simonwillison.net/atom/everything/", maxItems: 4 },
  ],
  "AI Infrastructure": [
    { domain: "blogs.nvidia.com",     url: "https://blogs.nvidia.com/feed/" },
    { domain: "vercel.com",           url: "https://vercel.com/atom" },
    { domain: "together.ai",          url: "https://www.together.ai/blog/rss.xml" },
    { domain: "weaviate.io",          url: "https://weaviate.io/blog/rss.xml" },
    { domain: "siliconangle.com",     url: "https://siliconangle.com/category/ai/feed/" },
    { domain: "blog.cloudflare.com",  url: "https://blog.cloudflare.com/tag/ai/rss/" },
  ],
  "Physical AI": [
    { domain: "bostondynamics.com",   url: "https://bostondynamics.com/feed/" },
    { domain: "therobotreport.com",   url: "https://www.therobotreport.com/feed/" },
    { domain: "spectrum.ieee.org",    url: "https://spectrum.ieee.org/feeds/topic/robotics.rss" },
    { domain: "waymo.com",            url: "https://waymo.com/blog/rss.xml" },
  ],
  "Vertical AI": [
    { domain: "techcrunch.com",   url: "https://techcrunch.com/category/artificial-intelligence/feed/" },
    { domain: "sequoiacap.com",   url: "https://www.sequoiacap.com/feed/" },
    { domain: "greylock.com",     url: "https://greylock.com/feed/" },
    { domain: "stratechery.com",  url: "https://stratechery.com/feed/" },
  ],
};

const FEED_TIMEOUT_MS = 6000;
const FEED_WINDOW_DAYS = 7;

const NAMED_ENTITIES: Record<string, string> = {
  rsquo: "\u2019", lsquo: "\u2018", rdquo: "\u201d", ldquo: "\u201c", ndash: "\u2013", mdash: "\u2014", hellip: "\u2026",
};

function decodeEntities(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    })
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&(rsquo|lsquo|rdquo|ldquo|ndash|mdash|hellip);/g, (_, name: string) => NAMED_ENTITIES[name]);
}

function stripTags(raw: string): string {
  return decodeEntities(raw)
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractTag(block: string, tagNames: string[]): string | undefined {
  for (const tag of tagNames) {
    const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, "i");
    const match = block.match(re);
    if (match?.[1]) return match[1].trim();
  }
  return undefined;
}

function extractAtomLink(block: string): string | undefined {
  const linkTags = block.match(/<link\b[^>]*\/?>/gi) ?? [];
  let fallbackHref: string | undefined;
  for (const tag of linkTags) {
    const hrefMatch = tag.match(/\bhref=["']([^"']+)["']/i);
    if (!hrefMatch) continue;
    const relMatch = tag.match(/\brel=["']([^"']+)["']/i);
    const rel = relMatch?.[1]?.toLowerCase();
    if (!rel || rel === "alternate") return decodeEntities(hrefMatch[1]).trim();
    if (!fallbackHref) fallbackHref = decodeEntities(hrefMatch[1]).trim();
  }
  return fallbackHref;
}

function extractFeedImage(block: string): string | null {
  const mediaMatch =
    block.match(/<media:(?:content|thumbnail)\b[^>]*\burl=["']([^"']+)["'][^>]*>/i) ??
    block.match(/<enclosure\b[^>]*\btype=["']image\/[^"']*["'][^>]*\burl=["']([^"']+)["'][^>]*>/i) ??
    block.match(/<enclosure\b[^>]*\burl=["']([^"']+)["'][^>]*\btype=["']image\/[^"']*["'][^>]*>/i);
  if (!mediaMatch?.[1]) return null;
  const candidate = decodeEntities(mediaMatch[1]).trim();
  try {
    const u = new URL(candidate);
    return u.protocol === "http:" || u.protocol === "https:" ? candidate : null;
  } catch {
    return null;
  }
}

export function parseFeedXml(
  xml: string,
  beat: Beat,
  fallbackDomain: string,
  cutoffMs: number,
  maxItems = 6,
): ExaArticle[] {
  const itemBlocks = xml.match(/<item\b[^>]*>[\s\S]*?<\/item>/gi) ?? [];
  const entryBlocks = itemBlocks.length > 0
    ? []
    : (xml.match(/<entry\b[^>]*>[\s\S]*?<\/entry>/gi) ?? []);
  const blocks = itemBlocks.length > 0 ? itemBlocks : entryBlocks;

  const seen = new Set<string>();
  const parsed: ExaArticle[] = [];

  for (const block of blocks) {
    if (parsed.length >= maxItems) break;

    const rawLink = itemBlocks.length > 0
      ? (extractTag(block, ["link"]) ?? extractAtomLink(block))
      : (extractAtomLink(block) ?? extractTag(block, ["link"]));
    if (!rawLink) continue;

    const cleanUrl = stripTags(rawLink);
    let hostname = fallbackDomain;
    try {
      const u = new URL(cleanUrl);
      if (u.protocol !== "http:" && u.protocol !== "https:") continue;
      hostname = u.hostname.replace(/^www\./, "") || fallbackDomain;
    } catch {
      continue;
    }

    const norm = normalizeUrl(cleanUrl);
    if (seen.has(norm)) continue;

    const rawDate = extractTag(block, ["pubDate", "published", "updated", "dc:date"]);
    if (!rawDate) continue;
    const dateMs = Date.parse(stripTags(rawDate));
    if (Number.isNaN(dateMs) || dateMs < cutoffMs) continue;

    const rawTitle = extractTag(block, ["title"]);
    const title = rawTitle ? stripTags(rawTitle) : "Untitled";
    if (!title) continue;

    const rawBody = extractTag(block, ["content:encoded", "content", "description", "summary"]);
    const text = rawBody ? stripTags(rawBody).slice(0, 1000) : undefined;

    seen.add(norm);
    parsed.push({
      title,
      url: cleanUrl,
      publishedAt: new Date(dateMs).toISOString(),
      text,
      source: hostname,
      ogImage: extractFeedImage(block),
      beatHint: beat,
    });
  }

  return parsed;
}

export async function fetchBeatRssArticles(beat: Beat): Promise<ExaArticle[]> {
  const feeds = BEAT_RSS_FEEDS[beat] ?? [];
  if (feeds.length === 0) return [];

  const cutoffMs = Date.now() - FEED_WINDOW_DAYS * 24 * 60 * 60 * 1000;
  const settled = await Promise.allSettled(
    feeds.map(async (spec) => {
      const res = await fetch(spec.url, {
        headers: {
          "User-Agent": "FrontierAIDigest/1.0 (+https://frontier-ai-digest.vercel.app)",
          Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml",
        },
        signal: AbortSignal.timeout(FEED_TIMEOUT_MS),
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const xml = await res.text();
      return parseFeedXml(xml, beat, spec.domain, cutoffMs, spec.maxItems ?? 6);
    }),
  );

  const seen = new Set<string>();
  const combined: ExaArticle[] = [];
  settled.forEach((result, idx) => {
    const spec = feeds[idx];
    if (result.status === "rejected") {
      console.warn(
        `[rss] ${beat} - ${spec.domain} failed:`,
        result.reason instanceof Error ? result.reason.message : String(result.reason),
      );
      return;
    }
    for (const item of result.value) {
      const norm = normalizeUrl(item.url);
      if (!seen.has(norm)) {
        seen.add(norm);
        combined.push(item);
      }
    }
  });

  console.log(`[rss] ${beat} - fetched ${combined.length} articles across ${feeds.length} feeds`);
  return combined;
}

/** Every beat's feeds in one pass, deduped by normalized URL (harvest, Digest v2 2g). */
export async function fetchAllRssArticles(): Promise<ExaArticle[]> {
  const beats = Object.keys(BEAT_RSS_FEEDS) as Beat[];
  const perBeat = await Promise.all(beats.map(beat => fetchBeatRssArticles(beat)));
  const seen = new Set<string>();
  const combined: ExaArticle[] = [];
  for (const items of perBeat) {
    for (const item of items) {
      const norm = normalizeUrl(item.url);
      if (seen.has(norm)) continue;
      seen.add(norm);
      combined.push(item);
    }
  }
  return combined;
}

// ── Trusted feeds (SOURCE_POLICY=trusted) ────────────────────────────────────
// Every admitted outlet with a feed, read directly instead of through search.
// Most cover far more than AI, so a keyword gate runs before the classifier.

const AI_TERMS = new RegExp(
  "\\bA\\.I\\.|\\b(AI|AGI|LLMs?|GPUs?|TPUs?|GPT[\\w.-]*|OpenAI|ChatGPT|Anthropic|Claude|Gemini|DeepMind|DeepSeek|Mistral|Nvidia|NVIDIA|CoreWeave|Nebius|TSMC|Waymo|xAI|Grok|Hynix|HBM)\\b" +
    "|\\b([Aa]rtificial [Ii]ntelligence|[Mm]achine [Ll]earning|[Rr]obot(s|ic|ics|axi|axis)?|[Hh]umanoids?|[Aa]utonomous|[Ss]elf-[Dd]riving|[Dd]riverless|[Dd]ata ?[Cc]ent(er|re)s?|[Cc]hatbots?|[Cc]hipmakers?|[Ss]emiconductors?|[Aa]gentic|[Ss]uperintelligence|AI-[a-z]+)\\b",
);
const FEED_CONCURRENCY = 24;
const FEED_ITEM_LIMIT = 40;
const FEED_MAX_BYTES = 2_000_000;

/**
 * Gate for feeds that cover more than AI. The headline itself has to be about
 * AI or a tracked company; text that mentions AI in passing let through a space
 * acquisition. Funding rounds are the exception, since an unknown startup's
 * headline often names only the startup.
 */
export function isOnTopic(title: string, text = ""): boolean {
  if (AI_TERMS.test(title) || namesTrackedCompany(title)) return true;
  return isFundingHeadline(title) && AI_TERMS.test(text.slice(0, 250));
}

/** Body text up to a size limit; the item regexes ignore a cut-off last item. */
async function readCapped(res: Response, maxBytes: number): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return res.text();
  const decoder = new TextDecoder();
  let out = "";
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    out += decoder.decode(value, { stream: true });
    if (bytes >= maxBytes) {
      await reader.cancel();
      break;
    }
  }
  return out;
}

export async function fetchTrustedFeeds(
  fetchImpl: typeof fetch = fetch,
  opts: { timeoutMs?: number; onFailed?: (domains: string[]) => void } = {},
): Promise<ExaArticle[]> {
  const feeds = SOURCE_LIST.filter(s => s.feed && s.role !== "blocked");
  const cutoffMs = Date.now() - FEED_WINDOW_DAYS * 24 * 60 * 60 * 1000;
  const seen = new Set<string>();
  const combined: ExaArticle[] = [];
  const failed: Array<{ domain: string; why: string }> = [];
  let next = 0;

  const worker = async () => {
    while (next < feeds.length) {
      const spec = feeds[next++];
      try {
        const res = await fetchImpl(spec.feed!, {
          headers: {
            "User-Agent": "FrontierAIDigest/1.0 (+https://frontier-ai-digest.vercel.app)",
            Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml",
          },
          signal: AbortSignal.timeout(opts.timeoutMs ?? FEED_TIMEOUT_MS),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        // The hint is only a label; the classifier routes every story.
        const items = parseFeedXml(await readCapped(res, FEED_MAX_BYTES), "AI Labs", spec.domain, cutoffMs, 200)
          .filter(a => spec.aiOnly || isOnTopic(a.title, a.text))
          .slice(0, FEED_ITEM_LIMIT);
        for (const item of items) {
          const norm = normalizeUrl(item.url);
          if (seen.has(norm)) continue;
          seen.add(norm);
          combined.push(item);
        }
      } catch (err) {
        failed.push({ domain: spec.domain, why: err instanceof Error ? err.message : String(err) });
      }
    }
  };
  await Promise.all(Array.from({ length: FEED_CONCURRENCY }, worker));

  console.log(`[rss] trusted feeds: ${combined.length} articles, ${feeds.length - failed.length}/${feeds.length} feeds ok`);
  if (failed.length > 0) console.warn(`[rss] trusted feeds failed: ${failed.map(f => `${f.domain} (${f.why})`).join(", ")}`);
  opts.onFailed?.(failed.map(f => f.domain));
  return combined;
}
