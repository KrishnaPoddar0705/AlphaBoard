import { useMemo, useState } from 'react'
import { Loader2, Plus, Search } from 'lucide-react'
import { useCommandCenterSession } from '@/hooks/commandCenter/useCommandCenterSession'
import { useAddListedStock, useListedSearch } from '@/hooks/commandCenter/useListedStock'
import { coveredFor, type Listing } from '@/lib/commandCenter/listed'
import { sectorOptions } from '@/lib/commandCenter/sectors'
import type { CoverageBoardRow } from '@/lib/commandCenter/types'

interface Props {
  coverage: CoverageBoardRow[]
  value: string | null
  onChange: (coverageId: string) => void
}

const ROW = 'flex w-full items-center justify-between gap-3 px-3 py-2 text-left transition-colors hover:bg-[rgba(28,27,23,0.04)] disabled:opacity-50'

/**
 * Recently-touched names as one-tap chips, search underneath.
 *
 * The stock you are logging against is almost always one you touched recently, so the
 * common case should cost one tap and no typing. Anything else is searched as a real
 * listing (name, ticker, BSE code or a misspelling), so what gets logged is always the
 * exchange's own symbol, never the words someone typed. A listing the desk does not
 * cover yet is added from here with its sector looked up: making someone abandon a
 * half-written log to add the stock elsewhere is how meetings go unlogged.
 */
export default function CoveragePicker({ coverage, value, onChange }: Props) {
  const [query, setQuery] = useState('')
  const [working, setWorking] = useState<string | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const { userId } = useCommandCenterSession()
  const { hits, corrected, searching, error } = useListedSearch(query)
  const addListed = useAddListedStock()
  const deskSectors = useMemo(() => sectorOptions(coverage), [coverage])

  const recent = useMemo(
    () =>
      [...coverage]
        .sort((a, b) => (b.last_interaction_on ?? '').localeCompare(a.last_interaction_on ?? ''))
        .slice(0, 6),
    [coverage]
  )

  /** Covered names matching the text, shown at once while the listing search runs. */
  const matches = useMemo(() => {
    const term = query.trim().toLowerCase()
    if (!term) return []
    return coverage
      .filter((c) => `${c.ticker} ${c.company_name ?? ''}`.toLowerCase().includes(term))
      .slice(0, 4)
  }, [coverage, query])

  /** Listings, each tied to its covered row when the desk has it; covered ones already listed above drop out. */
  const listings = useMemo(() => {
    const shown = new Set(matches.map((m) => m.id))
    return hits
      .map((h) => ({ hit: h, row: coveredFor(h, coverage) }))
      .filter((l) => !l.row || !shown.has(l.row.id))
  }, [hits, coverage, matches])

  /**
   * A name added from here is selected before the board query has refetched, so it is
   * not in `coverage` yet. Remembering it locally keeps the picker showing the chosen
   * stock through that gap instead of snapping back to an empty search.
   */
  const [justAdded, setJustAdded] = useState<{ id: string; ticker: string; name: string } | null>(null)

  const row = coverage.find((c) => c.id === value) ?? null
  const selected = row
    ? { ticker: row.ticker, name: row.company_name || row.ticker }
    : justAdded?.id === value
      ? { ticker: justAdded.ticker, name: justAdded.name }
      : null

  const choose = (id: string) => { onChange(id); setQuery(''); setFailed(null) }

  /** Adds the listing (reviving it if it was removed), then selects it. */
  const addAndSelect = async (hit: Listing) => {
    setFailed(null)
    try {
      const added = await addListed.add(hit, deskSectors, { leadAnalystId: userId, onStep: setWorking })
      setJustAdded({ id: added.id, ticker: added.ticker, name: hit.name })
      choose(added.id)
    } catch (err) {
      // useAddCoverage also toasts the reason (covered by another team, no session...).
      setFailed(err instanceof Error ? err.message : `Could not add ${hit.symbol}.`)
    } finally {
      setWorking(null)
    }
  }

  if (selected) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-lg border border-[#1C1B17] bg-[#F1EEE0] px-3 py-2">
        <span className="min-w-0">
          <span className="block truncate font-mono text-sm text-[#1C1B17]">{selected.name}</span>
          <span className="block font-mono text-[11px] text-[#6F6A60]">{selected.ticker}</span>
        </span>
        <button
          type="button"
          onClick={() => { onChange(''); setQuery('') }}
          className="shrink-0 font-mono text-[11px] text-[#6F6A60] underline-offset-2 hover:underline"
        >
          Change
        </button>
      </div>
    )
  }

  const term = query.trim()
  const busy = !!working || addListed.isPending

  return (
    <div className="flex flex-col gap-2">
      {recent.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {recent.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => onChange(c.id)}
              className="rounded-lg border border-[#D7D0C2] bg-[#FBF7ED] px-2.5 py-1.5 font-mono text-[11px] text-[#1C1B17] transition-colors hover:border-[#8B857A] hover:bg-[rgba(28,27,23,0.04)]"
            >
              {c.ticker}
            </button>
          ))}
        </div>
      )}

      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8B857A]" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search any stock: name, ticker or BSE code"
          aria-label="Search any stock to log against"
          disabled={busy}
          className="w-full rounded-lg border border-[#D7D0C2] bg-[#FBF7ED] py-2 pl-8 pr-8 font-mono text-sm text-[#1C1B17] placeholder:text-[#8B857A] focus:border-[#8B857A] focus:outline-none"
        />
        {(searching || busy) && <Loader2 className="absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 animate-spin text-[#8B857A]" />}
      </div>

      {working && <p className="font-mono text-[11px] text-[#2C4F7C]">{working}</p>}
      {failed && <p className="font-mono text-[11px] text-[#B23B2A]">{failed}</p>}

      {!busy && term && (matches.length > 0 || listings.length > 0) && (
        <ul role="listbox" aria-label="Stocks found" className="max-h-56 overflow-y-auto rounded-lg border border-[#D7D0C2] bg-[#FBF7ED]">
          {corrected && (
            <li className="border-b border-[#EFE9DA] px-3 py-1.5 font-mono text-[10.5px] text-[#6F6A60]">
              Showing results for <span className="text-[#1C1B17]">{corrected}</span>
            </li>
          )}
          {matches.map((c) => (
            <li key={c.id}>
              <button type="button" role="option" aria-selected={false} onClick={() => choose(c.id)} className={ROW}>
                <Name name={c.company_name || c.ticker} ticker={c.ticker} />
                <Tag>Covered</Tag>
              </button>
            </li>
          ))}
          {listings.map(({ hit, row: covered }) => (
            <li key={hit.symbol}>
              <button
                type="button"
                role="option"
                aria-selected={false}
                onClick={() => (covered ? choose(covered.id) : void addAndSelect(hit))}
                className={ROW}
              >
                <Name name={hit.name} ticker={`${hit.symbol} · ${hit.market}`} />
                {covered ? <Tag>Covered</Tag> : (
                  <span className="flex flex-none items-center gap-1 rounded-full bg-[#1C1B17] px-2 py-0.5 font-mono text-[10px] text-[#F7F2E6]">
                    <Plus className="h-3 w-3" /> Add
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}

      {!busy && term.length >= 2 && !searching && matches.length === 0 && listings.length === 0 && (
        <p className="font-mono text-[11px] text-[#6F6A60]">
          {error ?? `No listed company matches "${term}". Try the company's name or its NSE ticker.`}
        </p>
      )}
    </div>
  )
}

function Name({ name, ticker }: { name: string; ticker: string }) {
  return (
    <span className="min-w-0">
      <span className="block truncate font-mono text-sm text-[#1C1B17]">{name}</span>
      <span className="block font-mono text-[11px] text-[#6F6A60]">{ticker}</span>
    </span>
  )
}

function Tag({ children }: { children: React.ReactNode }) {
  return <span className="flex-none rounded-full bg-[#EFE9DA] px-2 py-0.5 font-mono text-[10px] text-[#3F3C35]">{children}</span>
}
