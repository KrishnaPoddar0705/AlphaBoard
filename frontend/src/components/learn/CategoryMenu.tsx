import { useMemo, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import type { LearnListing } from '@/lib/learn'
import { shortName } from '@/lib/learnCompanies'
import CompanyRow from './CompanyRow'

/** A quiet "Show categories" that drops a list of sectors; each opens to its companies. */
export default function CategoryMenu({ companies, to }: { companies: LearnListing[]; to: (symbol: string) => string }) {
  const [open, setOpen] = useState(false)
  const [sector, setSector] = useState<string | null>(null)
  const groups = useMemo(() => {
    const by = new Map<string, LearnListing[]>()
    for (const c of companies) by.set(c.sector || 'Other', [...(by.get(c.sector || 'Other') ?? []), c])
    return [...by].sort(([a], [b]) => (a === 'Other' ? 1 : b === 'Other' ? -1 : a.localeCompare(b)))
      .map(([k, rows]) => [k, rows.sort((a, b) => shortName(a).localeCompare(shortName(b)))] as const)
  }, [companies])

  return (
    <div className="flex w-full flex-col items-center">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open}
        className="flex min-h-11 items-center gap-1 text-[12px] text-[#6F6A60] hover:text-[#1C1B17]">
        {open ? 'Hide categories' : 'Show categories'} <ChevronDown className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <ul className="lr-fade max-h-[52vh] w-full max-w-xl overflow-y-auto overscroll-contain rounded-xl border border-[#D7D0C2] bg-[#FFFDF7]">
          {groups.map(([name, rows]) => (
            <li key={name} className="border-b border-[#EFE9DA] last:border-0">
              <button type="button" onClick={() => setSector(sector === name ? null : name)} aria-expanded={sector === name}
                className="sticky top-0 z-10 flex min-h-11 w-full items-center justify-between gap-3 bg-[#FFFDF7] px-4 text-left text-[13.5px] text-[#1C1B17] hover:bg-[#F4EFE3]">
                <span>{name}</span>
                <span className="flex items-center gap-2 text-[12px] tabular-nums text-[#6F6A60]">{rows.length}<ChevronDown className={`h-3.5 w-3.5 transition-transform ${sector === name ? 'rotate-180' : ''}`} /></span>
              </button>
              {sector === name && <ul className="pb-2">{rows.map((c) => <li key={c.symbol}><CompanyRow c={c} to={to(c.symbol)} /></li>)}</ul>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
