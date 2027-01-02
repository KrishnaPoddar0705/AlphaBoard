import { supabase } from '@/lib/supabase'
import { describeCcError } from '@/lib/commandCenter/api'

/**
 * Newsflow: stories about the stocks in coverage, gathered by the backend job
 * (backend/app/newsflow) and read through the news_feed() RPC, which RLS scopes to the
 * caller's coverage (database/migration_newsflow.sql).
 */

export type Tier = 'attention' | 'interesting' | 'general'

export interface NewsSource {
  publisher: string | null
  /** The publisher's website host, e.g. "www.livemint.com" (absent on older rows). */
  site?: string | null
  /** The icon the publisher's homepage declares, an https URL (absent on older rows). */
  icon?: string | null
  url: string
  title: string
  published_at: string | null
}

export interface NewsStory {
  id: string
  title: string
  summary: string | null
  url: string
  publisher: string | null
  published_at: string
  first_seen_at: string
  tier: Tier
  tier_reason: string | null
  source_count: number
  /** The caller's covered tickers this story is about. */
  tickers: string[]
  /** Of those, the ones named in a headline (the rest only in a summary). */
  primary_tickers: string[]
  sources: NewsSource[]
}

export const TIERS: Array<{ tier: Tier; label: string; hint: string }> = [
  { tier: 'attention', label: 'Needs attention', hint: 'Results, guidance, ratings, orders, deals, management, regulators' },
  { tier: 'interesting', label: 'Interesting', hint: 'Analyst views, expansion, launches, dividends, share moves' },
  { tier: 'general', label: 'General', hint: 'Everything else, and market roundups' },
]

export async function listNewsFeed(limit = 300): Promise<NewsStory[]> {
  const res = await supabase.rpc('news_feed', { p_limit: limit })
  if (res.error) throw describeCcError(res.error, 'load Newsflow')
  return (res.data ?? []) as NewsStory[]
}

/**
 * Each covered ticker's exchange symbol, as Newsflow looked it up on Screener: coverage
 * often holds a name ("SUN PHARMA", "SBI") where logos are filed by symbol (SUNPHARMA, SBIN).
 */
export async function listLogoSymbols(): Promise<Record<string, string>> {
  const res = await supabase.from('news_symbols').select('ticker,nse_symbol,bse_code')
  if (res.error) throw describeCcError(res.error, 'load stock symbols')
  const out: Record<string, string> = {}
  for (const r of (res.data ?? []) as Array<{ ticker: string; nse_symbol: string | null; bse_code: string | null }>) {
    const sym = r.nse_symbol || r.bse_code
    if (sym) out[r.ticker] = sym
  }
  return out
}

export function tierCounts(stories: NewsStory[]): Record<Tier, number> {
  const counts: Record<Tier, number> = { attention: 0, interesting: 0, general: 0 }
  for (const s of stories) counts[s.tier] = (counts[s.tier] ?? 0) + 1
  return counts
}

export type Period = 'today' | 'week'

export const PERIODS: Array<{ period: Period; label: string }> = [
  { period: 'today', label: 'Today' },
  { period: 'week', label: 'This week' },
]

/**
 * What the reader has picked. Within one kind a story needs to match any pick (Economic
 * Times or Mint); across kinds it must match every kind (today, and from one of those).
 * An empty list means no filter of that kind.
 */
export interface FeedFilter {
  ticker?: string | null
  tiers?: Tier[]
  periods?: Period[]
  publishers?: string[]
}

export const NO_FILTER: Required<FeedFilter> = { ticker: null, tiers: [], periods: [], publishers: [] }

/** What Newsflow opens on: today's stories that need attention. */
export const DEFAULT_FILTER: Required<FeedFilter> = { ...NO_FILTER, tiers: ['attention'], periods: ['today'] }

/** The start of the reader's today, or of their week (Monday), in local time. */
export function periodStart(period: Period, now: Date = new Date()): Date {
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  if (period === 'week') day.setDate(day.getDate() - ((day.getDay() + 6) % 7))
  return day
}

export function filterStories(stories: NewsStory[], filter: FeedFilter, now: Date = new Date()): NewsStory[] {
  const { ticker, tiers = [], periods = [], publishers: pubs = [] } = filter
  // "Today" lies inside "this week", so picking both means the earlier start.
  const since = periods.length ? Math.min(...periods.map((p) => periodStart(p, now).getTime())) : null
  return stories.filter((s) =>
    (!ticker || s.tickers.includes(ticker))
    && (tiers.length === 0 || tiers.includes(s.tier))
    && (since === null || new Date(s.published_at).getTime() >= since)
    && (pubs.length === 0 || publishers(s).some((p) => pubs.includes(p))))
}

/** Publishers behind the stories, most stories first, then alphabetically. */
export function publisherCounts(stories: NewsStory[]): Array<{ publisher: string; count: number }> {
  const counts = new Map<string, number>()
  for (const s of stories) for (const p of publishers(s)) counts.set(p, (counts.get(p) ?? 0) + 1)
  return [...counts].map(([publisher, count]) => ({ publisher, count }))
    .sort((a, b) => b.count - a.count || a.publisher.localeCompare(b.publisher))
}

/** Adds the value if it is missing, removes it if present. */
export function toggle<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter((v) => v !== value) : [...list, value]
}

/** Tickers with news, most stories first, then alphabetically. */
export function tickersWithNews(stories: NewsStory[]): Array<{ ticker: string; count: number }> {
  const counts = new Map<string, number>()
  for (const s of stories) for (const t of s.tickers) counts.set(t, (counts.get(t) ?? 0) + 1)
  return [...counts].map(([ticker, count]) => ({ ticker, count }))
    .sort((a, b) => b.count - a.count || a.ticker.localeCompare(b.ticker))
}

/** 'TCS.NS' -> 'TCS' for display; the link keeps the full ticker. */
export const displayTicker = (ticker: string) => ticker.replace(/\.(NS|BO)$/i, '')

/** The publishers behind a story, first-seen first, without repeats. */
export function publishers(story: NewsStory): string[] {
  const names = story.sources.map((s) => s.publisher).filter((p): p is string => Boolean(p))
  if (story.publisher && !names.includes(story.publisher)) names.unshift(story.publisher)
  return [...new Set(names)]
}

/** 'Today' / 'Yesterday' / 'Fri 1 Jan', in the reader's own time zone. */
export function dayLabel(iso: string, now: Date = new Date()): string {
  const day = new Date(iso)
  const start = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const days = Math.round((start(now) - start(day)) / 86_400_000)
  if (days <= 0) return 'Today'
  if (days === 1) return 'Yesterday'
  return day.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
}

/** Consecutive stories grouped under their day, keeping the feed's order. */
export function byDay(stories: NewsStory[], now: Date = new Date()): Array<{ day: string; stories: NewsStory[] }> {
  const groups: Array<{ day: string; stories: NewsStory[] }> = []
  for (const s of stories) {
    const day = dayLabel(s.published_at, now)
    const last = groups[groups.length - 1]
    if (last && last.day === day) last.stories.push(s)
    else groups.push({ day, stories: [s] })
  }
  return groups
}

/**
 * Sites of the publishers seen most, for stories saved before each article carried its
 * publisher's site. Keys are lower-case names with "the" and punctuation removed.
 */
const KNOWN_SITES: Record<string, string> = {
  'economic times': 'economictimes.indiatimes.com',
  'moneycontrol': 'www.moneycontrol.com',
  'livemint': 'www.livemint.com',
  'mint': 'www.livemint.com',
  'business standard': 'www.business-standard.com',
  'cnbc tv18': 'www.cnbctv18.com',
  'zee business': 'www.zeebiz.com',
  'times of india': 'timesofindia.indiatimes.com',
  'financial express': 'www.financialexpress.com',
  'hindu businessline': 'www.thehindubusinessline.com',
  'ndtv profit': 'www.ndtvprofit.com',
  'business today': 'www.businesstoday.in',
  'reuters': 'www.reuters.com',
  'yahoo finance': 'finance.yahoo.com',
  'tradingview': 'www.tradingview.com',
  'marketsmojo': 'www.marketsmojo.com',
  'scanxtrade': 'scanx.trade',
  'univest': 'www.univest.in',
}

const HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/

const nameKey = (name: string) =>
  name.toLowerCase().replace(/^the\s+/, '').replace(/[^a-z0-9 ]+/g, '').replace(/\s+/g, ' ').trim()

/** The website of a story's publisher, or null when it is not known. */
export function publisherSite(story: NewsStory, publisher: string | null): string | null {
  if (!publisher) return null
  const site = story.sources.find((s) => s.publisher === publisher && s.site)?.site ?? KNOWN_SITES[nameKey(publisher)]
  return site && HOST.test(site) ? site : null
}

/** The icon a story's publisher's homepage declares, when it is a plain https URL. */
export function publisherIcon(story: NewsStory, publisher: string | null): string | null {
  if (!publisher) return null
  const icon = story.sources.find((s) => s.publisher === publisher && s.icon)?.icon
  if (!icon) return null
  try {
    return new URL(icon).protocol === 'https:' ? icon : null
  } catch {
    return null
  }
}

/** Up to two initials for a publisher without a logo: "Economic Times" -> "ET". */
export function publisherInitials(publisher: string | null): string {
  const words = (publisher ?? '').replace(/^the\s+/i, '').split(/[\s.|-]+/).filter((w) => /^[A-Za-z0-9]/.test(w))
  if (words.length === 0) return '?'
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase()
  return (words[0][0] + words[1][0]).toUpperCase()
}
