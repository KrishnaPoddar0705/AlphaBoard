import { quarterLabel, STATUS, type PromiseRow } from '@/lib/forecast'
import { endOf, eventsOf, FILL, isFinal, type Axis } from '@/lib/promiseTimeline'

/**
 * One promise: from the call it was made on to where it was settled. Solid is what has
 * happened, the outline is the time still left. Marks on the bar are repeats and revisions.
 */
export default function TimelineBar({ p, axis, on, onOpen, onHover }: {
  p: PromiseRow; axis: Axis; on: boolean; onOpen: () => void; onHover: (at: { p: PromiseRow; rect: DOMRect } | null) => void
}) {
  const s = p.verdict.status, final = isFinal(s), end = endOf(p), color = FILL[s]
  const from = axis.at(p.q), to = axis.at(end), solid = final ? to : Math.min(axis.now, to)
  const beyond = end > axis.last
  const width = to - from
  const pct = (x: number) => `${width > 0 ? ((x - from) / width) * 100 : 0}%`
  const marks = eventsOf(p).filter((e) => e.kind !== 'said' && e.kind !== 'end')
  const show = (el: HTMLElement) => onHover({ p, rect: el.getBoundingClientRect() })

  return (
    <button type="button" aria-expanded={on} onClick={onOpen}
      aria-label={`${p.summary} Said ${quarterLabel(p.q)}, due ${p.due_label}. ${STATUS[s].label}.`}
      onPointerEnter={(e) => e.pointerType === 'mouse' && show(e.currentTarget)} onPointerLeave={() => onHover(null)}
      onFocus={(e) => e.currentTarget.matches(':focus-visible') && show(e.currentTarget)} onBlur={() => onHover(null)}
      className="group absolute inset-y-0 min-w-6 outline-none" style={{ left: `${from}%`, width: `${width}%` }}>
      {!final && to > solid && <span className="absolute inset-y-[9px] right-0 border border-dashed" style={{ left: pct(solid), borderColor: color, borderLeft: 0, borderRight: beyond ? 0 : undefined, borderRadius: beyond ? 0 : '0 4px 4px 0' }} />}
      <span className={`absolute inset-y-[9px] left-0 rounded-l-full group-hover:brightness-90 group-focus-visible:ring-2 group-focus-visible:ring-[#1C1B17] ${on ? 'ring-2 ring-[#1C1B17]' : ''}`}
        style={{ width: pct(solid), background: color, borderRadius: to <= solid ? '999px' : undefined }} />
      <span className="absolute left-0 top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#1C1B17] ring-2 ring-[#FFFDF7]" />
      {marks.map((e) => (
        <span key={`${e.kind}-${e.q}`} className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 ${
          e.kind === 'revised' ? 'h-2.5 w-2.5 rotate-45 border-2 border-[#1C1B17] bg-[#FFFDF7]' : e.kind === 'update' ? 'h-2.5 w-2.5 rounded-full ring-2 ring-[#FFFDF7]' : 'h-1.5 w-1.5 rounded-full bg-[#FFFDF7]'}`}
          style={{ left: pct(axis.at(e.q)), background: e.kind === 'update' && e.status ? FILL[e.status] : undefined, marginLeft: e.kind === 'revised' && final && e.q === end ? -13 : undefined }} />
      ))}
      {final && (
        <span aria-hidden className="absolute right-0 top-1/2 flex h-4 w-4 -translate-y-1/2 translate-x-1/2 items-center justify-center rounded-full font-mono text-[10px] font-bold leading-none ring-2 ring-[#FFFDF7]"
          style={{ background: color, color: s === 'no_proof' ? '#1C1B17' : '#FFFDF7' }}>{STATUS[s].mark}</span>
      )}
      {beyond && <span aria-hidden className="absolute right-0.5 top-1/2 -translate-y-1/2 text-[11px] leading-none text-[#6F6A60]">›</span>}
    </button>
  )
}
