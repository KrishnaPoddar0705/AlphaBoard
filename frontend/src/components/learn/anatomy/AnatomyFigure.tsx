import { useMemo } from 'react'
import { useReducedMotion } from 'framer-motion'
import type { LearnMap } from '@/lib/learn'
import { Dots, Line, Solid } from '../iso/draw'
import { useTour } from '../useTour'
import { buildBench, VIEW } from './stations'
import StageDetail from './StageDetail'
import StationArt from './StationArt'
import StationZoom from './StationZoom'

const KIND_LABEL = { source: 'Raw source', process: 'Processing', company: 'This company', channel: 'Route to market', customer: 'End demand' } as const

/**
 * Act 1, the anatomy: the industry's value chain as stations on one workbench, goods
 * moving along conveyors from raw source to end customer. Coin stacks are each stage's
 * margin pool; the company's factory is the one lit part. The tour lifts one station at
 * a time and the panel beside it says who works there.
 */
export default function AnatomyFigure({ map }: { map: LearnMap }) {
  const stages = map.value_chain
  const art = useMemo(() => buildBench(stages), [stages])
  const companyAt = Math.max(0, stages.findIndex((s) => s.kind === 'company'))
  const { active, touring, pick } = useTour(stages.length)
  const motion = !useReducedMotion()

  return (
    <section className="lr-plate" aria-label="Industry value chain">
      <PlateCorners fig="Fig 1" title={map.industry.name || 'Value chain'} hint={touring ? 'Touring · tap a station' : 'Tap a station'}
        readout={`${stages.length} stages · you are at ${companyAt + 1}`} />
      <div className="flex flex-col gap-4">
        <div className="-mx-2 overflow-x-auto px-2 pb-1">
          <div className="relative" style={{ minWidth: Math.max(760, stages.length * 250) }}>
            <svg className="iso-svg" viewBox={`0 0 ${VIEW.w} ${VIEW.h}`} role="img" aria-label={`Value chain of ${map.industry.name}`}>
              {art.feet.map((f) => <Solid key={f.key} paths={f.paths} tone={f.tone} crease="none" />)}
              {art.bench.map((b) => <Solid key={b.key} paths={b.paths} tone="lo" halo />)}
              <Solid paths={art.ruler.paths} tone="lo" crease="none" />
              <Line d={art.ruler.minor} tone="lo" />
              <Line d={art.ruler.major} tone="mid" />
              {art.belts.map((belt, i) => (
                <g key={`belt-${i}`}>
                  <Solid paths={belt.paths} tone="lo" />
                  <Dots points={belt.rollers} size={0.9} tone="lo" />
                  <Line d={belt.flow} tone={i === companyAt || i + 1 === companyAt ? 'lit' : 'mid'} flow />
                  {motion && [0, 1, 2].map((g) => (
                    <g key={g} className="lr-good" aria-hidden>
                      <rect x={-3} y={-5} width={6} height={4.4} rx={0.6} />
                      <animateMotion dur="4.8s" begin={`${g * 1.6 + i * 0.4}s`} repeatCount="indefinite" path={belt.flow} />
                    </g>
                  ))}
                  <Line d={belt.rails} tone="mid" />
                </g>
              ))}
              {art.stations.map((st) => (
                <g key={st.id} className="lr-station" data-active={st.index === active ? '' : undefined}
                  data-dim={st.index !== active ? '' : undefined}
                  onClick={() => pick(st.index)} onMouseEnter={() => pick(st.index)}
                  role="button" tabIndex={0} aria-label={stages[st.index].label}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') pick(st.index) }}>
                  <StationArt st={st} motion={motion} />
                </g>
              ))}
            </svg>
            {/* Labels hang from each plinth's front edge, in screen space so text stays crisp. */}
            {art.stations.map((st) => {
              const s = stages[st.index]
              return (
                <button key={st.id} type="button" onClick={() => pick(st.index)}
                  className="lr-tag" data-active={st.index === active ? '' : undefined} data-company={s.kind === 'company' ? '' : undefined}
                  style={{ left: `${(st.anchor[0] / VIEW.w) * 100}%`, top: `${(st.anchor[1] / VIEW.h) * 100}%` }}>
                  <span className="lr-tag-kind">{String(st.index + 1).padStart(2, '0')} · {KIND_LABEL[s.kind]}</span>
                  <span className="lr-tag-label">{s.label}</span>
                  {s.flow_out && st.index < stages.length - 1 && <span className="lr-tag-flow">→ {s.flow_out}</span>}
                </button>
              )
            })}
          </div>
        </div>
        <div className="grid gap-4 md:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
          {art.stations[active] && <StationZoom st={art.stations[active]} stage={stages[active]} motion={motion} />}
          <StageDetail map={map} stage={stages[active]} index={active} />
        </div>
      </div>
      <Legend />
    </section>
  )
}

export function PlateCorners({ fig, title, hint, readout }: { fig: string; title: string; hint: string; readout: string }) {
  return (
    <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 font-mono text-[10.5px] uppercase tracking-[0.1em] text-[#8A8476]">
      <span><span className="text-[#1C1B17]">{fig}</span> · {title}</span>
      <span className="normal-case tracking-[0.04em]">{hint} · <span className="tabular-nums text-[#4A463D]">{readout}</span></span>
    </div>
  )
}

function Legend() {
  return (
    <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 font-mono text-[10.5px] text-[#8A8476]">
      <span><span className="mr-1.5 inline-block h-2 w-3 border border-[#D9481C] bg-[#FFF4EC] align-middle" />this company</span>
      <span><span className="mr-1.5 inline-block h-2 w-2 rounded-full border border-[#1C1B17] align-middle" />coins = margin pool (2 thin · 4 moderate · 7 fat)</span>
      <span><span className="mr-1.5 inline-block w-4 border-t border-dashed border-[#857F70] align-middle" />goods flowing downstream</span>
    </div>
  )
}
