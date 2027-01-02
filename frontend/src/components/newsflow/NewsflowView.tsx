import { useCallback, useMemo, useState } from 'react'
import { useLogoSymbols, useNewsFeed } from '@/hooks/newsflow/useNewsFeed'
import {
  byDay, DEFAULT_FILTER, filterStories, publisherCounts, tickersWithNews, tierCounts, toggle, type FeedFilter,
} from '@/lib/newsflow/feed'
import { relativeTime } from '@/lib/commandCenter/home'
import { Bone, Loading } from '@/components/command-center/shared/Skeleton'
import FeedFilters from './FeedFilters'
import NewsCard from './NewsCard'
import StockTabs from './StockTabs'

/**
 * Command Center > Newsflow: the last seven days of news about the stocks in coverage,
 * newest first, as the backend job gathers it (every two minutes in the day).
 *
 * Stocks are tabs down the left (a sideways row on a phone). Above the feed, any number
 * of filters: when (today, this week), which label, and which sources. A
 * headline opens the article; a ticker opens the stock's page.
 */
export default function NewsflowView() {
  const { data, isLoading, error, dataUpdatedAt } = useNewsFeed()
  const { data: symbols } = useLogoSymbols()
  const logoSymbol = useCallback((t: string) => symbols?.[t] ?? t, [symbols])
  const [filter, setFilter] = useState<Required<FeedFilter>>(DEFAULT_FILTER)
  const set = (patch: Partial<FeedFilter>) => setFilter((f) => ({ ...f, ...patch }))
  const now = new Date()

  const stories = useMemo(() => data ?? [], [data])
  const shown = useMemo(() => filterStories(stories, filter), [stories, filter])
  // Each control counts what it would show with the other filters as they are.
  const counts = useMemo(() => tierCounts(filterStories(stories, { ...filter, tiers: [] })), [stories, filter])
  const stocks = useMemo(() => {
    const under = new Map(tickersWithNews(filterStories(stories, { ...filter, ticker: null })).map((t) => [t.ticker, t.count]))
    return tickersWithNews(stories).map(({ ticker }) => ({ ticker, count: under.get(ticker) ?? 0 }))
  }, [stories, filter])
  const stockTotal = useMemo(() => filterStories(stories, { ...filter, ticker: null }).length, [stories, filter])
  const sources = useMemo(() => publisherCounts(filterStories(stories, { ticker: filter.ticker })), [stories, filter.ticker])
  const filtering = filter.tiers.length + filter.periods.length + filter.publishers.length > 0

  if (isLoading) {
    return (
      <Loading label="Loading Newsflow" className="flex flex-col gap-3">
        <div className="grid grid-cols-3 gap-2">{[0, 1, 2].map((i) => <Bone key={i} className="h-16 rounded-lg" />)}</div>
        {[0, 1, 2, 3].map((i) => <Bone key={i} className="h-24 rounded-lg" />)}
      </Loading>
    )
  }

  if (error) {
    return (
      <p className="rounded-lg border border-[#E3B3A8] bg-[#FBEDE8] p-4 text-sm text-[#7A1F14]">
        Newsflow could not load: {error.message}
      </p>
    )
  }

  if (stories.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-[#C9C1AF] p-6 text-center text-sm text-[#6F6A60]">
        <p className="font-medium text-[#1C1B17]">No news yet for your coverage.</p>
        <p className="mt-1">
          Newsflow checks the news every two minutes through the day. Stories about the stocks in
          Coverage appear here as they are found; add stocks to Coverage to follow them.
        </p>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-4 md:flex-row md:items-start md:gap-6">
      <StockTabs stocks={stocks} total={stockTotal} selected={filter.ticker} onSelect={(ticker) => set({ ticker })} logoSymbol={logoSymbol} />

      <div className="flex min-w-0 flex-1 flex-col gap-4">
        <FeedFilters
          periods={filter.periods}
          onPeriod={(p) => set({ periods: toggle(filter.periods, p) })}
          tiers={filter.tiers}
          tierCounts={counts}
          onTier={(t) => set({ tiers: toggle(filter.tiers, t) })}
          sources={sources}
          picked={filter.publishers}
          onSource={(p) => set({ publishers: toggle(filter.publishers, p) })}
          active={filtering}
          onClear={() => set({ tiers: [], periods: [], publishers: [] })}
        />

        <p className="font-mono text-[11px] uppercase tracking-[0.1em] text-[#8B857A]">
          {shown.length} {shown.length === 1 ? 'story' : 'stories'} · last 7 days · updated {relativeTime(new Date(dataUpdatedAt).toISOString(), now)}
        </p>

        {shown.length === 0 ? (
          <p className="text-[15px] text-[#6F6A60]">Nothing matches these filters.</p>
        ) : (
          byDay(shown, now).map((group) => (
            <section key={group.day} className="flex flex-col gap-2">
              <h2 className="font-mono text-[12px] uppercase tracking-[0.12em] text-[#6F6A60]">{group.day}</h2>
              {group.stories.map((s) => <NewsCard key={s.id} story={s} now={now} logoSymbol={logoSymbol} />)}
            </section>
          ))
        )}
      </div>
    </div>
  )
}
