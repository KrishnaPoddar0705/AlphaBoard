import { useMemo, useState } from 'react'
import { useRunForensics } from '@/hooks/commandCenter/useForensics'
import { useAddListedStock } from '@/hooks/commandCenter/useListedStock'
import type { ForensicRow } from '@/lib/commandCenter/forensics'
import { coveredFor, type Listing } from '@/lib/commandCenter/listed'
import { sectorOptions } from '@/lib/commandCenter/sectors'
import type { CoverageBoardRow } from '@/lib/commandCenter/types'
import StockSearchBar from '../shared/StockSearchBar'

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
  const [failed, setFailed] = useState<string | null>(null)
  const [working, setWorking] = useState<string | null>(null)
  const addListed = useAddListedStock()
  const run = useRunForensics()
  const deskSectors = useMemo(() => sectorOptions(stocks), [stocks])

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
    } catch (err) {
      setFailed(err instanceof Error ? err.message : 'Could not start the report.')
    } finally {
      setWorking(null)
    }
  }

  const tagFor = (hit: Listing) => {
    const known = coveredFor(hit, stocks)
    if (!known) return { label: 'Add & run', dark: true }
    return { label: byCoverage.get(known.id)?.status === 'ready' ? 'Open report' : 'Tracked · run' }
  }

  const bar = (
    <StockSearchBar
      onPick={pick}
      tagFor={tagFor}
      working={working}
      error={failed}
      placeholder={compact ? 'Search any listed company' : 'Which company should I take apart?'}
      ariaLabel="Search any stock for a forensic report"
      hero={compact ? undefined : {
        title: 'Forensic report on any listed company',
        subtitle: 'Name a company. If the desk does not track it yet, it is added to coverage with its sector filled in, and the report starts.',
      }}
    />
  )
  return compact ? <div className="mb-3">{bar}</div> : bar
}
