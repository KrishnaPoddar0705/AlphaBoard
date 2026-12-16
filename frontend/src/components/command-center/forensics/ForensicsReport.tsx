import { useRef, useState } from 'react'
import { FileDown, RotateCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { ForensicReport } from '@/lib/commandCenter/forensics'
import ForensicsSummary from './ForensicsSummary'
import ForensicsGaps from './ForensicsGaps'
import { Closing, RedFlags } from './ForensicsFindings'
import ForensicsChecklist from './ForensicsChecklist'
import { exportForensicsPdf } from './exportForensicsPdf'

interface Props {
  report: ForensicReport
  onRerun: () => void
  rerunning: boolean
}

/**
 * One company's forensic report: summary and red flags first (the one-page read), then
 * the full checklist and the closing page. A flag or pattern member opens its checklist
 * row and scrolls to it -- the drill-down to formula, inputs, history and source.
 */
export default function ForensicsReport({ report, onRerun, rerunning }: Props) {
  const sheet = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState<Set<string>>(() => new Set())

  const toggle = (id: string) => setOpen((s) => {
    const next = new Set(s)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })

  const reveal = (id: string) => {
    setOpen((s) => new Set(s).add(id))
    requestAnimationFrame(() => document.getElementById(`fx-check-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }))
  }

  // The PDF is the compact read: flags are explained in "Top red flags", so the checklist
  // prints one line per check (whatever rows are open on screen stay open).
  const exportPdf = () => {
    if (sheet.current) exportForensicsPdf(sheet.current, { ticker: report.company.ticker, company: report.company.name })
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
        </div>
        <div className="fx-no-print flex gap-2">
          <Button variant="outline" size="sm" onClick={exportPdf}><FileDown className="h-3.5 w-3.5" /> PDF</Button>
          <Button size="sm" onClick={onRerun} disabled={rerunning}>
            <RotateCw className={`h-3.5 w-3.5 ${rerunning ? 'animate-spin' : ''}`} /> Re-run
          </Button>
        </div>
      </header>

      <ForensicsSummary report={report} />
      <ForensicsGaps report={report} onOpen={reveal} />
      <RedFlags report={report} onOpen={reveal} />
      <ForensicsChecklist report={report} open={open} onToggle={toggle} />
      <Closing report={report} />
    </article>
  )
}
