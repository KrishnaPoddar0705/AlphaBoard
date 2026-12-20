import { useEffect, useMemo, useRef } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ArrowLeft, ScanSearch } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useCoverageBoard } from '@/hooks/commandCenter/useCoverage'
import { useForensicProgress, useForensicReport, useForensicRows, useRunForensics } from '@/hooks/commandCenter/useForensics'
import { isStale, type ForensicRow } from '@/lib/commandCenter/forensics'
import type { CoverageBoardRow } from '@/lib/commandCenter/types'
import ForensicsReport from './ForensicsReport'
import ForensicsProgress from './ForensicsProgress'
import ForensicsRail from './ForensicsRail'
import ProgressExit from './ProgressExit'
import ReportSkeleton from './ReportSkeleton'
import { useRunPresentation } from './useRunPresentation'
import ArchivedRun from './ArchivedRun'
import ForensicsSearch from './ForensicsSearch'
import FadeContent from '@/components/reactbits/FadeContent'

/**
 * Command Center > Forensics. It starts from a search of any listed company (centre):
 * an untracked one is added to coverage with its sector looked up, and the run starts.
 * Every tracked stock is also listed with its report -- empty until someone runs it
 * (90 checks over Screener, Yahoo, Drishti and news). The open stock lives in the URL (?stock=).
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
    next.delete('run')
    if (ticker) next.set('stock', ticker)
    else next.delete('stock')
    setParams(next, { replace: false })
  }

  if (board.isPending) return <div className="h-64 animate-pulse rounded-md bg-[#EFE9DA]" />
  if (rows.data?.missingTable) {
    return <Notice>Forensics needs its database table. Apply <code>database/migration_command_center_forensics.sql</code> in Supabase, then reload.</Notice>
  }
  if (stocks.length === 0) return <ForensicsSearch stocks={stocks} byCoverage={byCoverage} onOpen={select} />

  return (
    <div className="grid gap-4 md:grid-cols-[290px_minmax(0,1fr)]">
      <aside className={`${selected ? 'hidden md:block' : ''} min-w-0`}>
        {/* Phones have no centre column until a stock is open: the search sits above the list. */}
        <div className="md:hidden"><ForensicsSearch compact stocks={stocks} byCoverage={byCoverage} onOpen={select} /></div>
        <ForensicsRail stocks={stocks} byCoverage={byCoverage} selectedTicker={selectedTicker} onSelect={select} />
      </aside>

      <main className={`${selected ? '' : 'hidden md:block'} min-w-0`}>
        {selected ? (
          <>
            <div className="hidden md:block">
              <ForensicsSearch compact stocks={stocks} byCoverage={byCoverage} onOpen={select} />
            </div>
            <button type="button" onClick={() => select(null)} className="mb-2 inline-flex items-center gap-1 font-mono text-[11px] text-[#6F6A60] md:hidden">
              <ArrowLeft className="h-3 w-3" /> All stocks
            </button>
            {params.get('run')
              ? <ArchivedRun key={params.get('run')} runId={params.get('run')!} stock={selected} />
              : <StockPanel key={selected.id} stock={selected} row={byCoverage.get(selected.id)} />}
          </>
        ) : (
          <ForensicsSearch stocks={stocks} byCoverage={byCoverage} onOpen={select} />
        )}
      </main>
    </div>
  )
}

function StockPanel({ stock, row }: { stock: CoverageBoardRow; row?: ForensicRow }) {
  const run = useRunForensics()
  const report = useForensicReport(stock.id, row?.status === 'ready' ? row.finished_at : null)
  const running = (row?.status === 'running' && !isStale(row)) || run.isPending
  const failed = !running && (row?.status === 'failed' || (!!row && isStale(row)) || run.isError)
  const progress = useForensicProgress(stock.id, running)
  const show = useRunPresentation({
    running, failed, live: progress.data, report: row?.status === 'ready' ? report.data : null,
  })
  const start = () => run.mutate(stock.id)
  const name = stock.company_name ?? stock.ticker

  // Moving from the tall checklist to the shorter skeleton: bring the panel's top back
  // into view rather than leaving the page scrolled past it.
  const top = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (show.stage !== 'skeleton' || !top.current) return
    if (top.current.getBoundingClientRect().top < 0) top.current.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }, [show.stage])

  let body: React.ReactNode
  if (show.stage === 'report' && report.data) {
    const r = (
      <ForensicsReport report={report.data} coverageId={stock.id} ticker={stock.ticker}
        runFinishedAt={row?.finished_at ?? report.data.retrieved_at} onRerun={start} rerunning={run.isPending} />
    )
    // React Bits FadeContent: the report comes up out of a soft focus as the skeleton leaves.
    body = show.animate
      ? <FadeContent key={row?.finished_at ?? ''} trigger="mount" effect="focus" duration={0.6} ease="power2.out">{r}</FadeContent>
      : r
  } else if (show.stage === 'skeleton' || show.stage === 'exit-skeleton') {
    body = (
      <ProgressExit key="skeleton" leaving={show.stage === 'exit-skeleton'} onLeft={show.left}>
        <FadeContent trigger="mount" effect="focus" duration={0.45} ease="power2.out">
          <ReportSkeleton name={name} ticker={stock.ticker} counts={show.counts} finishing={show.finishing} />
        </FadeContent>
      </ProgressExit>
    )
  } else if (show.watched) {
    body = (
      <ProgressExit key="run" leaving={show.stage === 'exit-run'} onLeft={show.left}>
        <Frame name={name} ticker={stock.ticker}>
          <ForensicsProgress progress={show.display} name={name} active={show.active} />
        </Frame>
      </ProgressExit>
    )
  } else if (row?.status === 'ready') {
    // A finished report opened from the list: its own skeleton while it loads.
    body = report.isError
      ? <Frame name={name} ticker={stock.ticker}><p className="mt-3 font-mono text-[12px] text-[#B23B2A]">{report.error.message}</p></Frame>
      : <ReportSkeleton name={name} ticker={stock.ticker} counts={row.counts} />
  } else {
    body = (
      <Frame name={name} ticker={stock.ticker}>
        {failed && (
          <p className="mt-3 font-mono text-[12px] text-[#B23B2A]">{run.error?.message ?? row?.error ?? 'The last run did not finish.'} Run it again.</p>
        )}
        <p className="mt-3 max-w-2xl text-[13px] leading-relaxed text-[#1C1B17]">
          No report yet. Run Forensics screens this company the way a forensic CA would: revenue and earnings quality, cash
          conversion, working capital, leverage, capital allocation, governance, audit, tax, ownership and external red flags --
          90 checks, each with its formula, history and source, plus the patterns that connect them.
        </p>
        <p className="mt-2 font-mono text-[11px] text-[#6F6A60]">
          Sources: Screener.in · Drishti (results, filings, concalls, news) · the latest annual report (notes, auditor's report and
          annexures, governance report) · Yahoo Finance · Google News.
        </p>
        <Button className="mt-4" onClick={start} disabled={run.isPending}>
          <ScanSearch className="h-4 w-4" /> Run Forensics
        </Button>
      </Frame>
    )
  }
  return <div ref={top} className="scroll-mt-24">{body}</div>
}

function Frame({ name, ticker, children }: { name: string; ticker: string; children: React.ReactNode }) {
  return (
    <div className="rounded-md border border-[#1C1B17] bg-[#FFFDF7] p-5">
      <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-[#6F6A60]">Forensic financial screening</p>
      <h2 className="font-mono text-xl font-semibold text-[#1C1B17]">
        {name} <span className="text-[13px] font-normal text-[#6F6A60]">{ticker}</span>
      </h2>
      {children}
    </div>
  )
}

function Notice({ children }: { children: React.ReactNode }) {
  return <p className="rounded-md border border-dashed border-[#C9C1AF] px-4 py-8 text-center font-mono text-[12px] text-[#6F6A60]">{children}</p>
}
