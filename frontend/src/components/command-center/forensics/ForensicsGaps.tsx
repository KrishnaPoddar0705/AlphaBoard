import { AlertTriangle, FileText } from 'lucide-react'
import type { ForensicReport } from '@/lib/commandCenter/forensics'

const SECTION_LABEL: Record<string, string> = {
  auditor: "Auditor's report", kam: 'Key audit matters', caro: 'CARO 2020', ifc: 'IFC annexure',
  governance: 'Governance report', ageing: 'Receivables ageing', inventory: 'Inventories note',
  rpt: 'Related parties', pnl: 'P&L cost lines', segment: 'Segment / customers',
}

/**
 * Every source that came back empty and every annual-report section that was not found,
 * with the checks it left untested -- shown on every report, so a quiet checklist is never
 * mistaken for a clean one. Check chips jump to the row in the checklist.
 */
export default function ForensicsGaps({ report, onOpen }: { report: ForensicReport; onOpen: (id: string) => void }) {
  const gaps = report.data_gaps ?? []
  const ar = report.annual_report
  const name = (id: string) => report.checks.find((c) => c.id === id)?.name ?? id
  if (!gaps.length && !ar) return null
  return (
    <div className="flex flex-col gap-2">
      {ar && !ar.error && ar.url && (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[11px] text-[#3F3C35]">
          <FileText className="h-3.5 w-3.5 text-[#2F8F5B]" />
          <a href={ar.url} target="_blank" rel="noreferrer" className="font-semibold underline decoration-[#C9C1AF] underline-offset-2">
            {ar.title}
          </a>
          <span className="text-[#6F6A60]">read {ar.pages_read} of {ar.pages_total} pages ·</span>
          {Object.entries(ar.sections).map(([k, v]) => (
            <a key={k} href={v.url} target="_blank" rel="noreferrer"
              className="rounded border border-[#2F8F5B66] px-1.5 py-px text-[10px] text-[#2F8F5B] hover:bg-[#2F8F5B14]">
              {SECTION_LABEL[k] ?? k} p.{v.page}
            </a>
          ))}
        </p>
      )}
      {gaps.length > 0 && (
        <div role="note" className="rounded-md border border-dashed border-[#B23B2A] bg-[#B23B2A0A] px-3 py-2.5 sm:px-4">
          <p className="flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-[0.08em] text-[#B23B2A]">
            <AlertTriangle className="h-3.5 w-3.5" /> Missing sources · {gaps.length}
          </p>
          <p className="mt-0.5 font-mono text-[10.5px] text-[#6F6A60]">
            Checks that depend on these are marked not testable -- missing data is never scored as a pass.
          </p>
          <ul className="mt-2 flex flex-col gap-1.5">
            {gaps.map((g) => (
              <li key={g.source} className="font-mono text-[11.5px] leading-snug text-[#1C1B17]">
                <b>{g.label}</b> <span className="text-[#6F6A60]">— {g.reason}</span>
                {g.checks.length > 0 && (
                  <span className="ml-1 inline-flex flex-wrap gap-1 align-middle">
                    {g.checks.map((id) => (
                      <button key={id} type="button" onClick={() => onOpen(id)} title={name(id)}
                        className="rounded border border-[#C9C1AF] bg-[#FBF7ED] px-1.5 py-px text-[10px] text-[#3F3C35] hover:border-[#1C1B17]">
                        {id} · {name(id)}
                      </button>
                    ))}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
