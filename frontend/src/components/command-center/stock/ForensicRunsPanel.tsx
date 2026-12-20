import { Link } from 'react-router-dom'
import { ScanSearch } from 'lucide-react'
import { useForensicRuns } from '@/hooks/commandCenter/useForensicsReview'
import { fmtDate, scoreColor } from '../forensics/forensicsFormat'

/**
 * The stock's forensic reports, one line per run with the date it ran, its score and
 * flags. The newest opens the live report; older ones open as archived runs.
 */
export default function ForensicRunsPanel({ coverageId, ticker }: { coverageId: string; ticker: string }) {
  const { data, isPending, isError, error } = useForensicRuns(coverageId)
  const runs = data?.runs ?? []
  const base = `/command-center?view=forensics&stock=${encodeURIComponent(ticker)}`

  return (
    <section className="rounded-md border border-[#D7D0C2] bg-[#FBF7ED] p-3">
      <header className="mb-2 flex items-center justify-between gap-2">
        <h3 className="font-mono text-[11px] font-semibold uppercase tracking-[0.1em] text-[#1C1B17]">Forensic reports</h3>
        <Link to={base} className="inline-flex items-center gap-1 font-mono text-[10px] text-[#6F6A60] underline decoration-[#D7D0C2] underline-offset-2 hover:text-[#1C1B17]">
          <ScanSearch className="h-3 w-3" /> {runs.length ? 'Open' : 'Run'}
        </Link>
      </header>
      {isPending ? (
        <div className="h-10 animate-pulse rounded bg-[#EFE9DA]" />
      ) : isError ? (
        <p className="font-mono text-[11px] text-[#B23B2A]">{error.message}</p>
      ) : data?.missingTable ? (
        <p className="font-mono text-[11px] text-[#6F6A60]">Apply migration_command_center_forensics_review.sql to keep run history.</p>
      ) : runs.length === 0 ? (
        <p className="font-mono text-[11px] text-[#6F6A60]">No forensic report run yet.</p>
      ) : (
        <ul className="divide-y divide-[#E3DDCF]">
          {runs.map((r, i) => {
            const red = (r.counts.CRITICAL ?? 0) + (r.counts.RED ?? 0)
            return (
              <li key={r.id}>
                <Link to={i === 0 ? base : `${base}&run=${r.id}`}
                  className="flex items-center gap-2 py-1.5 font-mono text-[11px] text-[#1C1B17] hover:bg-[#F3EDDF]">
                  <span className="flex-1">{fmtDate(r.finished_at, true)}{i === 0 && <span className="ml-1 text-[10px] text-[#8B857A]">latest</span>}</span>
                  <span className="text-[10px] text-[#8B857A]">{red} red · {r.counts.AMBER ?? 0} watch</span>
                  <b className="w-8 text-right tabular-nums" style={{ color: scoreColor(r.risk_score) }}>{r.risk_score ?? '—'}</b>
                </Link>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
