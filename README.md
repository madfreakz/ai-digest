# 🛰️ Frontier AI Digest

**Every morning, an automated pipeline reads the AI frontier across all layers of the stack so you don't have to.**

[![Live](https://img.shields.io/badge/live-frontier--ai--digest.vercel.app-1f6feb?style=flat-square)](https://frontier-ai-digest.vercel.app/)
![Next.js](https://img.shields.io/badge/Next.js-000?style=flat-square&logo=nextdotjs)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white)
![OpenRouter](https://img.shields.io/badge/models-OpenRouter%203--slot-6366F1?style=flat-square)
![Exa](https://img.shields.io/badge/retrieval-daily%20harvest%20(Exa%20%2B%20RSS)-111?style=flat-square)
![Vercel](https://img.shields.io/badge/Vercel-000?style=flat-square&logo=vercel)

A daily, automated intelligence digest tracking where value is shifting or accruing across frontier AI. One daily harvest pulls Exa searches and 20 primary-source RSS/Atom feeds into a shared 7-day pool. A decision model judges each story for how much it changes ecosystem strategy, and each beat publishes the strongest stories from its slice of the pool. It tracks 340 companies, keeps cross-day lead memory and a 90-day archive, sends a beat-grouped morning briefing, and compiles a Sunday weekly synthesis.

👉 **Read today's:** [frontier-ai-digest.vercel.app](https://frontier-ai-digest.vercel.app/) · [Archive](https://frontier-ai-digest.vercel.app/archive) · [Weekly](https://frontier-ai-digest.vercel.app/weekly)

---

## The beats

| Beat | What it watches |
|------|-----------------|
| 🤖 **Physical AI** | Robotics foundation models, humanoids, embodied agents |
| 🏗️ **AI Infrastructure** | Chips, inference, training stacks, the picks-and-shovels layer |
| 🧪 **AI Labs** | Frontier model releases, research, the labs themselves |
| 📊 **Vertical AI** | AI going deep into one industry at a time |

Each beat runs on its own cron, reads its own slice of the shared pool, and feeds one front page, archive, weekly rollup, and morning email.

**Coming next:** a reorganization into six beats along the AI value chain: Agentic Dev, Cloud & Hosting, Compute, Models & Labs, Enterprise Agents, and Physical AI. The taxonomy, feeds, and rubric are drafted in `lib/taxonomy-v2.ts` and `lib/scoring-v2.ts`, but not wired in yet. Because retrieval no longer depends on the beats, the swap is a classifier and config change.

## How a digest gets made

```mermaid
flowchart LR
    A[Daily harvest 07:30 UTC<br/>16-17 Exa searches + 20 RSS feeds] --> B[Noise & industry filter<br/>roundups, index pages, excluded sectors]
    B --> C[Jev decision model<br/>value shift · leverage · beat]
    C --> D[(7-day pool in KV)]
    D --> E[Beat crons rank their slice<br/>top 12 by P meaningful shift]
    E --> F[GPT-5.4 Nano :floor<br/>summary + So What?, cached per story]
    F --> G[Cross-beat dedup + verified lead<br/>coverage check, 14-day lead memory]
    G --> H[Gemini 4 Hydrogen synthesis]
    H --> I[Front page + /archive + /weekly]
    H --> J[Resend beat-grouped email<br/>~7am PT + Sunday rollup]
```

1. **Harvest once a day.** One job (`/api/harvest`, 07:30 UTC) runs [Exa](https://exa.ai) neural queries for every beat over a 72-hour window, legacy's four per-beat TechCrunch queries over 7 days, a VC-blog query on Tuesdays and Thursdays, and 20 verified primary-source RSS/Atom feeds (`openai.com`, `deepmind.google`, `huggingface.co`, `blogs.nvidia.com`, `bostondynamics.com`, `waymo.com`, `stratechery.com`, `simonwillison.net`, etc.). URLs are normalized once, and anything already in the pool is skipped, so each article is fetched and judged once.
2. **Filter the noise.** Deterministic rules (`lib/filters.ts`) drop periodic roundups, dated newsletter issues, section and index pages, aggregator case pages, model cards, and excluded industries. Tracked company names are exempt from the industry exclusions, so a headline about a tracked company still gets through.
3. **Judge with a decision model.** [Jev](https://openrouter.ai) (`typesafe/jev-1.14` on OpenRouter's decisions API) answers four questions per story in one call, with calibrated probabilities instead of generated text: how much it shifts ecosystem strategy, whether it changes who holds leverage, toward which layer value moves, and which beat it belongs to. A story is kept at P(meaningful shift) ≥ 0.7, or at P(structural) ≥ 0.5. Deal-ness alone never admits a story. The week's classifier bill is about $0.04.
4. **Rank each beat's slice.** Each beat cron takes its Jev-kept stories, ranks them by P(meaningful shift) with a small age penalty, and caps the section at 12. If fewer than 6 survive, the best classified-but-not-kept stories backfill up to the floor.
5. **Write the prose.** `openai/gpt-5.4-nano:floor` on OpenRouter's half-price Flex tier (with cross-vendor fallbacks) writes each story's summary and "So What?" line, tags companies, and drops off-topic or excluded items. Its output is cached per story with a `RUBRIC_VERSION`, so a story is written once a week, and any rubric edit triggers a rewrite.
6. **Dedup and choose a verified, unseen lead.** A cross-beat dedup pass keeps the same story from appearing twice. The lead pick (`lib/lead-check.ts`) excludes recent leads persisted in KV (`digest:recent-leads`), then runs one Exa search per candidate (at most 4 a day, about $0.007 each) to see who else covered the story and when. A repost of news older than 5 days can't lead and isn't marked NEW, and a story from an unknown site leads only if a trusted outlet has it too, unless nothing better is available. Then `google/gemini-4-hydrogen:floor` writes the thesis and email subject about that exact lead.
7. **Cache, archive, and deliver.** Results land in Vercel KV (`digest:published` + `digest:archive:YYYY-MM-DD`), power `/`, `/archive`, and `/weekly`, and send a beat-grouped "So What?" morning email (plus a Sunday weekly synthesis) via [Resend](https://resend.com).

The harvest replaced a per-beat search (3-4 Exa queries per beat over 7 days, mostly re-fetching yesterday's results). It ran in shadow for a week before cutover on 2026-12-18 and found 95% of the stories the old path published, with every run finishing in about 2 seconds.

## Built to survive a bad API day

The interesting engineering here is in the failure modes, not the happy path:

- **One-switch rollback.** `RETRIEVAL=harvest` turns on the pool read path; `RETRIEVAL=legacy` (or unset) restores the per-beat search in full. If the pool has nothing for a beat, that beat falls back to the per-beat search on its own and fires an ops alert.
- **Trusted sources (`SOURCE_POLICY=trusted`, off until launch).** Every story must come from a listed outlet, a tracked company writing about itself, or a press release naming a tracked company. The harvest reads about 130 outlet feeds directly and searches only for the rest. Each section then groups headlines by event with one cheap model call and runs one story per event, at most two per outlet and three on policy or markets. Stories that first ran four or more days ago do not come back under another outlet's name. Unset the variable to roll back.
- **Cross-vendor failover + ops alerts.** OpenRouter `:floor` routing prefers half-price Flex capacity and falls back to standard endpoints automatically. Scoring retries and fails over across vendors (`gpt-5.4-nano:floor` -> `gpt-5.6-luna:floor` -> `deepseek-v4.1-flash:floor` -> `gemini-3.5-flash-lite`, or direct Gemini `flash` -> `flash-lite` when `OPENROUTER_API_KEY` is unset). A failed harvest, a failed classifier call, or a scoring fallback triggers a rate-limited ops alert (`lib/alerts.ts`). Failed classifier calls are retried on the next harvest.
- **Untrusted by default.** Web and RSS text is treated as a prompt-injection vector: sanitized, wrapped in unguessable fences, kept out of `systemInstruction`, and verified with `http(s)` URL guards.
- **No silent data loss.** If a beat refresh fails outright, it preserves the existing KV cache, re-throws so Vercel logs an HTTP 500, and surfaces stale beats on `/api/health` and in the email header.
- **Edge-proxied logos & self-hosted fonts.** Company logos serve through `/api/logo/[domain]` so `LOGO_DEV_KEY` stays server-side, and Playfair Display + DM Sans are self-hosted via `next/font/local`.

## Stack

`Next.js` (App Router) · `TypeScript` · `Tailwind` · `OpenRouter` (`lib/llm.ts` 3-slot routing, plus the decisions API for Jev) · `@google/genai` (direct Gemini fallback) · `exa-js` · `Resend` · `@vercel/kv` · `zod` · deployed on `Vercel` with cron + analytics.

## Running it yourself

```bash
npm install
npm run dev              # http://localhost:3000
npm test                 # node --test across the pipeline
npm run build            # production build
npm run eval -- --live   # offline quality scorecard against live production
npm run eval:models      # blind A/B across <$1/mo OpenRouter or Gemini models
npx tsx --env-file=.env.local scripts/preview-edition.ts harvest   # then `build`: a trusted-source edition, no KV writes
npm run harvest:report   # harvest pool vs published stories (needs KV env)
npm run jev:report       # Jev classifier readout (needs KV env)
```

Environment (`.env.local`):

| Var | Purpose |
|-----|---------|
| `RETRIEVAL` | `harvest` reads beats from the daily pool; `legacy` or unset uses the per-beat search |
| `OPENROUTER_API_KEY` | Unified router key: 3-slot cross-vendor routing with fallback, plus the Jev classifier |
| `OPENROUTER_TRIAGE_MODEL` | Slot 1 (legacy-path triage, default `deepseek/deepseek-v4.1-flash:floor`) |
| `OPENROUTER_SCORING_MODEL` | Slot 2 (summaries + "So What?", default `openai/gpt-5.4-nano:floor`) |
| `OPENROUTER_SCORING_FALLBACKS` | Comma-separated Slot 2 fallbacks (`gpt-5.6-luna:floor`, `deepseek-v4.1-flash:floor`, `gemini-3.5-flash-lite`) |
| `OPENROUTER_SYNTHESIS_MODEL` | Slot 3 (daily thesis + weekly rollup, default `google/gemini-4-hydrogen:floor`) |
| `GOOGLE_API_KEY` | Fallback/direct Gemini scoring when `OPENROUTER_API_KEY` is unset |
| `GOOGLE_API_KEY_SYNTHESIS` | Fallback/direct Gemini synthesis when `OPENROUTER_API_KEY` is unset |
| `SOURCE_POLICY` | `trusted` limits stories to `lib/source-list.ts`; anything else or unset turns it off |
| `EXA_API_KEY` | Retrieval |
| `RESEND_API_KEY` | Daily briefing, weekly rollup & ops alerts |
| `LOGO_DEV_KEY` | Company logo proxy (`/api/logo/[domain]`) |
| `CRON_SECRET` | Guards cron and admin routes (constant-time Bearer check) |
| `KV_*` | Vercel KV cache, harvest pool & archive (auto-injected on Vercel) |

### The cron schedule

Defined in [`vercel.json`](vercel.json): the harvest runs first, beats build overnight Pacific time (`10:00-13:00 UTC`, avoiding DeepSeek peak hours and tapping Flex capacity troughs), the morning digest publishes at `14:00 UTC` (~6-7am PT), and Sunday runs refresh the logo map and compile the weekly rollup.

```
07:30 UTC  harvest: Exa + RSS -> filter -> Jev -> pool
10:00 UTC  Physical AI        12:00 UTC  AI Labs
11:00 UTC  AI Infrastructure  13:00 UTC  Vertical AI
14:00 UTC  send daily digest ✉️
Sun 01:00 UTC  prefetch company logos
Sun 15:00 UTC  weekly rollup + email ✉️
```

## Repo map

```
app/page.tsx               homepage (New/Earlier filter, search, lead + beats)
app/archive/               90-day daily edition archive (/archive & /archive/[date])
app/weekly/                Sunday cross-stack weekly rollup (/weekly)
app/api/harvest            daily harvest: retrieve, filter, classify, add to pool
app/api/beat               per-beat build (pool slice or legacy search) + score + cache
app/api/digest             aggregate cached beats on demand
app/api/send-digest        publish to KV + archive + send morning briefing
app/api/weekly-digest      synthesize & email Sunday weekly rollup
app/api/logo/[domain]      server-side Logo.dev proxy
app/api/health             public beat freshness + published digest status
lib/beats.ts               single source of truth for beats (names, colors, order)
lib/harvest.ts             daily harvest, 7-day pool, run summaries
lib/jev-classify.ts        Jev decision-model classifier and keep gate
lib/harvest-score.ts       pool read path: rank a beat's slice, cached scoring
lib/harvest-report.ts      harvest vs published comparison
lib/source-list.ts         trusted outlets: role, rules and feed for each
lib/source-policy.ts       judges one story against the list
lib/event-groups.ts        one story per event, limits per outlet and topic
lib/published-index.ts     what already ran, so old news stays out
lib/exa.ts                 Exa retrieval (harvest jobs + legacy per-beat) & URL normalization
lib/rss.ts                 20 primary-source RSS/Atom feeds & XML parser
lib/filters.ts             deterministic noise/industry filter & So What linter
lib/summarize.ts           triage, scoring, dedup, synthesis, resilience
lib/llm.ts                 3-slot OpenRouter client (triage / scoring / synthesis)
lib/lead-check.ts          lead verification: old-news reposts, trusted coverage
lib/new-stories.ts         NEW marking: same-event matching against the previous edition
lib/story-words.ts         headline word normalization for that matching
lib/beat-digests.ts        KV orchestration, retrieval switch, lead memory, archive
lib/weekly.ts              Sunday weekly synthesis & Outlook-safe email builder
lib/alerts.ts              rate-limited Resend ops alerts
lib/companies.ts           340 tracked companies + canonical tag resolver
lib/email.ts               beat-grouped Outlook-safe morning briefing builder
lib/taxonomy-v2.ts         six-beat value-chain taxonomy (drafted, not wired)
lib/scoring-v2.ts          v2 "So What?" rubric (drafted, not wired)
scripts/eval-digest.ts     offline & --live quality scorecard
scripts/model-ab.ts        blind multi-beat <$1/mo model A/B harness
__tests__/                 pipeline, harvest, resilience, filter, RSS, email & auth tests
```

---

<sub>A personal project by [@madfreakz](https://github.com/madfreakz). Built in the open, running under $1/month in LLM costs (plus Exa + Vercel). ☕</sub>
