import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import type { LearnListing } from '@/lib/learn'
import { largest, shortName } from '@/lib/learnCompanies'
import CompanyLogo from './CompanyLogo'

const PER_ROW = 24

/** Two rows of company pills drifting past in opposite directions; pointing at a row holds it still. */
export default function CompanyDrift({ companies, to }: { companies: LearnListing[]; to: (symbol: string) => string }) {
  const rows = useMemo(() => {
    const top = largest(companies, PER_ROW * 2)
    return [top.filter((_, i) => i % 2 === 0), top.filter((_, i) => i % 2 === 1)].filter((r) => r.length)
  }, [companies])
  return (
    <div className="flex w-full flex-col gap-2.5" aria-label="Companies to open">
      {rows.map((row, r) => (
        <div key={r} className="lr-drift" data-back={r ? '' : undefined} style={{ '--lap': `${row.length * 3.6}s` } as React.CSSProperties}>
          <div>
            {/* Logos load at once: a pill slid into view by an animation does not trigger lazy loading.
                The row twice over, so the loop has no seam; the copy is for the eye only. */}
            {[false, true].map((copy) => (
              <ul key={String(copy)} className="flex" aria-hidden={copy || undefined}>
                {row.map((c) => (
                  <li key={c.symbol} className="pr-2.5">
                    <Link to={to(c.symbol)} tabIndex={copy ? -1 : undefined}
                      className="flex min-h-10 items-center gap-2 whitespace-nowrap rounded-full border border-[#D7D0C2] bg-[#FFFDF7] py-1.5 pl-2 pr-4 text-[13px] text-[#1C1B17] transition-colors hover:border-[#1C1B17]">
                      <CompanyLogo symbol={c.symbol} name={shortName(c)} size={24} eager />{shortName(c)}
                    </Link>
                  </li>
                ))}
              </ul>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}
