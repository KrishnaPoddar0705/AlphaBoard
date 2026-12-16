import { useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ArrowLeft, Loader2, ScanSearch } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useCoverageBoard } from '@/hooks/commandCenter/useCoverage'
import { useForensicReport, useForensicRows, useRunForensics } from '@/hooks/commandCenter/useForensics'
import { isStale, type ForensicRow } from '@/lib/commandCenter/forensics'
import type { CoverageBoardRow } from '@/lib/commandCenter/types'
import ForensicsReport from './ForensicsReport'
import { fmtDate, scoreColor } from './forensicsFormat'

/**
 * Command Center > Forensics. Every tracked stock is listed with its report -- empty
 * until someone presses Run Forensics, which starts the backend engine (90 checks over
 * Screener, Yahoo, Drishti and news). The open stock lives in the URL (?stock=).
 *
 * Phone: the list, then the report full width with a back link. Desktop: list rail + report.
 */
export default function ForensicsView() {
  const [params, setParams] = useSearchParams()
  const board = useCoverageBoard()
  const rows = useForensicRows()
  const selectedTicker = params.get('stock')

  const byCoverage = useMemo(() => new Map((rows.data?.rows ?? []).map((r) => [r.coverage_id, r])), [rows.data])
  const stocks = board.data ?? []
  const selected = stocks.find((s) => s.ticker === selectedTicker) ?? null

  const select = (ticker: string | null) => {
    const next = new URLSearchParams(params)
    if (ticker) next.set('stock', ticker)
    else next.delete('stock')
    setParams(next, { replace: false })
  }

  if (board.isPending) return <div className="h-64 animate-pulse rounded-md bg-[#EFE9DA]" />
  if (rows.data?.missingTable) {
    return <Notice>Forensics needs its database table. Apply <code>database/migration_command_center_forensics.sql</code> in Supabase, then reload.</Notice>
  }
  if (stocks.length === 0) return <Notice>No tracked stocks yet. Add stocks under Coverage and they appear here with an empty report.</Notice>

  return (
    <div className="grid gap-4 md:grid-cols-[280px_minmax(0,1fr)]">
      <aside className={`${selected ? 'hidden md:block' : ''} min-w-0`}>
        <p className="mb-2 font-mono text-[10px] uppercase tracking-[0.12em] text-[#6F6A60]">
          {stocks.length} tracked · {rows.data?.rows.filter((r) => r.status === 'ready').length ?? 0} reports
        </p>
        <ul className="overflow-hidden rounded-md border border-[#1C1B17] bg-[#FBF7ED] md:sticky md:top-4 md:max-h-[calc(100dvh-9rem)] md:overflow-y-auto">
          {stocks.map((s) => (
            <StockRow key={s.id} stock={s} row={byCoverage.get(s.id)} active={s.ticker === selectedTicker} onSelect={() => select(s.ticker)} />
          ))}
        </ul>
      </aside>

      <main className={`${selected ? '' : 'hidden md:block'} min-w-0`}>
        {selected ? (
          <>
            <button type="button" onClick={() => select(null)} className="mb-2 inline-flex items-center gap-1 font-mono text-[11px] text-[#6F6A60] md:hidden">
              <ArrowLeft className="h-3 w-3" /> All stocks
            </button>
            <StockPanel key={selected.id} stock={selected} row={byCoverage.get(selected.id)} />
          </>
        ) : (
          <Notice>Pick a stock to open its forensic report, or run one.</Notice>
        )}
      </main>
    </div>
  )
}

function StockRow({ stock, row, active, onSelect }: { stock: CoverageBoardRow; row?: ForensicRow; active: boolean; onSelect: () => void }) {
  const running = row?.status === 'running' && !isStale(row)
  const flags = row?.counts ? (row.counts.CRITICAL ?? 0) + (row.counts.RED ?? 0) : 0
  return (
    <li className="border-b border-[#E3DDCF] last:border-0">
      <button type="button" onClick={onSelect}
        className={`flex w-full items-center gap-2 px-3 py-2 text-left ${active ? 'bg-[#1C1B17] text-[#F1EEE0]' : 'hover:bg-[#F7F2E6]'}`}>
        <div className="min-w-0 flex-1">
          <p className="truncate font-mono text-[12px] font-semibold">{stock.ticker.replace(/\.(NS|BO)$/, '')}</p>
          <p className={`truncate text-[11px] ${active ? 'text-[#C9C1AF]' : 'text-[#6F6A60]'}`}>{stock.company_name ?? stock.sector ?? ''}</p>
        </div>
        {running ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : row?.status === 'ready' ? (
          <div className="text-right font-mono">
            <p className="text-[13px] font-semibold tabular-nums" style={{ color: active ? '#F1EEE0' : scoreColor(row.risk_score) }}>{row.risk_score ?? '—'}</p>
            <p className={`text-[9px] ${active ? 'text-[#C9C1AF]' : 'text-[#8B857A]'}`}>{flags} red</p>
          </div>
        ) : (
          <span className={`font-mono text-[10px] ${active ? 'text-[#C9C1AF]' : 'text-[#A39D90]'}`}>{row?.status === 'failed' || (row && isStale(row)) ? 'failed' : 'not run'}</span>
        )}
      </button>
    </li>
  )
}

function StockPanel({ stock, row }: { stock: CoverageBoardRow; row?: ForensicRow }) {
  const run = useRunForensics()
  const report = useForensicReport(stock.id, row?.status === 'ready' ? row.finished_at : null)
  const running = (row?.status === 'running' && !isStale(row)) || run.isPending
  const start = () => run.mutate(stock.id)
  const error = run.error?.message

  if (row?.status === 'ready' && report.data && !running) {
    return <ForensicsReport report={report.data} onRerun={start} rerunning={run.isPending} />
  }
  if (row?.status === 'ready' && report.isPending) return <div className="h-96 animate-pulse rounded-md bg-[#EFE9DA]" />

  return (
    <div className="rounded-md border border-[#1C1B17] bg-[#FFFDF7] p-5">
      <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-[#6F6A60]">Forensic financial screening</p>
      <h2 className="font-mono text-xl font-semibold text-[#1C1B17]">
        {stock.company_name ?? stock.ticker} <span className="text-[13px] font-normal text-[#6F6A60]">{stock.ticker}</span>
      </h2>

      {running ? (
        <div className="mt-4 flex items-start gap-3 font-mono text-[12px] text-[#3F3C35]">
          <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin" />
          <div>
            <p className="font-semibold text-[#1C1B17]">Running the engine{row?.started_at ? ` · started ${fmtDate(row.started_at, true)}` : ''}</p>
            <p>Pulling statements, filings, concall notes and news; computing 90 checks; correlating patterns; writing the summary. Usually under a minute. You can leave this page.</p>
          </div>
        </div>
      ) : (
        <>
          {(row?.status === 'failed' || (row && isStale(row))) && (
            <p className="mt-3 font-mono text-[12px] text-[#B23B2A]">{row.error ?? 'The last run did not finish.'} Run it again.</p>
          )}
          <p className="mt-3 max-w-2xl text-[13px] leading-relaxed text-[#1C1B17]">
            No report yet. Run Forensics screens this company the way a forensic CA would: revenue and earnings quality, cash
            conversion, working capital, leverage, capital allocation, governance, audit, tax, ownership and external red flags --
            90 checks, each with its formula, history and source, plus the patterns that connect them.
          </p>
          <p className="mt-2 font-mono text-[11px] text-[#6F6A60]">Sources: Screener.in · Yahoo Finance · Drishti (filings, concalls, news) · Google News.</p>
          <Button className="mt-4" onClick={start} disabled={run.isPending}>
            <ScanSearch className="h-4 w-4" /> Run Forensics
          </Button>
        </>
      )}
      {error && <p className="mt-3 font-mono text-[12px] text-[#B23B2A]">{error}</p>}
      {report.isError && <p className="mt-3 font-mono text-[12px] text-[#B23B2A]">{report.error.message}</p>}
    </div>
  )
}

function Notice({ children }: { children: React.ReactNode }) {
  return <p className="rounded-md border border-dashed border-[#C9C1AF] px-4 py-8 text-center font-mono text-[12px] text-[#6F6A60]">{children}</p>
}
