import { describe, expect, it } from 'vitest'
import {
  byDay, dayLabel, displayTicker, filterStories, NO_FILTER, periodStart, publisherCounts, publisherInitials,
  publisherSite, publishers, tickersWithNews, tierCounts, toggle, type NewsStory, type Period,
} from './feed'

const story = (over: Partial<NewsStory>): NewsStory => ({
  id: 'x', title: 'T', summary: null, url: 'https://e.com', publisher: 'Mint',
  published_at: '2027-01-02T05:00:00Z', first_seen_at: '2027-01-02T05:01:00Z',
  tier: 'general', tier_reason: 'News', source_count: 1, tickers: ['TCS'], primary_tickers: ['TCS'],
  sources: [], ...over,
})

const FEED = [
  story({ id: 'a', tier: 'attention', tickers: ['TCS', 'INFY'] }),
  story({ id: 'b', tier: 'interesting', tickers: ['INFY'] }),
  story({ id: 'c', tier: 'general', tickers: ['SBIN.NS'], first_seen_at: '2027-01-02T06:00:00Z' }),
]

describe('newsflow feed', () => {
  it('counts stories per tier', () => {
    expect(tierCounts(FEED)).toEqual({ attention: 1, interesting: 1, general: 1 })
  })

  it('filters by tier and by stock together', () => {
    expect(filterStories(FEED, { ticker: 'INFY' }).map((s) => s.id)).toEqual(['a', 'b'])
    expect(filterStories(FEED, { tiers: ['attention'], ticker: 'INFY' }).map((s) => s.id)).toEqual(['a'])
    expect(filterStories(FEED, { tiers: ['attention', 'general'] }).map((s) => s.id)).toEqual(['a', 'c'])
    expect(filterStories(FEED, NO_FILTER)).toHaveLength(3)
  })

  it('filters by today and this week in local time, the wider pick winning', () => {
    const now = new Date(2027, 0, 6, 15) // Wednesday afternoon
    const at = (d: number, h: number) => new Date(2027, 0, d, h).toISOString()
    const feed = [
      story({ id: 'today', published_at: at(6, 9) }),
      story({ id: 'monday', published_at: at(4, 9) }),
      story({ id: 'lastweek', published_at: at(2, 9) }),
    ]
    const ids = (periods: Period[]) => filterStories(feed, { periods }, now).map((s) => s.id)
    expect(ids(['today'])).toEqual(['today'])
    expect(ids(['week'])).toEqual(['today', 'monday'])
    expect(ids(['today', 'week'])).toEqual(['today', 'monday'])
    expect(ids([])).toHaveLength(3)
    expect(periodStart('week', new Date(2027, 0, 3, 12)).getDate()).toBe(28) // Sunday -> the Monday before
  })

  it('filters by any of the picked sources, and combines with the other filters', () => {
    const src = (publisher: string) => ({ publisher, url: publisher, title: 't', published_at: null })
    const feed = [
      story({ id: 'et', publisher: 'Economic Times', sources: [src('Economic Times'), src('Mint')] }),
      story({ id: 'mint', publisher: 'Mint', sources: [src('Mint')], tier: 'attention' }),
      story({ id: 'bs', publisher: 'Business Standard', sources: [src('Business Standard')] }),
    ]
    expect(filterStories(feed, { publishers: ['Mint'] }).map((s) => s.id)).toEqual(['et', 'mint'])
    expect(filterStories(feed, { publishers: ['Economic Times', 'Business Standard'] }).map((s) => s.id)).toEqual(['et', 'bs'])
    expect(filterStories(feed, { publishers: ['Mint'], tiers: ['attention'] }).map((s) => s.id)).toEqual(['mint'])
    expect(publisherCounts(feed)).toEqual([
      { publisher: 'Mint', count: 2 }, { publisher: 'Business Standard', count: 1 }, { publisher: 'Economic Times', count: 1 },
    ])
    expect(toggle(toggle(['a'], 'b'), 'a')).toEqual(['b'])
  })

  it('lists tickers with news, busiest first', () => {
    expect(tickersWithNews(FEED)).toEqual([
      { ticker: 'INFY', count: 2 }, { ticker: 'SBIN.NS', count: 1 }, { ticker: 'TCS', count: 1 },
    ])
  })

  it('shows exchange-suffixed tickers bare', () => {
    expect(displayTicker('SBIN.NS')).toBe('SBIN')
    expect(displayTicker('532540.BO')).toBe('532540')
    expect(displayTicker('TCS')).toBe('TCS')
  })

  it('names each publisher once, the first article first', () => {
    const s = story({
      publisher: 'Mint',
      sources: [
        { publisher: 'Mint', url: 'u1', title: 't', published_at: null },
        { publisher: 'Economic Times', url: 'u2', title: 't', published_at: null },
        { publisher: 'Economic Times', url: 'u3', title: 't', published_at: null },
      ],
    })
    expect(publishers(s)).toEqual(['Mint', 'Economic Times'])
  })

  it('labels days and groups consecutive stories under them', () => {
    const now = new Date(2027, 0, 2, 12, 0)
    expect(dayLabel(new Date(2027, 0, 2, 9, 0).toISOString(), now)).toBe('Today')
    expect(dayLabel(new Date(2027, 0, 1, 23, 0).toISOString(), now)).toBe('Yesterday')
    expect(dayLabel(new Date(2026, 11, 30, 9, 0).toISOString(), now)).toMatch(/30 Dec/)
    const groups = byDay([
      story({ id: '1', published_at: new Date(2027, 0, 2, 10).toISOString() }),
      story({ id: '2', published_at: new Date(2027, 0, 2, 8).toISOString() }),
      story({ id: '3', published_at: new Date(2027, 0, 1, 8).toISOString() }),
    ], now)
    expect(groups.map((g) => [g.day, g.stories.map((s) => s.id)])).toEqual([['Today', ['1', '2']], ['Yesterday', ['3']]])
  })

  it('finds the publisher\'s site from its article, else from the known list', () => {
    const s = story({ sources: [{ publisher: 'Kalkine India', site: 'kalkinemedia.com', url: 'u', title: 't', published_at: null }] })
    expect(publisherSite(s, 'Kalkine India')).toBe('kalkinemedia.com')
    expect(publisherSite(s, 'The Economic Times')).toBe('economictimes.indiatimes.com')
    expect(publisherSite(s, 'CNBC TV18')).toBe('www.cnbctv18.com')
    expect(publisherSite(s, 'Some Blog')).toBeNull()
    expect(publisherSite(s, null)).toBeNull()
  })

  it('never builds a logo URL from a site that is not a plain host', () => {
    const s = story({ sources: [{ publisher: 'X', site: 'evil.com/x?y', url: 'u', title: 't', published_at: null }] })
    expect(publisherSite(s, 'X')).toBeNull()
  })

  it('gives publishers without a logo their initials', () => {
    expect(publisherInitials('The Economic Times')).toBe('ET')
    expect(publisherInitials('Livemint')).toBe('LI')
    expect(publisherInitials('scanx.trade')).toBe('ST')
    expect(publisherInitials(null)).toBe('?')
  })
})
