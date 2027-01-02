import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import NewsCard from './NewsCard'
import type { NewsStory } from '@/lib/newsflow/feed'

const NOW = new Date('2027-01-02T06:00:00Z')

const STORY: NewsStory = {
  id: 's1',
  title: 'TCS Q3 results: net profit rises 8% to Rs 12,380 crore, beats estimates on strong deal wins',
  summary: 'Revenue grew 5% in constant currency.',
  url: 'https://example.com/tcs-q3',
  publisher: 'The Economic Times',
  published_at: '2027-01-02T05:30:00Z',
  first_seen_at: '2027-01-02T05:55:00Z',
  tier: 'attention',
  tier_reason: 'Results',
  source_count: 2,
  tickers: ['TCS', 'INFY.NS'],
  primary_tickers: ['TCS'],
  sources: [
    { publisher: 'The Economic Times', url: 'https://example.com/tcs-q3', title: 'TCS Q3 results', published_at: null },
    { publisher: 'Mint', url: 'https://example.com/mint-tcs', title: 'TCS Q3 net profit rises 8%', published_at: null },
  ],
}

const render = (story: NewsStory) =>
  renderToStaticMarkup(<MemoryRouter><NewsCard story={story} now={NOW} /></MemoryRouter>)

describe('NewsCard', () => {
  const html = render(STORY)

  it('shows the whole headline, linking to the article in a new tab', () => {
    expect(html).toContain('TCS Q3 results: net profit rises 8% to Rs 12,380 crore, beats estimates on strong deal wins')
    expect(html).toMatch(/href="https:\/\/example.com\/tcs-q3" target="_blank" rel="noopener noreferrer"/)
  })

  it('links each stock to its page, showing exchange suffixes bare', () => {
    expect(html).toContain('href="/command-center/stock/TCS"')
    expect(html).toContain('href="/command-center/stock/INFY.NS"')
    expect(html).toMatch(/>INFY</)
  })

  it('labels the story and says where and when it came from', () => {
    expect(html).toContain('Needs attention')
    expect(html).toContain('Results')
    expect(html).toContain('>The Economic Times</span>')
    expect(html).toContain('· 30m ago')
    // The source sits in the top row, before the headline.
    expect(html.indexOf('The Economic Times</span>')).toBeLessThan(html.indexOf(STORY.title))
    expect(html).toContain('+1 more source')
    expect(html).toContain('>New<')          // arrived five minutes ago
  })

  it('has no "New" badge or extra-sources button for an old single-source story', () => {
    const old = render({ ...STORY, first_seen_at: '2027-01-01T05:00:00Z', sources: STORY.sources.slice(0, 1) })
    expect(old).not.toContain('>New<')
    expect(old).not.toContain('more source')
  })

  it('shows each publisher\'s logo from its own site, or its initials', () => {
    expect(html).toContain('src="https://economictimes.indiatimes.com/favicon.ico"')
    const unknown = render({ ...STORY, publisher: 'Some Blog', sources: [{ ...STORY.sources[0], publisher: 'Some Blog' }] })
    expect(unknown).not.toContain('favicon.ico')
    expect(unknown).toContain('>SB<')
    const withIcon = render({
      ...STORY, sources: [{ ...STORY.sources[0], site: 'economictimes.indiatimes.com', icon: 'https://img.et.com/logo.png' }],
    })
    expect(withIcon).toContain('src="https://img.et.com/logo.png"')
    const unsafe = render({ ...STORY, sources: [{ ...STORY.sources[0], icon: 'http://img.et.com/logo.png' }] })
    expect(unsafe).not.toContain('http://img.et.com')
  })
})
