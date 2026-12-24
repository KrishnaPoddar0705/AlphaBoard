import { ChevronDown } from 'lucide-react'
import type { ReactNode } from 'react'
import { quarterLabel, STATUS, type PromiseRow, type Status } from '@/lib/forecast'
import { endOf, FILL, type Axis, type ThemeGroup } from '@/lib/promiseTimeline'
import PromiseDetail from './PromiseDetail'
import TimelineBar from './TimelineBar'

export const PREVIEW = 3
export type Fold = 'closed' | 'few' | 'all'
/** Label beside the track on wide screens, above it on phones. */
export const GRID = 'lg:grid lg:grid-cols-[250px_minmax(0,1fr)]'
const ORDER: Status[] = ['delivered', 'partly', 'on_track', 'open', 'off_track', 'replaced', 'no_proof', 'walked_back', 'missed']

/** The quarter lines, the shaded future and the "now" line behind every row. */
export function Track({ axis, children, className = '' }: { axis: Axis; children?: ReactNode; className?: string }) {
  const n = axis.quarters.length
  return (
    <div className={`relative ${className}`} style={{ backgroundImage: 'linear-gradient(to right, #EFE9DA 1px, transparent 1px)', backgroundSize: `${100 / n}% 100%` }}>
      <span aria-hidden className="absolute inset-y-0 right-0 bg-[#F1EEE0]/60" style={{ left: `${axis.now}%` }} />
      {children}
      <span aria-hidden className="pointer-events-none absolute inset-y-0 w-px bg-[#D9481C]" style={{ left: `${axis.now}%` }} />
    </div>
  )
}

/** The quarters again on every theme, as the chart is taller than a screen, over how many promises end in each. */
function Outcomes({ promises, axis, max }: { promises: PromiseRow[]; axis: Axis; max: number }) {
  return (
    <Track axis={axis} className="h-11">
      <span aria-hidden className="absolute inset-x-0 top-0.5 flex text-[10px] leading-3 text-[#6F6A60]">
        {axis.quarters.map((q) => <span key={q} className={`flex flex-1 justify-center whitespace-nowrap ${q % 4 === 1 ? 'font-semibold text-[#1C1B17]' : ''}`}>
          {q % 4 === 1 ? <><span className="hidden xl:inline">{quarterLabel(q)}</span><span className="hidden sm:inline xl:hidden">{quarterLabel(q).slice(3)}</span><span className="sm:hidden">’{quarterLabel(q).slice(5)}</span></> : <><span className="hidden sm:inline">Q</span>{quarterLabel(q)[1]}</>}
        </span>)}
      </span>
      {axis.quarters.map((q) => {
        const here = promises.filter((p) => Math.min(endOf(p), axis.last) === q)
        if (!here.length) return null
        const parts = ORDER.map((s) => ({ s, n: here.filter((p) => p.verdict.status === s).length })).filter((x) => x.n)
        return (
          <span key={q} title={`${quarterLabel(q)}${q === axis.last ? ' and later' : ''}: ${parts.map((x) => `${x.n} ${STATUS[x.s].label.toLowerCase()}`).join(', ')}`}
            className="absolute bottom-0 flex w-3 -translate-x-1/2 flex-col justify-end gap-px sm:w-4" style={{ left: `${axis.at(q)}%`, height: 28 }}>
            {parts.map((x) => <span key={x.s} style={{ height: `${(x.n / max) * 92}%`, minHeight: 3, background: FILL[x.s] }} />)}
          </span>
        )
      })}
    </Track>
  )
}

export default function TimelineGroup({ g, total, axis, max, fold, onFold, open, onOpen, onHover }: {
  /** `total` is the theme's full count while the reader has narrowed the chart, else null. */
  g: ThemeGroup; total: number | null; axis: Axis; max: number; fold: Fold; onFold: (f: Fold) => void
  open: string | null; onOpen: (id: string | null) => void; onHover: Parameters<typeof TimelineBar>[0]['onHover']
}) {
  const lines = fold === 'closed' ? [] : fold === 'few' ? g.lines.slice(0, PREVIEW) : g.lines
  const rest = g.lines.length - PREVIEW
  return (
    <section className="border-t border-[#D7D0C2]">
      <div className={`${GRID} bg-[#F7F2E6]`}>
        <button type="button" aria-expanded={fold !== 'closed'} onClick={() => onFold(fold === 'closed' ? 'few' : 'closed')} className="flex min-h-10 w-full items-center gap-1.5 px-1 py-1.5 text-left">
          <ChevronDown aria-hidden className={`h-4 w-4 flex-none text-[#6F6A60] transition-transform motion-reduce:transition-none ${fold === 'closed' ? '-rotate-90' : ''}`} />
          <span className="min-w-0">
            <span className="block text-[13.5px] font-semibold leading-tight text-[#1C1B17]">{g.theme}</span>
            <span className="block text-[11.5px] leading-tight text-[#6F6A60]">{total !== null ? `${g.promises.length} of ${total} promises` : `${g.promises.length} ${g.promises.length === 1 ? 'promise' : 'promises'}, ${g.settled ? `${g.kept} of ${g.settled} kept` : 'none settled'}`}</span>
          </span>
        </button>
        <Outcomes promises={g.promises} axis={axis} max={max} />
      </div>
      {lines.map((l) => {
        const shown = l.promises.find((p) => p.id === open)
        return (
          <div key={l.key} className="border-t border-[#EFE9DA]">
            <div className={GRID}>
              <p className="px-1 pt-1.5 text-[12.5px] leading-snug text-[#1C1B17] lg:self-center lg:py-1 lg:pl-6 lg:pr-3">{l.label}</p>
              <Track axis={axis}>
                {l.rows.map((row) => (
                  <div key={row[0].id} className="relative h-7">
                    {row.map((p) => <TimelineBar key={p.id} p={p} axis={axis} on={open === p.id} onOpen={() => onOpen(open === p.id ? null : p.id)} onHover={onHover} />)}
                  </div>
                ))}
              </Track>
            </div>
            {shown && <div className="border-y border-[#D7D0C2] bg-[#F7F2E6] px-3 py-4 sm:px-6"><PromiseDetail p={shown} /></div>}
          </div>
        )
      })}
      {fold !== 'closed' && rest > 0 && (
        <button type="button" onClick={() => onFold(fold === 'all' ? 'few' : 'all')} className="min-h-9 px-1 text-[12px] text-[#2C4F7C] underline underline-offset-2 lg:pl-6">
          {fold === 'all' ? 'Show fewer' : `Show ${rest} more`}
        </button>
      )}
    </section>
  )
}
