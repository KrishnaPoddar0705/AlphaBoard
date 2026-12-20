import { useRef, useState } from 'react'
import { ChevronDown, FileDown, RotateCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { ForensicReport } from '@/lib/commandCenter/forensics'
import ForensicsSummary from './ForensicsSummary'
import ForensicsGaps from './ForensicsGaps'
import { Closing, RedFlags } from './ForensicsFindings'
import ForensicsChecklist from './ForensicsChecklist'
import { exportForensicsPdf } from './exportForensicsPdf'
import FlagDeck from './FlagDeck'
import { fmtDate } from './forensicsFormat'

interface Props {
  report: ForensicReport
  coverageId: string
  /** The coverage ticker (the stock page's URL), not the listing symbol in the report. */
  ticker: string
  /** The run's finished_at; flag acknowledgements belong to it. */
  runFinishedAt: string
  /** Absent on an archived run: only the live report re-runs. */
  onRerun?: () => void
  rerunning?: boolean
}

/**
 * One company's forensic report. It opens on the red flags as flashcards (FlagDeck) to
 * read, comment on and acknowledge; the full report -- summary, gaps, checklist, closing
 * page -- follows below them, open from the start (the header folds it away). A flag or pattern member opens its checklist row and scrolls
 * to it: the drill-down to formula, inputs, history and source.
 */
export default function ForensicsReport({ report, coverageId, ticker, runFinishedAt, onRerun, rerunning = false }: Props) {
  const sheet = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState<Set<string>>(() => new Set())
  const [full, setFull] = useState(true)

  const toggle = (id: string) => setOpen((s) => {
    const next = new Set(s)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })

  const reveal = (id: string) => {
    setFull(true)
    setOpen((s) => new Set(s).add(id))
    // Two frames: the full report has to mount before its row can be scrolled to.
    requestAnimationFrame(() => requestAnimationFrame(() =>
      document.getElementById(`fx-check-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })))
  }

  const openFull = () => {
    setFull(true)
    requestAnimationFrame(() => document.getElementById('fx-full')?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
  }

  // The PDF is the compact read: flags are explained in "Top red flags", so the checklist
  // prints one line per check (whatever rows are open on screen stay open).
  const exportPdf = () => {
    setFull(true)
    // After the full report has mounted.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (sheet.current) exportForensicsPdf(sheet.current, { ticker: report.company.ticker, company: report.company.name })
    }))
  }

  return (
    <article ref={sheet} className="fx-sheet flex min-w-0 flex-col gap-4 rounded-md border border-[#1C1B17] bg-[#FFFDF7] p-3 sm:p-5">
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-[#6F6A60]">Forensic financial screening</p>
          <h2 className="font-mono text-xl font-semibold text-[#1C1B17]">
            {report.company.name ?? report.company.ticker}
            <span className="ml-2 text-[13px] font-normal text-[#6F6A60]">{report.company.ticker}</span>
          </h2>
          <p className="font-mono text-[11px] text-[#6F6A60]">Run {fmtDate(runFinishedAt, true)}</p>
        </div>
        <div className="fx-no-print flex gap-2">
          <Button variant="outline" size="sm" onClick={exportPdf}><FileDown className="h-3.5 w-3.5" /> PDF</Button>
          {onRerun && (
            <Button size="sm" onClick={onRerun} disabled={rerunning}>
              <RotateCw className={`h-3.5 w-3.5 ${rerunning ? 'animate-spin' : ''}`} /> Re-run
            </Button>
          )}
        </div>
      </header>

      <FlagDeck report={report} coverageId={coverageId} ticker={ticker} runFinishedAt={runFinishedAt}
        onShowWorking={reveal} onOpenFull={openFull} />

      <button type="button" onClick={() => setFull((f) => !f)} aria-expanded={full}
        className="fx-no-print flex items-center justify-between gap-2 border-t border-[#1C1B17] pt-3 text-left font-mono text-[12px] font-semibold uppercase tracking-[0.1em] text-[#1C1B17]">
        Full report
        <span className="flex items-center gap-1 text-[10px] font-normal normal-case tracking-normal text-[#6F6A60]">
          summary, risk map, {report.checks.length} checks, patterns, timeline
          <ChevronDown className={`h-3.5 w-3.5 transition-transform ${full ? 'rotate-180' : ''}`} />
        </span>
      </button>

      {/* Open by default; the PDF reopens it before printing if it was folded away. */}
      {full && (
        <div id="fx-full" className="flex scroll-mt-24 flex-col gap-4">
          <ForensicsSummary report={report} />
          <ForensicsGaps report={report} onOpen={reveal} />
          <RedFlags report={report} onOpen={reveal} />
          <ForensicsChecklist report={report} open={open} onToggle={toggle} />
          <Closing report={report} />
        </div>
      )}
    </article>
  )
}
