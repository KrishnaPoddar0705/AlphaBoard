import { useEffect, useRef, useState } from 'react'
import { useAddCoverage } from '@/hooks/commandCenter/useCoverage'
import { getStockProfile } from '@/lib/commandCenter/forensics'
import { searchListed, type Listing } from '@/lib/commandCenter/listed'
import { deskSectorFor } from '@/lib/commandCenter/sectors'

const DEBOUNCE_MS = 250
const UNCLASSIFIED = 'Unclassified'

/** Debounced search of real listings; the last request wins. */
export function useListedSearch(query: string) {
  const [hits, setHits] = useState<Listing[]>([])
  const [corrected, setCorrected] = useState<string | null>(null)
  const [searching, setSearching] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    const term = query.trim()
    if (term.length < 2) { abortRef.current?.abort(); setHits([]); setCorrected(null); setSearching(false); setError(null); return }
    setSearching(true)
    const timer = setTimeout(async () => {
      abortRef.current?.abort()
      const ctrl = new AbortController()
      abortRef.current = ctrl
      try {
        const data = await searchListed(term, ctrl.signal)
        if (ctrl.signal.aborted) return
        setHits(data.results.slice(0, 8)); setCorrected(data.corrected); setError(null)
      } catch (err) {
        if (ctrl.signal.aborted) return
        const status = (err as { response?: { status?: number } }).response?.status
        setHits([]); setCorrected(null)
        setError(status === 429 ? 'Too many searches. Give it a few seconds.' : 'Stock search is unavailable. Try again.')
      } finally {
        if (!ctrl.signal.aborted) setSearching(false)
      }
    }, DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [query])

  return { hits, corrected, searching, error }
}

/**
 * Adds a listing to coverage with its sector filled in: Screener's industry tags (else
 * Yahoo's, else a model's guess), snapped to a sector the desk already uses. `onStep`
 * narrates the two slow parts.
 */
export function useAddListedStock() {
  const addCoverage = useAddCoverage()
  const add = async (hit: Listing, deskSectors: string[], opts: { leadAnalystId?: string | null; onStep?: (s: string) => void } = {}) => {
    opts.onStep?.(`Looking up ${hit.name || hit.symbol}'s sector…`)
    const profile = await getStockProfile(hit.symbol, hit.name).catch(() => null)
    const sector = deskSectorFor([profile?.sector, profile?.industry], deskSectors) || UNCLASSIFIED
    opts.onStep?.(`Adding ${hit.symbol} under ${sector}…`)
    return addCoverage.mutateAsync({
      ticker: hit.symbol, company_name: profile?.name || hit.name, market: hit.market, sector,
      lead_analyst_id: opts.leadAnalystId ?? undefined,
    })
  }
  return { add, isPending: addCoverage.isPending }
}
