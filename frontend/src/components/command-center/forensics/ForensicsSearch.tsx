import { useMemo, useState } from 'react'
import { Loader2, Search } from 'lucide-react'
import { ThinkingOrb } from 'thinking-orbs'
import { useRunForensics } from '@/hooks/commandCenter/useForensics'
import { useAddListedStock, useListedSearch } from '@/hooks/commandCenter/useListedStock'
import type { ForensicRow } from '@/lib/commandCenter/forensics'
import { coveredFor, type Listing } from '@/lib/commandCenter/listed'
import { sectorOptions } from '@/lib/commandCenter/sectors'
import type { CoverageBoardRow } from '@/lib/commandCenter/types'

interface Props {
  stocks: CoverageBoardRow[]
  byCoverage: Map<string, ForensicRow>
  onOpen: (ticker: string) => void
  /** A slim bar above an open report, rather than the centre card. */
  compact?: boolean
}

/**
 * The way into Forensics: search any listed company, by name, ticker, BSE code or a
 * misspelling (backend/app/stock_search.py). A stock the desk already tracks opens (and
 * runs, if it never has); one it does not is added to coverage first, with its sector
 * looked up and matched to the desk's own sectors, then the run starts.
 */
export default function ForensicsSearch({ stocks, byCoverage, onOpen, compact = false }: Props) {
  const [query, setQuery] = useState('')
  const [failed, setFailed] = useState<string | null>(null)
  const [working, setWorking] = useState<string | null>(null)
  const { hits, corrected, searching, error: searchError } = useListedSearch(query)
  const addListed = useAddListedStock()
  const run = useRunForensics()
  const deskSectors = useMemo(() => sectorOptions(stocks), [stocks])
  const error = failed ?? searchError

  const pick = async (hit: Listing) => {
    setFailed(null)
    const known = coveredFor(hit, stocks)
    try {
      if (known) {
        if (!byCoverage.get(known.id)) await run.mutateAsync(known.id)
        onOpen(known.ticker)
      } else {
        const row = await addListed.add(hit, deskSectors, { onStep: setWorking })
        setWorking(`Starting forensics on ${row.ticker}…`)
        await run.mutateAsync(row.id)
        onOpen(row.ticker)
      }
      setQuery('')
    } catch (err) {
      setFailed(err instanceof Error ? err.message : 'Could not start the report.')
    } finally {
      setWorking(null)
    }
  }

  // The orb says what is happening: composing at rest, searching while results come, solving while it adds and starts.
  const orbState = working ? 'solving' : searching ? 'searching' : 'composing'

  const results = (hits.length > 0 || error || working) && (
    <>
      {working && <p className="px-4 py-3 font-mono text-[11.5px] text-[#2C4F7C]">{working}</p>}
      {corrected && !working && hits.length > 0 && (
        <p className="border-b border-[#EFE9DA] px-4 py-2 font-mono text-[10.5px] text-[#6F6A60]">Showing results for <span className="text-[#1C1B17]">{corrected}</span></p>
      )}
      {error && <p className="px-4 py-3 font-mono text-[11.5px] text-[#B23B2A]">{error}</p>}
      {!working && hits.length > 0 && (
        <ul role="listbox" aria-label="Stocks found" className="py-1">
          {hits.map((h) => {
            const known = coveredFor(h, stocks)
            const row = known ? byCoverage.get(known.id) : undefined
            return (
              <li key={h.symbol}>
                <button type="button" role="option" aria-selected={false} onClick={() => void pick(h)}
                  className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition-colors hover:bg-[#F4EFE3]">
                  <span className="min-w-0">
                    <span className="block font-mono text-[12px] font-semibold text-[#1C1B17]">{h.symbol}</span>
                    <span className="block truncate font-mono text-[11px] text-[#6F6A60]">{h.name} · {h.market}</span>
                  </span>
                  <span className={`flex-none rounded-full px-2 py-0.5 font-mono text-[10px] ${known ? 'bg-[#EFE9DA] text-[#3F3C35]' : 'bg-[#1C1B17] text-[#F7F2E6]'}`}>
                    {known ? (row?.status === 'ready' ? 'Open report' : 'Tracked · run') : 'Add & run'}
                  </span>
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
      onKeyDown={(e) => { if (e.key === 'Enter' && hits[0] && !working) { e.preventDefault(); void pick(hits[0]) } }}
      placeholder={big ? 'Which company should I take apart?' : 'Search any listed company'}
      aria-label="Search any stock for a forensic report"
      disabled={!!working}
      autoFocus={big}
      className={`min-w-0 flex-1 bg-transparent font-mono text-[#1C1B17] placeholder:text-[#8B857A] focus:outline-none ${big ? 'text-[15px]' : 'text-[12px]'}`}
    />
  )

  if (compact) {
    return (
      <div className="relative mb-3">
        <div className="flex items-center gap-2 rounded-full border border-[#D7D0C2] bg-[#FFFDF7] px-3 py-1.5 shadow-sm focus-within:border-[#1C1B17]">
          {searching || working ? <Loader2 className="h-3.5 w-3.5 animate-spin text-[#8B857A]" /> : <Search className="h-3.5 w-3.5 text-[#8B857A]" />}
          {field(false)}
        </div>
        {results && (
          <div className="absolute inset-x-0 top-full z-30 mt-1.5 overflow-hidden rounded-2xl border border-[#D7D0C2] bg-[#FFFDF7] shadow-xl">{results}</div>
        )}
      </div>
    )
  }

  return (
    <section className="flex min-h-[calc(100dvh-16rem)] flex-col items-center justify-center px-4 pb-16">
      <div className="flex h-[132px] w-[132px] items-center justify-center rounded-full bg-[radial-gradient(circle_at_50%_45%,#FFFDF7_0%,#F4EFE3_55%,transparent_72%)]">
        <ThinkingOrb state={orbState} size={64} theme="light" dotSize={1.15} aria-hidden style={{ transform: 'scale(1.6)' }} />
      </div>
      <h2 className="mt-6 text-center font-mono text-xl font-semibold tracking-tight text-[#1C1B17]">Forensic report on any listed company</h2>
      <p className="mt-2 max-w-md text-center font-mono text-[11.5px] leading-relaxed text-[#6F6A60]">
        Name a company. If the desk does not track it yet, it is added to coverage with its sector filled in, and the report starts.
      </p>
      <div className="relative mt-7 w-full max-w-xl">
        <div className="flex items-center gap-3 rounded-full border border-[#D7D0C2] bg-[#FFFDF7] py-2 pl-3 pr-2 shadow-[0_12px_40px_-12px_rgba(28,27,23,0.28)] transition-shadow focus-within:border-[#1C1B17] focus-within:shadow-[0_16px_48px_-12px_rgba(28,27,23,0.38)]">
          <span className="flex h-8 w-8 flex-none items-center justify-center">
            <ThinkingOrb state={orbState} size={20} theme="light" aria-hidden />
          </span>
          {field(true)}
          <button type="button" aria-label="Search" disabled={!hits[0] || !!working} onClick={() => hits[0] && void pick(hits[0])}
            className="flex h-9 w-9 flex-none items-center justify-center rounded-full bg-[#1C1B17] text-[#F7F2E6] transition-opacity disabled:opacity-30">
            {searching || working ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
          </button>
        </div>
        {results && (
          <div className="absolute inset-x-2 top-full z-30 mt-2 overflow-hidden rounded-2xl border border-[#D7D0C2] bg-[#FFFDF7] shadow-[0_20px_50px_-15px_rgba(28,27,23,0.35)]">{results}</div>
        )}
      </div>
    </section>
  )
}
