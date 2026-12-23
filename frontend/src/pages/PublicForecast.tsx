import { useUser } from '@clerk/clerk-react'
import { useQuery } from '@tanstack/react-query'
import { Link, Navigate, useParams } from 'react-router-dom'
import ForecastCards from '@/components/forecast/ForecastCards'
import ForecastHeader from '@/components/forecast/ForecastHeader'
import ScoreCard from '@/components/forecast/ScoreCard'
import { ErrorNote, Quote, Section, StatusChip } from '@/components/forecast/ui'
import { loadTeaser, quarterLabel, type PromiseBrief } from '@/lib/forecast'

/**
 * /forecast/:symbol, open to anyone when the server has FORECAST_PUBLIC set. The server
 * sends only the score, the forecast and three promises; signed-in readers go to the full report.
 */
export default function PublicForecast() {
  const symbol = (useParams().symbol ?? '').toUpperCase()
  const { isLoaded, isSignedIn } = useUser()
  const full = `/command-center?view=forecast&s=${encodeURIComponent(symbol)}`
  const q = useQuery({ queryKey: ['forecast-public', symbol], queryFn: () => loadTeaser(symbol), enabled: isLoaded && !isSignedIn, retry: false, staleTime: 300_000 })

  if (isSignedIn) return <Navigate to={full} replace />
  const t = q.data
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-3 py-6 sm:px-5">
      {q.isError && <ErrorNote>{(q.error as Error).message}</ErrorNote>}
      {!t && !q.isError && <div className="h-64 animate-pulse rounded-md bg-[#EFE9DA]" aria-label="Loading" />}
      {t && (
        <>
          <ForecastHeader name={t.name} symbol={t.symbol} next={t.next_results} generatedAt={t.generated_at} seal={t.seal} />
          <ForecastCards f={t.forecast} why={t.no_forecast_why} />
          <ScoreCard score={t.score} counts={t.counts} calls={t.calls_read} />
          <Section title="Three of the promises checked">
            <ul className="divide-y divide-[#EFE9DA]">{t.promises.map((p) => <Example key={p.id} p={p} />)}</ul>
          </Section>
          <div className="flex flex-col items-start gap-3 rounded-md bg-[#1C1B17] p-5 text-[#F7F2E6] sm:flex-row sm:items-center sm:justify-between">
            <p className="text-[15px]">Sign in to read all {t.counts.promises} promises with their sources, and the backtest.</p>
            <Link to={full} className="inline-flex min-h-11 flex-none items-center rounded-full bg-[#F7F2E6] px-5 font-mono text-[13px] text-[#1C1B17]">Read the full report</Link>
          </div>
          <p className="text-[12px] leading-snug text-[#6F6A60]">Research, not investment advice. AI finds and quotes the statements and can misread them, so check the source.</p>
        </>
      )}
    </div>
  )
}

function Example({ p }: { p: PromiseBrief }) {
  const proof = p.verdict.proof
  return (
    <li className="space-y-3 py-4 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-2"><StatusChip status={p.verdict.status} /><span className="text-[13.5px] text-[#1C1B17]">{p.verdict.why}</span></div>
      <div className="grid gap-4 md:grid-cols-2">
        <Quote label={`Said on the ${quarterLabel(p.q)} call, due ${p.due_label}`} quote={p.quote} url={p.url} page={p.page} />
        {proof?.quote && <Quote label={proof.title} quote={proof.quote} url={proof.url} page={proof.page} />}
      </div>
    </li>
  )
}
