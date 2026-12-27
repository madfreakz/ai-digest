import type { DigestArticle } from "./summarize";

// Display strings for the page. Computed on the server and passed down as
// plain strings, so client components never format dates themselves (no
// hydration mismatches, nothing to ship to the browser).

const PT = "America/Los_Angeles";

// "Saturday, October 17, 2026": the edition's own date, not the reader's.
export function formatEditionDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-US", {
    weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: PT,
  });
}

// Exa returns most dates without a time, and those arrive as midnight UTC.
// Converting them to PT printed a false "5:00 PM PT" on the previous day, so a
// midnight-UTC timestamp is shown as its UTC calendar date alone.
export function formatPublishedAt(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const dateOnly =
    d.getUTCHours() === 0 && d.getUTCMinutes() === 0 &&
    d.getUTCSeconds() === 0 && d.getUTCMilliseconds() === 0;
  if (dateOnly) {
    return d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  }
  const when = d.toLocaleString("en-US", {
    month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: PT,
  });
  return `${when} PT`;
}

// Drops trailing publisher suffixes (" | TechCrunch", " :: Amesite, Inc. (AMST)",
// " - Physical AI News") when the source is already shown in the metadata row.
// Display only: cross-beat dedup compares the raw titles.
const PUBLISHER_SUFFIX = /\s+(?:\|\s+[^|]{1,40}|::\s+.{1,40}|-\s+[A-Z0-9][^-|]{0,34})$/;

const MIN_TITLE_LENGTH = 20;
const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

const PUBLICATION_WORD = /(?:news|media|magazine|daily|weekly|journal|times|review)$/;

// "9DOF" on 9dof.com, or "Infomarine On-Line Maritime News" on infomarine.net.
// A longer segment needs the publication word: on databricks.com, "Databricks
// open-sources Unity Ontology" is the headline, not the site.
function isSiteName(segment: string, source: string): boolean {
  const name = squash(segment);
  return source
    .toLowerCase()
    .replace(/^www\./, "")
    .split(".")
    .slice(0, -1)
    .map(squash)
    .some(label => label.length >= 4 && (name === label || (name.startsWith(label) && PUBLICATION_WORD.test(name))));
}

// Drops the site's own name from either end of a headline, plus a section label
// after it ("GMT EIGHT - Latest - ..."), and a name repeated as "X: X does Y".
function stripSiteName(title: string, source: string): string {
  // "Headline｜News｜YuJun Robotics": a full-width pipe always starts site labels.
  let t = title.replace(/\s*｜.*$/, "").replace(/^(.{3,40}): (?=\1\b)/, "");
  const lead = t.match(/^(.{2,40}?)\s+[-–—|·]\s+(.+)$/);
  if (lead && isSiteName(lead[1], source)) t = lead[2].replace(/^(?:latest|news|blog|press)\s+[-–—|·]\s+/i, "");
  const trail = t.match(/^(.+)\s+[-–—|·]\s+(.{2,40})$/);
  if (trail && isSiteName(trail[2], source)) t = trail[1];
  return t.length >= MIN_TITLE_LENGTH ? t : title;
}

export function displayTitle(title: string, source = ""): string {
  const cleaned = stripSiteName(title, source);
  const stripped = cleaned.replace(PUBLISHER_SUFFIX, "");
  return stripped.length >= MIN_TITLE_LENGTH ? stripped : cleaned;
}

export interface DisplayArticle extends DigestArticle {
  displayTitle: string;
  publishedLabel: string;
}

export function toDisplayArticle(article: DigestArticle): DisplayArticle {
  return {
    ...article,
    displayTitle: displayTitle(article.title, article.source),
    publishedLabel: formatPublishedAt(article.publishedAt),
  };
}
