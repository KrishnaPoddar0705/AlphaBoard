import { useMemo, useState } from 'react'
import { useReducedMotion } from 'framer-motion'
import type { LearnMap, Stage } from '@/lib/learn'
import PlateCorners from '../PlateCorners'
import { useWidth } from '../useWidth'
import Bench from './Bench'
import StationArt from './StationArt'
import { buildBench, VIEW, type StationArt as Art } from './stations'

const KIND_LABEL = { source: 'Raw source', process: 'Processing', company: 'This company', channel: 'Route to market', customer: 'End demand' } as const
const MARGIN_BARS = { thin: 1, moderate: 2, fat: 3 } as const
/** The least width a stage's text reads well in; with less, the stages stack. */
const MIN_COL = 138

/**
 * Fig 1: the industry's supply chain. Each stage is drawn once, with its name, what it does
 * and who works there directly under it. It always fits its width: side by side on one bench
 * where there is room, and one under another where there is not.
 */
export default function AnatomyFigure({ map }: { map: LearnMap }) {
  const stages = map.value_chain
  const art = useMemo(() => buildBench(stages), [stages])
  const companyAt = Math.max(0, stages.findIndex((s) => s.kind === 'company'))
  const [ref, width] = useWidth<HTMLDivElement>()
  const [active, setActive] = useState<number | null>(null)
  const wide = (width * art.pitch) / VIEW.w >= MIN_COL
  const label = `Supply chain of ${map.industry.name}: ${stages.map((s) => s.label).join(', then ')}`

  return (
    <section className="lr-plate" aria-label="Supply chain">
      <PlateCorners fig="Fig 1" title={map.industry.name || 'Supply chain'} readout={`${stages.length} stages · ${map.name} is stage ${companyAt + 1}`} />
      <div ref={ref}>
        {wide ? (
          <>
            <Bench art={art} companyAt={companyAt} label={label} active={active} onActive={setActive} />
            {/* One column per station, centred on the line that drops from it. */}
            <ol className="flex" style={{ marginLeft: `${((art.stations[0].anchor[0] - art.pitch / 2) / VIEW.w) * 100}%`, width: `${((art.pitch * stages.length) / VIEW.w) * 100}%` }}>
              {stages.map((s, i) => (
                <li key={s.id} className="lr-stage min-w-0 flex-1 px-1.5" data-active={active === i ? '' : undefined}
                  onMouseEnter={() => setActive(i)} onMouseLeave={() => setActive(null)}>
                  <StageText s={s} i={i} last={i === stages.length - 1} centred />
                </li>
              ))}
            </ol>
          </>
        ) : (
          <ol aria-label={label}>
            {stages.map((s, i) => (
              <li key={s.id} className="lr-row grid grid-cols-[108px_minmax(0,1fr)] gap-3 pb-5" data-last={i === stages.length - 1 ? '' : undefined}>
                <Tile st={art.stations[i]} />
                <StageText s={s} i={i} last={i === stages.length - 1} />
              </li>
            ))}
          </ol>
        )}
      </div>
      <p className="mt-4 font-mono text-[10.5px] text-[#8A8476]">
        Bars and coin stacks show how fat each stage's margin is. The stage in orange is {map.name}. Companies named are examples, not a full list.
      </p>
    </section>
  )
}

function Tile({ st }: { st: Art }) {
  const motion = !useReducedMotion()
  const [x0, y0, x1, y1] = st.box
  return (
    <svg className="iso-svg relative" viewBox={`${x0} ${y0} ${x1 - x0} ${y1 - y0}`} aria-hidden>
      <StationArt st={st} motion={motion} />
    </svg>
  )
}

function StageText({ s, i, last, centred }: { s: Stage; i: number; last: boolean; centred?: boolean }) {
  const own = s.kind === 'company'
  const ink = own ? '#D9481C' : '#1C1B17'
  return (
    <div className={`flex min-w-0 flex-col gap-1.5 ${centred ? 'items-center text-center' : ''}`}>
      <p className="font-mono text-[10px]" style={{ color: own ? ink : '#6F6A60' }}>{i + 1}. {KIND_LABEL[s.kind]}</p>
      <h3 className="font-mono text-[13px] font-semibold leading-tight" style={{ color: ink }}>{s.label}</h3>
      <p className="text-[12.5px] leading-snug text-[#4A463D]">{s.does}</p>
      {s.players.length > 0 && (
        <ul className={`flex flex-wrap gap-1 ${centred ? 'justify-center' : ''}`} aria-label="Companies at this stage">
          {s.players.map((p) => (
            <li key={p} className="max-w-full rounded-sm border bg-[#FFFDF6] px-1.5 py-0.5 text-[11.5px] leading-tight text-[#1C1B17]" style={{ borderColor: own ? '#E9A78F' : '#D7D0C2' }}>{p}</li>
          ))}
        </ul>
      )}
      <p className="flex items-center gap-1.5 font-mono text-[10.5px] text-[#6F6A60]">
        <span className="flex gap-0.5" aria-hidden>
          {[1, 2, 3].map((n) => <span key={n} className="h-2 w-3 border" style={{ borderColor: ink, background: n <= MARGIN_BARS[s.margin] ? ink : 'transparent' }} />)}
        </span>
        {s.margin} margin
      </p>
      {s.flow_out && !last && <p className="font-mono text-[10.5px] leading-snug text-[#6F6A60]">→ {s.flow_out}</p>}
    </div>
  )
}
