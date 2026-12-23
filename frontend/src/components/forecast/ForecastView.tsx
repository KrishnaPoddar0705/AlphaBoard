import { useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import StockSearchBar from '@/components/command-center/shared/StockSearchBar'
import { pollForecast, startForecast, type ForecastJob } from '@/lib/forecast'
import ForecastProgress from './ForecastProgress'
import ForecastReport from './ForecastReport'
import { ErrorNote } from './ui'

const EXAMPLES = ['Polycab', 'Astral', 'Kajaria Ceramics', 'Dynamic Cables']

/**
 * Command Center > Forecast. Pick a stock; the backend checks management's past promises,
 * scores them and seals a forecast for the next quarter. The symbol lives in the URL
 * (?view=forecast&s=POLYCAB.NS) so a report can be shared.
 */
export default function ForecastView() {
  const [params, setParams] = useSearchParams()
  const symbol = params.get('s')
  const [job, setJob] = useState<ForecastJob | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const run = useCallback(async (query: string, force = false) => {
    setBusy(true); setError(null)
    try {
      const j = await startForecast(query, force)
      setJob(j.status === 'ready' ? await pollForecast(j.symbol) : j)
      setParams((p) => { const n = new URLSearchParams(p); n.set('view', 'forecast'); n.set('s', j.symbol); return n })
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }, [setParams])

  // A shared link opens a stored report. It never starts a scan by itself: scans are limited per day.
  useEffect(() => {
    if (!symbol || job?.symbol === symbol) return
    let gone = false
    pollForecast(symbol).then((j) => { if (!gone) { setJob(j); setError(null) } }).catch((e: Error) => { if (!gone) setError(e.message) })
    return () => { gone = true }
  }, [symbol, job?.symbol])

  useEffect(() => {
    if (job?.status !== 'running') return
    const t = window.setInterval(async () => {
      try { setJob(await pollForecast(job.symbol)); setError(null) } catch (e) { setError((e as Error).message) }
    }, 2500)
    return () => window.clearInterval(t)
  }, [job?.status, job?.symbol])

  const shown = job && (!symbol || job.symbol === symbol) ? job : null
  const running = shown?.status === 'running'
  const report = shown?.report ?? null

  return (
    <div className="flex flex-col gap-4 pb-16">
      <StockSearchBar
        onPick={(hit) => run(hit.symbol)} onFreeText={(q) => run(q)} working={busy ? 'Starting the scan…' : null} tall={!shown && !error}
        placeholder={report ? 'Another company' : 'Company or ticker, e.g. Polycab'} ariaLabel="Company or ticker"
        hero={report ? undefined : { title: 'Does management keep its word?', subtitle: 'Checks every promise from the last 12 earnings calls, then forecasts the next quarter and marks itself when results arrive.' }}
      >
        <div className="flex flex-wrap justify-center gap-1.5">
          {EXAMPLES.map((e) => (
            <button key={e} type="button" onClick={() => run(e)} disabled={busy || running}
              className="min-h-9 rounded-full border border-[#D7D0C2] bg-[#FFFDF7] px-3 font-mono text-[12px] text-[#4A463D] hover:border-[#1C1B17] disabled:opacity-40">{e}</button>
          ))}
        </div>
      </StockSearchBar>
      {error && (
        <ErrorNote>
          {error}{symbol && !report && !running && <> <button type="button" className="underline" onClick={() => run(symbol)}>Scan {symbol}</button></>}
        </ErrorNote>
      )}
      {shown?.error && <ErrorNote>{shown.error} <button type="button" className="underline" onClick={() => run(shown.symbol, true)}>Try again</button></ErrorNote>}
      {running && <ForecastProgress steps={shown.progress ?? []} symbol={shown.symbol} />}
      {report && <ForecastReport r={report} record={shown?.record} onRefresh={() => run(report.symbol, true)} busy={busy || running} />}
    </div>
  )
}
