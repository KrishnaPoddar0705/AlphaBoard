import { useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { pollLearn, startLearn, type LearnJob } from '@/lib/learn'
import './iso/iso.css'
import './learn.css'
import LearnSearch from './LearnSearch'
import LearnProgress from './LearnProgress'
import LearnHeader from './LearnHeader'
import AnatomyFigure from './anatomy/AnatomyFigure'
import TeardownFigure from './teardown/TeardownFigure'
import FactorBoard from './factors/FactorBoard'

const ACTS = [
  { key: 'anatomy', n: '01', title: 'Anatomy', sub: 'the industry and where it sits' },
  { key: 'teardown', n: '02', title: 'Teardown', sub: 'every rupee of cost, to the raw material' },
  { key: 'factors', n: '03', title: 'Factors', sub: 'what moves the margin, and by how much' },
] as const
type Act = (typeof ACTS)[number]['key']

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
  const [act, setAct] = useState<Act>('anatomy')
  const refs = useRef<Record<string, HTMLDivElement | null>>({})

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
    const t = window.setInterval(async () => {
      try { setJob(await pollLearn(job.symbol)) } catch (e) { setError((e as Error).message) }
    }, 1500)
    return () => window.clearInterval(t)
  }, [job?.status, job?.symbol])

  const go = (k: Act) => {
    setAct(k)
    if (window.matchMedia('(min-width: 768px)').matches) refs.current[k]?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
  const map = job?.status === 'ready' ? job.map : null

  return (
    <div className="iso flex flex-col gap-4 pb-16" data-theme="paper">
      <LearnSearch busy={busy || job?.status === 'running'} onSubmit={(q) => run(q)} compact={!!map} tall={!job && !error} />
      {error && <p className="rounded-md border border-[#D9481C] bg-[#FFF4EC] px-3 py-2 font-mono text-xs text-[#A3370F]">{error}</p>}
      {job?.status === 'running' && <LearnProgress steps={job.progress ?? []} symbol={job.symbol} />}
      {job?.status === 'failed' && (
        <p className="rounded-md border border-[#D9481C] bg-[#FFF4EC] px-3 py-2 font-mono text-xs text-[#A3370F]">
          {job.error || 'The map could not be built.'}{' '}
          <button type="button" className="underline" onClick={() => run(job.symbol, true)}>Try again</button>
        </p>
      )}

      {map && (
        <>
          <LearnHeader map={map} onRebuild={() => run(map.symbol, true)} busy={busy} />
          <nav className="sticky top-0 z-20 -mx-3 grid grid-cols-3 border-y border-[#D7D0C2] bg-[#F1EEE0]/95 px-3 backdrop-blur sm:-mx-5 sm:px-5" aria-label="Acts">
            {ACTS.map((a) => (
              <button key={a.key} type="button" onClick={() => go(a.key)} data-active={act === a.key ? '' : undefined}
                className="lr-act flex flex-col items-start gap-0.5 py-2 text-left">
                <span className="font-mono text-[10px] tracking-[0.12em] text-[#8A8476]">{a.n}</span>
                <span className="font-mono text-sm font-semibold">{a.title}</span>
                <span className="hidden font-mono text-[10.5px] text-[#8A8476] md:block">{a.sub}</span>
              </button>
            ))}
          </nav>
          <div ref={(el) => { refs.current.anatomy = el }} className={`scroll-mt-20 ${act === 'anatomy' ? '' : 'hidden md:block'}`}><AnatomyFigure map={map} /></div>
          <div ref={(el) => { refs.current.teardown = el }} className={`scroll-mt-20 ${act === 'teardown' ? '' : 'hidden md:block'}`}><TeardownFigure map={map} /></div>
          <div ref={(el) => { refs.current.factors = el }} className={`scroll-mt-20 ${act === 'factors' ? '' : 'hidden md:block'}`}><FactorBoard map={map} /></div>
        </>
      )}
    </div>
  )
}
