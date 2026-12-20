import { useState, type ReactNode } from 'react'
import { Loader2, Search } from 'lucide-react'
import { ThinkingOrb } from 'thinking-orbs'
import { useListedSearch } from '@/hooks/commandCenter/useListedStock'
import type { Listing } from '@/lib/commandCenter/listed'

interface Props {
  /** Picking a listing; the box clears once this resolves. */
  onPick: (hit: Listing) => void | Promise<void>
  /** Enter with no listing found, e.g. Learn sends the words on for its own resolver. */
  onFreeText?: (text: string) => void
  /** The badge on a result ("Add & run", "Covered"); dark marks the action that adds something. */
  tagFor?: (hit: Listing) => { label: string; dark?: boolean }
  /** The centre card with the orb hero; without it, a slim bar for above a page. */
  hero?: { eyebrow?: string; title: string; subtitle?: string }
  /** The hero fills the screen (default); false keeps it short so what follows stays in view. */
  tall?: boolean
  placeholder: string
  ariaLabel: string
  /** What the page is doing with a pick (adding, starting...). Locks the box and spins the orb. */
  working?: string | null
  error?: string | null
  /** Under the bar in the hero: suggested pills and the like. */
  children?: ReactNode
}

/**
 * The floating "AI search" bar shared by Forensics and Learn: a rounded bar with a thinking
 * orb that searches real listings (name, ticker, BSE code or misspelling, through
 * /api/stocks/search) and drops a list of them. The page decides what a pick does.
 */
export default function StockSearchBar({ onPick, onFreeText, tagFor, hero, tall = true, placeholder, ariaLabel, working = null, error = null, children }: Props) {
  const [query, setQuery] = useState('')
  const { hits, corrected, searching, error: searchError } = useListedSearch(query)
  const shownError = error ?? searchError
  const busy = !!working

  const pick = async (hit: Listing) => {
    await onPick(hit)
    setQuery('')
  }
  const submit = () => {
    if (busy) return
    if (hits[0]) void pick(hits[0])
    else if (onFreeText && query.trim() && !searching) onFreeText(query.trim())
  }

  // The orb says what is happening: composing at rest, searching while results come, solving while the page works.
  const orbState = busy ? 'solving' : searching ? 'searching' : 'composing'
  const open = query.trim().length >= 2 && (hits.length > 0 || !!shownError || busy)

  const results = open && (
    <>
      {busy && <p className="px-4 py-3 font-mono text-[11.5px] text-[#2C4F7C]">{working}</p>}
      {corrected && !busy && hits.length > 0 && (
        <p className="border-b border-[#EFE9DA] px-4 py-2 font-mono text-[10.5px] text-[#6F6A60]">
          Showing results for <span className="text-[#1C1B17]">{corrected}</span>
        </p>
      )}
      {shownError && !busy && <p className="px-4 py-3 font-mono text-[11.5px] text-[#B23B2A]">{shownError}</p>}
      {!busy && hits.length > 0 && (
        <ul role="listbox" aria-label="Stocks found" className="max-h-80 overflow-y-auto py-1">
          {hits.map((h) => {
            const tag = tagFor?.(h)
            return (
              <li key={h.symbol}>
                <button type="button" role="option" aria-selected={false} onClick={() => void pick(h)}
                  className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition-colors hover:bg-[#F4EFE3]">
                  <span className="min-w-0">
                    <span className="block font-mono text-[12px] font-semibold text-[#1C1B17]">{h.symbol}</span>
                    <span className="block truncate font-mono text-[11px] text-[#6F6A60]">{h.name} · {h.market}</span>
                  </span>
                  {tag && (
                    <span className={`flex-none rounded-full px-2 py-0.5 font-mono text-[10px] ${tag.dark ? 'bg-[#1C1B17] text-[#F7F2E6]' : 'bg-[#EFE9DA] text-[#3F3C35]'}`}>
                      {tag.label}
                    </span>
                  )}
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </>
  )

  const field = (big: boolean) => (
    <input
      value={query}
      onChange={(e) => setQuery(e.target.value)}
      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); submit() } }}
      placeholder={placeholder}
      aria-label={ariaLabel}
      disabled={busy}
      autoFocus={big}
      className={`min-w-0 flex-1 bg-transparent font-mono text-[#1C1B17] placeholder:text-[#8B857A] focus:outline-none ${big ? 'text-[15px]' : 'text-[12px]'}`}
    />
  )

  if (!hero) {
    return (
      <div className="relative">
        <div className="flex items-center gap-2 rounded-full border border-[#D7D0C2] bg-[#FFFDF7] px-3 py-1.5 shadow-sm focus-within:border-[#1C1B17]">
          {searching || busy ? <Loader2 className="h-3.5 w-3.5 animate-spin text-[#8B857A]" /> : <Search className="h-3.5 w-3.5 text-[#8B857A]" />}
          {field(false)}
        </div>
        {results && (
          <div className="absolute inset-x-0 top-full z-30 mt-1.5 overflow-hidden rounded-2xl border border-[#D7D0C2] bg-[#FFFDF7] shadow-xl">{results}</div>
        )}
      </div>
    )
  }

  return (
    <section className={`flex flex-col items-center justify-center px-4 ${tall ? 'min-h-[calc(100dvh-16rem)] pb-16' : 'py-6'}`}>
      <div className="flex h-[132px] w-[132px] items-center justify-center rounded-full bg-[radial-gradient(circle_at_50%_45%,#FFFDF7_0%,#F4EFE3_55%,transparent_72%)]">
        <ThinkingOrb state={orbState} size={64} theme="light" dotSize={1.15} aria-hidden style={{ transform: 'scale(1.6)' }} />
      </div>
      {hero.eyebrow && <p className="mt-6 font-mono text-[10.5px] uppercase tracking-[0.14em] text-[#8A8476]">{hero.eyebrow}</p>}
      <h2 className={`${hero.eyebrow ? 'mt-1' : 'mt-6'} text-center font-mono text-xl font-semibold tracking-tight text-[#1C1B17]`}>{hero.title}</h2>
      {hero.subtitle && <p className="mt-2 max-w-md text-center font-mono text-[11.5px] leading-relaxed text-[#6F6A60]">{hero.subtitle}</p>}
      <div className="relative mt-7 w-full max-w-xl">
        <div className="flex items-center gap-3 rounded-full border border-[#D7D0C2] bg-[#FFFDF7] py-2 pl-3 pr-2 shadow-[0_12px_40px_-12px_rgba(28,27,23,0.28)] transition-shadow focus-within:border-[#1C1B17] focus-within:shadow-[0_16px_48px_-12px_rgba(28,27,23,0.38)]">
          <span className="flex h-8 w-8 flex-none items-center justify-center">
            <ThinkingOrb state={orbState} size={20} theme="light" aria-hidden />
          </span>
          {field(true)}
          <button type="button" aria-label="Search" disabled={busy || (!hits[0] && !(onFreeText && query.trim()))} onClick={submit}
            className="flex h-9 w-9 flex-none items-center justify-center rounded-full bg-[#1C1B17] text-[#F7F2E6] transition-opacity disabled:opacity-30">
            {searching || busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
          </button>
        </div>
        {results && (
          <div className="absolute inset-x-2 top-full z-30 mt-2 overflow-hidden rounded-2xl border border-[#D7D0C2] bg-[#FFFDF7] shadow-[0_20px_50px_-15px_rgba(28,27,23,0.35)]">{results}</div>
        )}
      </div>
      {children && <div className="mt-4 w-full max-w-xl">{children}</div>}
    </section>
  )
}
