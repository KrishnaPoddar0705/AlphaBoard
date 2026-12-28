import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Search } from 'lucide-react'
import type { LearnListing } from '@/lib/learn'
import { findCompanies } from '@/lib/learnCompanies'
import CompanyRow from './CompanyRow'

/** The public page's one input: searches the companies that have a map, as you type. */
export default function CompanyFinder({ companies, to }: { companies: LearnListing[]; to: (symbol: string) => string }) {
  const [text, setText] = useState('')
  const [at, setAt] = useState(0)
  const go = useNavigate()
  const hits = useMemo(() => findCompanies(companies, text), [companies, text])
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setAt((n) => Math.max(0, Math.min(hits.length - 1, n + (e.key === 'ArrowDown' ? 1 : -1)))) }
    if (e.key === 'Enter' && hits[at]) go(to(hits[at].symbol))
    if (e.key === 'Escape') setText('')
  }
  return (
    <div className="relative w-full max-w-xl">
      <label className="flex min-h-14 items-center gap-3 rounded-full border border-[#D7D0C2] bg-[#FFFDF7] px-5 shadow-[0_12px_40px_-14px_rgba(28,27,23,0.28)] focus-within:border-[#1C1B17]">
        <Search className="h-4 w-4 flex-none text-[#6F6A60]" />
        <input value={text} onChange={(e) => { setText(e.target.value); setAt(0) }} onKeyDown={onKey}
          placeholder="Search a company" aria-label="Search a company" autoComplete="off" spellCheck={false}
          className="min-w-0 flex-1 bg-transparent text-base text-[#1C1B17] placeholder:text-[#7A7467] !shadow-none !outline-none !ring-0" />
      </label>
      {text.trim() && (
        <div className="absolute inset-x-2 top-full z-30 mt-2 overflow-hidden rounded-2xl border border-[#D7D0C2] bg-[#FFFDF7] py-1 shadow-[0_20px_50px_-15px_rgba(28,27,23,0.35)]">
          {hits.map((c, i) => <CompanyRow key={c.symbol} c={c} to={to(c.symbol)} active={i === at} />)}
          {!hits.length && <p className="px-4 py-3 text-[13px] text-[#6F6A60]">No map for “{text.trim()}” yet. The list covers the BSE 500.</p>}
        </div>
      )}
    </div>
  )
}
