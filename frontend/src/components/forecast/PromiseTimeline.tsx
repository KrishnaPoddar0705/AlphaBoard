import { useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { quarterLabel, STATUS, type PromiseRow } from '@/lib/forecast'
import { axisOf, endOf, eventsOf, FILL, groupPromises, picks, type Pick, type Theme } from '@/lib/promiseTimeline'
import TimelineGroup, { GRID, type Fold } from './TimelineGroup'
import { Section, StatusChip } from './ui'

const LEGEND: Pick[] = ['delivered', 'partly', 'on_track', 'off_track', 'revised', 'walked_back', 'missed', 'replaced', 'open', 'no_proof']
type Hover = { p: PromiseRow; rect: DOMRect } | null

/** Every promise on one time axis, by theme: when it was made, what changed, how it ended. */
export default function PromiseTimeline({ promises, latest }: { promises: PromiseRow[]; latest: number }) {
  const [only, setOnly] = useState<Pick | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [hover, setHover] = useState<Hover>(null)
  const axis = useMemo(() => axisOf(promises, latest), [promises, latest])
  const groups = useMemo(() => groupPromises(promises.filter((p) => picks(p, only))), [promises, only])
  const all = useMemo(() => groupPromises(promises), [promises])
  // One scale for every theme, and it stays put when the reader filters.
  const max = useMemo(() => Math.max(1, ...all.flatMap((g) => axis.quarters.map((q) => g.promises.filter((p) => Math.min(endOf(p), axis.last) === q).length))), [all, axis])
  const counts = useMemo(() => new Map(LEGEND.map((s) => [s, promises.filter((p) => picks(p, s)).length])), [promises])
  // Phones start with one theme open and the rest as headers, so the whole picture fits.
  const [folds, setFolds] = useState<Partial<Record<Theme, Fold>>>(() => (window.innerWidth < 640 ? Object.fromEntries(all.slice(1).map((g) => [g.theme, 'closed' as const])) : {}))
  const closed = groups.every((g) => folds[g.theme] === 'closed')

  return (
    <Section title="Promise timeline" note="Each bar runs from the call where a promise was made to where it was settled. Promises about the same subject share a line. Select a bar to read the words and the proof.">
      <div className="mb-3 flex flex-wrap items-center gap-1.5" role="group" aria-label="Show one outcome">
        {LEGEND.filter((s) => counts.get(s)).map((s) => (
          <button key={s} type="button" aria-pressed={only === s} onClick={() => { setOnly(only === s ? null : s); setOpen(null) }}
            className={`flex min-h-9 items-center gap-1.5 rounded-full border px-2.5 text-[12px] ${only === s ? 'border-[#1C1B17] bg-[#1C1B17] text-[#F7F2E6]' : 'border-[#D7D0C2] text-[#4A463D] hover:border-[#1C1B17]'}`}>
            {s === 'revised' ? <span aria-hidden className="mx-0.5 h-2.5 w-2.5 rotate-45 border-2 border-[#1C1B17] bg-[#FFFDF7]" />
              : <span aria-hidden className="flex h-4 w-4 items-center justify-center rounded-full font-mono text-[10px] font-bold leading-none" style={{ background: FILL[s], color: s === 'no_proof' ? '#1C1B17' : '#FFFDF7' }}>{STATUS[s].mark}</span>}
            {s === 'revised' ? 'Revised' : STATUS[s].label} {counts.get(s)}
          </button>
        ))}
        <button type="button" onClick={() => setFolds(Object.fromEntries(groups.map((g) => [g.theme, closed ? 'few' : 'closed'])))} className="min-h-9 px-2 text-[12px] text-[#2C4F7C] underline underline-offset-2">
          {closed ? 'Open all themes' : 'Themes only'}
        </button>
      </div>

      <div className={`${GRID} text-[10.5px] text-[#6F6A60]`} aria-hidden>
        <span className="hidden lg:block" />
        <div className="relative h-4">
          <span className="absolute top-0 -translate-x-1/2 text-[11px] font-medium text-[#D9481C]" style={{ left: `${axis.now}%` }}>Now</span>
        </div>
      </div>
      {groups.map((g) => (
        <TimelineGroup key={g.theme} g={g} total={only ? all.find((a) => a.theme === g.theme)!.promises.length : null} axis={axis} max={max} fold={folds[g.theme] ?? 'few'} onFold={(f) => setFolds((x) => ({ ...x, [g.theme]: f }))} open={open} onOpen={(id) => { setOpen(id); setHover(null) }} onHover={setHover} />
      ))}

      <p className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-[#D7D0C2] pt-3 text-[12px] text-[#6F6A60]">
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-[#1C1B17]" />Promise made</span>
        <span className="flex items-center gap-1.5"><span className="flex h-2.5 w-4 items-center justify-center rounded-full bg-[#8F8775]"><span className="h-1.5 w-1.5 rounded-full bg-[#FFFDF7]" /></span>Repeated</span>
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rotate-45 border-2 border-[#1C1B17] bg-[#FFFDF7]" />Revised</span>
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-5 rounded-r border border-dashed border-[#8F8775]" />Time left</span>
        <span>Small columns beside a theme count the promises ending that quarter.</span>
      </p>
      {hover && createPortal(<Tip {...hover} />, document.body)}
    </Section>
  )
}

/** The promise's history beside the pointer. Everything here is also in the opened detail or the list. */
function Tip({ p, rect }: { p: PromiseRow; rect: DOMRect }) {
  const width = 320, below = rect.bottom + 340 < window.innerHeight || rect.top < 340
  const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))
  return (
    <div role="tooltip" className="pointer-events-none fixed z-50 rounded-md border border-[#D7D0C2] bg-[#FFFDF7] p-3 shadow-lg" style={{ left, width, ...(below ? { top: rect.bottom + 4 } : { bottom: window.innerHeight - rect.top + 4 }) }}>
      <p className="mb-1.5 text-[13px] leading-snug text-[#1C1B17]">{p.summary}</p>
      <StatusChip status={p.verdict.status} />
      <ol className="mt-2 space-y-1 text-[12px] leading-snug">
        {eventsOf(p).map((e) => (
          <li key={`${e.kind}-${e.q}`} className="flex gap-2"><span className="w-[52px] shrink-0 text-[#6F6A60]">{quarterLabel(e.q)}</span><span className="text-[#1C1B17]">{e.text}</span></li>
        ))}
      </ol>
      <p className="mt-2 border-t border-[#EFE9DA] pt-1.5 text-[12px] leading-snug text-[#4A463D]">{p.verdict.why}</p>
    </div>
  )
}
