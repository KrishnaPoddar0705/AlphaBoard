import { useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ThinkingOrb } from 'thinking-orbs'
import type { LearnListing } from '@/lib/learn'
import { findCompanies } from '@/lib/learnCompanies'
import BuildNew from './BuildNew'
import CompanyRow from './CompanyRow'

/**
 * The public page's one input: searches the companies that have a map, as you type, and ends with
 * the way to build one for any other company. The orb is
 * the one on the signed-in search bars (StockSearchBar): composing at rest, searching while you type.
 */
export default function CompanyFinder({ companies, to }: { companies: LearnListing[]; to: (symbol: string) => string }) {
  const [text, setText] = useState('')
  const [at, setAt] = useState(0)
  const go = useNavigate()
  const build = useRef<HTMLDivElement>(null)
  const hits = useMemo(() => findCompanies(companies, text), [companies, text])
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setAt((n) => Math.max(0, Math.min(hits.length - 1, n + (e.key === 'ArrowDown' ? 1 : -1)))) }
    if (e.key === 'Enter' && hits[at]) go(to(hits[at].symbol))
    else if (e.key === 'Enter' && text.trim()) build.current?.querySelector<HTMLElement>('a, button')?.click()
    if (e.key === 'Escape') setText('')
  }
  const orb = text.trim() ? 'searching' : 'composing'
  return (
    <div className="flex w-full max-w-xl flex-col items-center gap-7">
      <div className="flex h-[132px] w-[132px] items-center justify-center rounded-full bg-[radial-gradient(circle_at_50%_45%,#FFFDF7_0%,#F4EFE3_55%,transparent_72%)]">
        <ThinkingOrb state={orb} size={64} theme="light" dotSize={1.15} aria-hidden style={{ transform: 'scale(1.6)' }} />
      </div>
      <div className="relative w-full">
        <label className="flex min-h-14 items-center gap-3 rounded-full border border-[#D7D0C2] bg-[#FFFDF7] px-5 shadow-[0_12px_40px_-14px_rgba(28,27,23,0.28)] focus-within:border-[#1C1B17]">
          <span className="flex h-6 w-6 flex-none items-center justify-center"><ThinkingOrb state={orb} size={20} theme="light" aria-hidden /></span>
          <input value={text} onChange={(e) => { setText(e.target.value); setAt(0) }} onKeyDown={onKey}
            placeholder="Search a company" aria-label="Search a company" autoComplete="off" spellCheck={false}
            className="min-w-0 flex-1 bg-transparent text-base text-[#1C1B17] placeholder:text-[#7A7467] !shadow-none !outline-none !ring-0" />
        </label>
        {text.trim() && (
          <div className="absolute inset-x-2 top-full z-30 mt-2 overflow-hidden rounded-2xl border border-[#D7D0C2] bg-[#FFFDF7] py-1 shadow-[0_20px_50px_-15px_rgba(28,27,23,0.35)]">
            {hits.map((c, i) => <CompanyRow key={c.symbol} c={c} to={to(c.symbol)} active={i === at} />)}
            {!hits.length && <p className="px-4 pb-1 pt-3 text-[12.5px] text-[#6F6A60]">Not one of the ready-made BSE 500 maps.</p>}
            <div ref={build} className={hits.length ? 'mt-1 border-t border-[#E4DDCD] pt-1' : ''}><BuildNew query={text} /></div>
          </div>
        )}
      </div>
    </div>
  )
}
