import type { LiveRecord, Report } from '@/lib/forecast'
import BacktestCard from './BacktestCard'
import ForecastCards from './ForecastCards'
import ForecastHeader from './ForecastHeader'
import MethodCard from './MethodCard'
import PromiseLedger from './PromiseLedger'
import PromiseTimeline from './PromiseTimeline'
import RecordCard from './RecordCard'
import ScoreCard from './ScoreCard'

/** The full report, in the order a reader needs it. */
export default function ForecastReport({ r, record, onRefresh, busy }: { r: Report; record?: LiveRecord; onRefresh: () => void; busy: boolean }) {
  const calls = r.documents.filter((d) => d.read && d.kind !== 'annual_report')
  const latest = Math.max(...calls.map((d) => d.q), ...r.promises.map((p) => p.q))
  return (
    <div className="flex flex-col gap-4">
      <ForecastHeader name={r.name} symbol={r.symbol} next={r.next_results} generatedAt={r.generated_at} seal={r.seal.receipt} sealNote={r.seal.reason} onRefresh={onRefresh} busy={busy} />
      <ForecastCards f={r.forecast} why={r.no_forecast_why} />
      <ScoreCard score={r.score} counts={r.counts} calls={calls.length} />
      {r.promises.length > 0 && <PromiseTimeline promises={r.promises} latest={latest} />}
      {r.promises.length > 0 && <PromiseLedger promises={r.promises} latest={latest} />}
      {r.backtest && <BacktestCard b={r.backtest} />}
      {record && <RecordCard r={record} />}
      <MethodCard r={r} />
    </div>
  )
}
