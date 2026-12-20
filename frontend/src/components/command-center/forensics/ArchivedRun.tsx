import { Link } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import type { CoverageBoardRow } from '@/lib/commandCenter/types'
import { useForensicRun } from '@/hooks/commandCenter/useForensicsReview'
import ForensicsReport from './ForensicsReport'
import ReportSkeleton from './ReportSkeleton'

/**
 * A past forensic run (?run=<cc_forensic_runs.id>), opened from the stock's Coverage page.
 * Read and acknowledged like the live one; re-running only happens from the latest.
 */
export default function ArchivedRun({ runId, stock }: { runId: string; stock: CoverageBoardRow }) {
  const run = useForensicRun(runId)
  const back = (
    <Link to={`/command-center?view=forensics&stock=${encodeURIComponent(stock.ticker)}`}
      className="mb-2 inline-flex items-center gap-1 font-mono text-[11px] text-[#6F6A60] hover:text-[#1C1B17]">
      <ArrowLeft className="h-3 w-3" /> Latest run
    </Link>
  )
  if (run.isPending) return <>{back}<ReportSkeleton name={stock.company_name ?? stock.ticker} ticker={stock.ticker} counts={{}} /></>
  if (run.isError || !run.data) {
    return (
      <>{back}
        <p className="rounded-md border border-dashed border-[#C9C1AF] px-4 py-8 text-center font-mono text-[12px] text-[#B23B2A]">
          {run.error?.message ?? 'That run is not available.'}
        </p>
      </>
    )
  }
  return (
    <>
      {back}
      <ForensicsReport report={run.data.report} coverageId={stock.id} ticker={stock.ticker} runFinishedAt={run.data.finished_at} />
    </>
  )
}
