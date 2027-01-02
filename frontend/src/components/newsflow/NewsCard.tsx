import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ExternalLink } from 'lucide-react'
import CompanyLogo from '@/components/learn/CompanyLogo'
import { relativeTime } from '@/lib/commandCenter/home'
import { displayTicker, publisherIcon, publishers, publisherSite, type NewsStory } from '@/lib/newsflow/feed'
import PublisherLogo from './PublisherLogo'
import { TIER_STYLE } from './tierStyle'

/** Arrived in the last ten minutes. */
const isFresh = (story: NewsStory, now: Date) => now.getTime() - new Date(story.first_seen_at).getTime() < 10 * 60_000

/**
 * One story: its label, the full headline (opens the article), where it came from and
 * when, and the covered stocks it is about, each linking to that stock's page.
 */
export default function NewsCard({ story, now = new Date(), logoSymbol = (t) => t }: {
  story: NewsStory; now?: Date; logoSymbol?: (ticker: string) => string
}) {
  const [showSources, setShowSources] = useState(false)
  const style = TIER_STYLE[story.tier]
  const names = publishers(story)
  const others = story.sources.filter((s) => s.url !== story.url)

  return (
    <article className="relative overflow-hidden rounded-lg border border-[#D7D0C2] bg-[#FBF7ED] py-3 pl-4 pr-3">
      <span aria-hidden className={`absolute inset-y-0 left-0 w-1 ${style.bar}`} />

      <div className="mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[11px] uppercase tracking-[0.08em]">
        <span className={`rounded border px-1.5 py-0.5 ${style.chip} ${style.text}`}>{style.label}</span>
        {story.tier_reason && story.tier_reason !== 'News' && <span className="text-[#6F6A60]">{story.tier_reason}</span>}
        {isFresh(story, now) && <span className="rounded bg-[#1C1B17] px-1.5 py-0.5 text-[#F7F2E6]">New</span>}
        {/* The source, top right. */}
        <span className="ml-auto inline-flex min-w-0 items-center gap-1.5 font-sans text-[13px] normal-case tracking-normal text-[#6F6A60]">
          <PublisherLogo publisher={names[0] ?? null} site={publisherSite(story, names[0] ?? null)} icon={publisherIcon(story, names[0] ?? null)} />
          <span className="truncate font-medium text-[#3F3C35]">{names[0] ?? 'Unknown source'}</span>
          <span className="shrink-0">· {relativeTime(story.published_at, now)}</span>
        </span>
      </div>

      <a
        href={story.url}
        target="_blank"
        rel="noopener noreferrer"
        className="group block text-[16px] font-semibold leading-snug text-[#1C1B17] hover:underline"
      >
        {story.title}
        <ExternalLink className="ml-1 inline h-3.5 w-3.5 align-[-2px] text-[#8B857A] opacity-0 transition-opacity group-hover:opacity-100" />
      </a>

      {story.summary && <p className="mt-1 line-clamp-3 text-[14px] leading-relaxed text-[#3F3C35]">{story.summary}</p>}

      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[13px] text-[#6F6A60]">
        <div className="flex flex-wrap gap-1.5">
          {story.tickers.map((t) => {
            const named = story.primary_tickers.includes(t)
            return (
              <Link
                key={t}
                to={`/command-center/stock/${encodeURIComponent(t)}`}
                title={named ? `Open ${t}` : `Open ${t} (named in the summary, not the headline)`}
                className={[
                  'inline-flex items-center gap-1.5 rounded-full border py-0.5 pl-0.5 pr-2.5 font-mono text-[12px] hover:border-[#1C1B17]',
                  named ? 'border-[#C9C1AF] bg-white text-[#1C1B17]' : 'border-dashed border-[#C9C1AF] text-[#6F6A60]',
                ].join(' ')}
              >
                <CompanyLogo symbol={logoSymbol(t)} name={displayTicker(t)} size={18} round />
                {displayTicker(t)}
              </Link>
            )
          })}
        </div>
        {others.length > 0 && (
          <button
            type="button"
            onClick={() => setShowSources((v) => !v)}
            className="underline decoration-dotted underline-offset-2 hover:text-[#1C1B17]"
            aria-expanded={showSources}
          >
            {showSources ? 'Hide' : `+${others.length} more`} source{others.length === 1 ? '' : 's'}
          </button>
        )}
      </div>

      {showSources && (
        <ul className="mt-2 space-y-1 border-t border-[#E4DDCE] pt-2 text-[13px]">
          {others.map((s) => (
            <li key={s.url} className="flex items-start gap-1.5">
              <span className="mt-px">
                <PublisherLogo publisher={s.publisher} site={publisherSite(story, s.publisher)} icon={publisherIcon(story, s.publisher)} />
              </span>
              <a href={s.url} target="_blank" rel="noopener noreferrer" className="text-[#3F3C35] hover:underline">
                <span className="font-medium">{s.publisher ?? 'Source'}</span>: {s.title}
              </a>
            </li>
          ))}
        </ul>
      )}
    </article>
  )
}
