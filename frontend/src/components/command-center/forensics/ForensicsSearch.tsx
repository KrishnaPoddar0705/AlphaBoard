import { useEffect, useMemo, useRef, useState } from 'react'
import { Loader2, Search } from 'lucide-react'
import { ThinkingOrb } from 'thinking-orbs'
import { searchStocks, marketErrorMessage } from '@/lib/api'
import { useAddCoverage } from '@/hooks/commandCenter/useCoverage'
import { useRunForensics } from '@/hooks/commandCenter/useForensics'
import { getStockProfile, type ForensicRow } from '@/lib/commandCenter/forensics'
import { deskSectorFor, sectorOptions } from '@/lib/commandCenter/sectors'
import type { CoverageBoardRow } from '@/lib/commandCenter/types'

interface Hit { symbol: string; name: string; market: string }

interface Props {
  stocks: CoverageBoardRow[]
  byCoverage: Map<string, ForensicRow>
  onOpen: (ticker: string) => void
  /** A slim bar above an open report, rather than the centre card. */
  compact?: boolean
}

const DEBOUNCE_MS = 250
const UNCLASSIFIED = 'Unclassified'

/**
 * The way into Forensics: search any listed company. A stock the desk already tracks
 * opens (and runs, if it never has); one it does not is added to coverage first, with its
 * sector looked up (Screener's industry tags, else Yahoo, matched to the desk's own
 * sectors), then the run starts. One step from a name to a report.
 */
export default function ForensicsSearch({ stocks, byCoverage, onOpen, compact = false }: Props) {
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<Hit[]>([])
  const [searching, setSearching] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [working, setWorking] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const addCoverage = useAddCoverage()
  const run = useRunForensics()

  const covered = useMemo(() => new Map(stocks.map((s) => [s.ticker.toUpperCase(), s])), [stocks])
  const deskSectors = useMemo(() => sectorOptions(stocks), [stocks])

  useEffect(() => {
    const term = query.trim()
    if (term.length < 2) { setHits([]); setSearching(false); return }
    setSearching(true)
    const timer = setTimeout(async () => {
      abortRef.current?.abort()
      const ctrl = new AbortController()
      abortRef.current = ctrl
      try {
        const data = (await searchStocks(term, ctrl.signal)) as Hit[]
        if (ctrl.signal.aborted) return
        setHits((data ?? []).slice(0, 8))
        setError(null)
      } catch (err) {
        if (ctrl.signal.aborted) return
        const message = marketErrorMessage(err)
        if (message) { setHits([]); setError(message) }
      } finally {
        if (!ctrl.signal.aborted) setSearching(false)
      }
    }, DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [query])

  const pick = async (hit: Hit) => {
    setError(null)
    const known = covered.get(hit.symbol.toUpperCase())
    try {
      if (known) {
        if (!byCoverage.get(known.id)) await run.mutateAsync(known.id)
        onOpen(known.ticker)
      } else {
        setWorking(`Looking up ${hit.name || hit.symbol}'s sector…`)
        const profile = await getStockProfile(hit.symbol, hit.name).catch(() => null)
        const sector = deskSectorFor([profile?.sector, profile?.industry], deskSectors) || UNCLASSIFIED
        setWorking(`Adding ${hit.symbol} to coverage under ${sector}…`)
        const row = await addCoverage.mutateAsync({
          ticker: hit.symbol, company_name: profile?.name || hit.name, market: hit.market, sector,
        })
        setWorking(`Starting forensics on ${row.ticker}…`)
        await run.mutateAsync(row.id)
        onOpen(row.ticker)
      }
      setQuery('')
      setHits([])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start the report.')
    } finally {
      setWorking(null)
    }
  }

  // The orb says what is happening: composing at rest, searching while results come, solving while it adds and starts.
  const orbState = working ? 'solving' : searching ? 'searching' : 'composing'

  const results = (hits.length > 0 || error || working) && (
    <>
      {working && <p className="px-4 py-3 font-mono text-[11.5px] text-[#2C4F7C]">{working}</p>}
      {error && <p className="px-4 py-3 font-mono text-[11.5px] text-[#B23B2A]">{error}</p>}
      {!working && hits.length > 0 && (
        <ul role="listbox" aria-label="Stocks found" className="py-1">
          {hits.map((h) => {
            const known = covered.get(h.symbol.toUpperCase())
            const row = known ? byCoverage.get(known.id) : undefined
            return (
              <li key={h.symbol}>
                <button type="button" role="option" aria-selected={false} onClick={() => void pick(h)}
                  className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition-colors hover:bg-[#F4EFE3]">
                  <span className="min-w-0">
                    <span className="block font-mono text-[12px] font-semibold text-[#1C1B17]">{h.symbol}</span>
                    <span className="block truncate font-mono text-[11px] text-[#6F6A60]">{h.name}</span>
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
