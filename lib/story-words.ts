// Headline words for same-story matching (lib/lead-check.ts, lib/new-stories.ts).

const FILLER = new Set([
  "a", "an", "and", "are", "as", "at", "by", "for", "from", "in", "into", "is", "it", "its", "just", "new", "of", "on",
  "or", "over", "says", "that", "the", "to", "up", "with",
]);

/**
 * Lowercase words without filler or plurals. "1,000" stays one number, "2.0"
 * one version ("2p0"), "Dory2.0" splits into name and version, and "AI²"
 * reads as "ai2".
 */
export function storyWords(text: string): string[] {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/(\d),(?=\d{3})/g, "$1")
    .replace(/(\d)\.(?=\d)/g, "$1p")
    .replace(/([a-z]{3,})(?=\d)/g, "$1 ")
    .split(/[^a-z0-9]+/)
    .filter(w => w && !FILLER.has(w))
    .map(w => (w.length > 3 ? w.replace(/s$/, "") : w));
}

/** A count or size that pins down one event: 1000, 75m, 4b, 5gw. Not a year, not a version. */
export function isQuantity(word: string): boolean {
  if (/^\d{3,}$/.test(word)) return !/^20[1-4]\d$/.test(word);
  return /^\d+(?:p\d+)?(?:[bkmt]|bn|mn|gw|mw)$/.test(word);
}
