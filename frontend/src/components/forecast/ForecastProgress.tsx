import { useEffect, useRef, useState } from 'react'
import { barAt, type Activity, type ForecastJob } from '@/lib/forecast'

const MARK = { pending: '○', running: '◐', done: '●', failed: '✕', skipped: '–' } as const

/**
 * The bar is a feel, not a measurement: it runs to 80% in the first seconds and spends the
 * rest on the scan's real steps. So it carries no number, and what is really happening is
 * written underneath, line by line as the backend reports it.
 */
export default function ForecastProgress({ job }: { job: ForecastJob }) {
  const steps = job.progress ?? [], log = job.activity ?? []
  const [clock, setClock] = useState(() => ({ polled: Date.now(), now: Date.now(), elapsed: job.elapsed ?? 0 }))
  if (job.elapsed != null && job.elapsed > clock.elapsed) setClock({ polled: clock.now, now: clock.now, elapsed: job.elapsed })
  useEffect(() => {
    const t = window.setInterval(() => setClock((c) => ({ ...c, now: Date.now() })), 250)
    return () => window.clearInterval(t)
  }, [])
  const seconds = clock.elapsed + (clock.now - clock.polled) / 1000
  const current = steps.filter((s) => s.status === 'running').at(-1)
  const doing = current ? `${current.label}${current.detail ? `, ${current.detail}` : ''}` : 'Starting'

  return (
    <div className="mx-auto w-full max-w-2xl rounded-md border border-[#D7D0C2] bg-[#FFFDF6] p-4 font-mono text-[13px]">
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <p className="text-[#1C1B17]">Scanning {job.symbol}</p>
        <p className="shrink-0 tabular-nums text-[12px] text-[#6F6A60]">{Math.floor(seconds / 60)}:{String(Math.floor(seconds % 60)).padStart(2, '0')}</p>
      </div>
      <div role="progressbar" aria-label={`Scanning ${job.symbol}`} aria-valuetext={doing} className="h-2 overflow-hidden rounded-full bg-[#EFE9DA]">
        <div className="h-full origin-left rounded-full bg-[#D9481C] transition-transform duration-300 ease-linear motion-reduce:transition-none"
          style={{ transform: `scaleX(${barAt(seconds, steps)})` }} />
      </div>
      <p className="mt-2 text-[12px] text-[#6F6A60]" aria-live="polite">{doing}</p>

      <ol className="mt-4 grid gap-x-6 gap-y-1.5 sm:grid-cols-2">
        {steps.map((s) => (
          <li key={s.key} className="flex items-baseline gap-2" style={{ color: s.status === 'pending' ? '#8A8476' : '#1C1B17' }}>
            <span aria-hidden className={s.status === 'running' ? 'animate-pulse text-[#D9481C] motion-reduce:animate-none' : ''}>{MARK[s.status]}</span>
            <span>{s.label}{s.detail && <span className="text-[#6F6A60]"> · {s.detail}</span>}</span>
          </li>
        ))}
      </ol>

      {log.length > 0 && <Log rows={log} />}
      <p className="mt-3 text-[12px] leading-snug text-[#6F6A60]">A first scan takes a few minutes. You can leave this page and come back.</p>
    </div>
  )
}

/** Every line the scan has reported. Follows the newest one unless the reader has scrolled up. */
function Log({ rows }: { rows: Activity[] }) {
  const box = useRef<HTMLOListElement>(null)
  const follow = useRef(true)
  useEffect(() => {
    if (follow.current && box.current) box.current.scrollTop = box.current.scrollHeight
  }, [rows.length])
  return (
    <ol ref={box} tabIndex={0} aria-label="What the scan has done so far"
      onScroll={(e) => { const b = e.currentTarget; follow.current = b.scrollHeight - b.scrollTop - b.clientHeight < 40 }}
      className="mt-4 max-h-72 space-y-1.5 overflow-y-auto border-t border-[#E5DECF] pt-3 text-[12px] leading-snug">
      {rows.map((r) => (
        <li key={r.n} className="flex gap-2.5">
          <span className="w-9 shrink-0 text-right tabular-nums text-[#6F6A60]">{Math.round(r.at)}s</span>
          <span className="min-w-0 text-[#4A463D]">
            {r.text}
            {r.quote && <q className="mt-0.5 block break-words border-l-2 border-[#D7D0C2] pl-2 text-[#6F6A60]">{r.quote}</q>}
          </span>
        </li>
      ))}
    </ol>
  )
}
