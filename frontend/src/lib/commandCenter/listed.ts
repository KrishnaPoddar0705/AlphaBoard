import { api } from '@/lib/api'
import { supabase } from '@/lib/supabase'

/** A real listing, from /api/stocks/search (backend/app/stock_search.py). */
export interface Listing { symbol: string; name: string; market: string }

export interface ListedSearch { results: Listing[]; corrected: string | null }

/**
 * Real listings for a name, ticker, BSE code or misspelling. `corrected` is the name the
 * server read a misspelling as ("relaince" -> "Reliance Industries Limited"), so the list
 * can say what it searched for.
 */
export async function searchListed(q: string, signal?: AbortSignal): Promise<ListedSearch> {
  const { data: { session } } = await supabase.auth.getSession()
  if (!session?.access_token) throw new Error('Not signed in yet. Reload and try again.')
  const res = await api.get<ListedSearch>('/api/stocks/search', {
    params: { q }, signal, timeout: 15_000, headers: { Authorization: `Bearer ${session.access_token}` },
  })
  return { results: res.data?.results ?? [], corrected: res.data?.corrected ?? null }
}

const base = (ticker: string) => ticker.trim().toUpperCase().replace(/\.(NS|BO)$/, '')

/**
 * The covered row for a listing: the same symbol, or the same company code on the other
 * Indian exchange or with no suffix (coverage holds "LT", "LT.NS" and "LT.BO" alike). An
 * Indian code never matches a US ticker that happens to share it.
 */
export function coveredFor<T extends { ticker: string }>(hit: Listing, coverage: T[]): T | undefined {
  const symbol = hit.symbol.toUpperCase()
  const exact = coverage.find((c) => c.ticker.trim().toUpperCase() === symbol)
  if (exact || hit.market === 'US') return exact
  return coverage.find((c) => base(c.ticker) === base(symbol) && !/\.[A-Z]+$/.test(base(c.ticker)))
}
