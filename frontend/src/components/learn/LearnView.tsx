import { useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { pollLearn, startLearn, type LearnJob } from '@/lib/learn'
import LearnSearch from './LearnSearch'
import LearnProgress from './LearnProgress'
import LearnReport from './LearnReport'
import { useReplay } from './useReplay'

/**
 * Command Center > Learn. One input, a company or ticker, and three canvases: the
 * industry's value chain, the cost teardown and the raw-material factor board. The
 * symbol lives in the URL (?view=learn&s=TATASTEEL.NS) so a map is shareable.
 */
export default function LearnView() {
  const [params, setParams] = useSearchParams()
  const symbol = params.get('s')
  const [job, setJob] = useState<LearnJob | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const built = useRef<string | null>(null)     // the stock whose build was watched here, so it is not replayed

  const run = useCallback(async (query: string, force = false) => {
    setBusy(true); setError(null)
    try {
      const j = await startLearn(query, force)
      setJob(j)
      setParams((p) => { const n = new URLSearchParams(p); n.set('view', 'learn'); n.set('s', j.symbol); return n }, { replace: false })
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }, [setParams])

  // A deep link loads the stored map, or builds it when there is none yet.
  useEffect(() => {
    if (!symbol || job?.symbol === symbol) return
    let gone = false
    pollLearn(symbol).then((j) => { if (!gone) setJob(j) }).catch(() => { if (!gone) run(symbol) })
    return () => { gone = true }
  }, [symbol, job?.symbol, run])

  // Poll a running build.
  useEffect(() => {
    if (job?.status !== 'running') return
    built.current = job.symbol
    const t = window.setInterval(async () => {
      try { setJob(await pollLearn(job.symbol)) } catch (e) { setError((e as Error).message) }
    }, 1500)
    return () => window.clearInterval(t)
  }, [job?.status, job?.symbol])

  const map = job?.status === 'ready' ? job.map : null
  const replay = useReplay(map, built.current === map?.symbol)

  return (
    <div className="iso flex flex-col gap-4 pb-16" data-theme="paper">
      <LearnSearch busy={busy || job?.status === 'running' || replay !== null} onSubmit={(q) => run(q)} compact={!!job && job.status !== 'failed'} tall={!job && !error} />
      {error && <p className="rounded-md border border-[#D9481C] bg-[#FFF4EC] px-3 py-2 font-mono text-xs text-[#A3370F]">{error}</p>}
      {job?.status === 'running' && <LearnProgress steps={job.progress ?? []} symbol={job.symbol} />}
      {map && replay !== null && <LearnProgress map={map} share={replay} />}
      {job?.status === 'failed' && (
        <p className="rounded-md border border-[#D9481C] bg-[#FFF4EC] px-3 py-2 font-mono text-xs text-[#A3370F]">
          {job.error || 'The map could not be built.'}{' '}
          <button type="button" className="underline" onClick={() => run(job.symbol, true)}>Try again</button>
        </p>
      )}

      {map && replay === null && <LearnReport map={map} onRebuild={() => run(map.symbol, true)} busy={busy} />}
    </div>
  )
}
