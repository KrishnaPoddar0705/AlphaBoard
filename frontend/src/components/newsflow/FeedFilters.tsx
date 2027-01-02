import { useState } from 'react'
import { PERIODS, TIERS, type Period, type Tier } from '@/lib/newsflow/feed'
import { TIER_STYLE } from './tierStyle'

const SHOWN_SOURCES = 8

interface Props {
  periods: Period[]
  onPeriod: (p: Period) => void
  tiers: Tier[]
  tierCounts: Record<Tier, number>
  onTier: (t: Tier) => void
  sources: Array<{ publisher: string; count: number }>
  picked: string[]
  onSource: (publisher: string) => void
  active: boolean
  onClear: () => void
}

/**
 * The filters above the feed: when (today, this week), which label, which sources. Any
 * number can be on; the busiest sources show first and the rest behind "more".
 */
export default function FeedFilters({
  periods, onPeriod, tiers, tierCounts, onTier, sources, picked, onSource, active, onClear,
}: Props) {
  const [all, setAll] = useState(false)
  // Keep a picked source visible even when it sits past the first few.
  const visible = all ? sources : sources.filter((s, i) => i < SHOWN_SOURCES || picked.includes(s.publisher))
  const hidden = sources.length - visible.length

  return (
    <div className="flex flex-col gap-2.5">
      <Row label="When" aria="Filter by time">
        {PERIODS.map(({ period, label }) => (
          <Chip key={period} on={periods.includes(period)} onClick={() => onPeriod(period)}>{label}</Chip>
        ))}
        {active && (
          <button type="button" onClick={onClear} className="ml-auto text-[13px] text-[#6F6A60] underline decoration-dotted underline-offset-2 hover:text-[#1C1B17]">
            Clear filters
          </button>
        )}
      </Row>

      <Row label="Label" aria="Filter by label">
        {TIERS.map(({ tier, hint }) => (
          <Chip key={tier} on={tiers.includes(tier)} onClick={() => onTier(tier)} title={hint}>
            <span aria-hidden className={`mr-1.5 inline-block h-2 w-2 rounded-full align-[1px] ${TIER_STYLE[tier].bar}`} />
            {TIER_STYLE[tier].label} <Count>{tierCounts[tier]}</Count>
          </Chip>
        ))}
      </Row>

      {sources.length > 0 && (
        <Row label="Sources" aria="Filter by source">
          {visible.map(({ publisher, count }) => (
            <Chip key={publisher} on={picked.includes(publisher)} onClick={() => onSource(publisher)}>
              {publisher} <Count>{count}</Count>
            </Chip>
          ))}
          {(hidden > 0 || all) && sources.length > SHOWN_SOURCES && (
            <button type="button" onClick={() => setAll((v) => !v)} className="px-1 text-[13px] text-[#6F6A60] underline decoration-dotted underline-offset-2 hover:text-[#1C1B17]">
              {all ? 'Fewer' : `+${hidden} more`}
            </button>
          )}
        </Row>
      )}
    </div>
  )
}

function Row({ label, aria, children }: { label: string; aria: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label={aria}>
      <span className="w-full shrink-0 font-mono text-[11px] uppercase tracking-[0.1em] text-[#8B857A] sm:w-16">{label}</span>
      {children}
    </div>
  )
}

const Count = ({ children }: { children: React.ReactNode }) => <span className="ml-0.5 opacity-60">{children}</span>

function Chip({ on, onClick, title, children }: {
  on: boolean; onClick: () => void; title?: string; children: React.ReactNode
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      title={title}
      onClick={onClick}
      className={[
        'rounded-full border px-3.5 py-1.5 text-[14px] leading-5 transition-colors',
        on ? 'border-[#1C1B17] bg-[#1C1B17] text-[#F7F2E6]' : 'border-[#D7D0C2] bg-[#FBF7ED] text-[#3F3C35] hover:border-[#8B857A]',
      ].join(' ')}
    >
      {children}
    </button>
  )
}
