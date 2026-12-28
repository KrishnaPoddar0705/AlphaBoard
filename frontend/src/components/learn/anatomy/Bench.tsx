import { memo } from 'react'
import { useReducedMotion } from 'framer-motion'
import { Dots, Line, Solid } from '../iso/draw'
import StationArt from './StationArt'
import { VIEW, type BenchArt } from './stations'

/**
 * The supply chain drawn on one workbench, with goods moving along the conveyors. With
 * `built` it is under construction: that many stations stand, the last one going up part
 * by part, and the rest are outlines on the bench.
 */
function Bench({ art, companyAt, label, built, leads = true, active, onActive }: {
  art: BenchArt; companyAt: number; label: string; built?: number
  /** Lines down to the text under each station. */
  leads?: boolean; active?: number | null; onActive?: (i: number | null) => void
}) {
  const motion = !useReducedMotion()
  const building = built != null
  const up = built ?? art.stations.length
  return (
    <svg className="iso-svg" viewBox={`0 ${art.crop.y} ${VIEW.w} ${art.crop.h}`} role="img" aria-label={label}>
      {art.feet.map((f) => <Solid key={f.key} paths={f.paths} tone={f.tone} crease="none" />)}
      {art.bench.map((b) => <Solid key={b.key} paths={b.paths} tone="lo" halo />)}
      <Solid paths={art.ruler.paths} tone="lo" crease="none" />
      <Line d={art.ruler.minor} tone="lo" />
      <Line d={art.ruler.major} tone="mid" />
      {art.stations.slice(up).map((st) => <Line key={st.id} d={st.footprint} tone="lo" dashed />)}
      {art.belts.slice(0, Math.max(up - 1, 0)).map((belt, i) => (
        <g key={i} className={building ? 'lr-belt' : undefined}>
          <Solid paths={belt.paths} tone="lo" />
          <Dots points={belt.rollers} size={0.9} tone="lo" />
          <Line d={belt.flow} tone={i === companyAt || i + 1 === companyAt ? 'lit' : 'mid'} flow />
          {motion && [0, 1, 2].map((g) => (
            <g key={g} className="lr-good" aria-hidden>
              <rect x={-3} y={-5} width={6} height={4.4} rx={0.6} />
              <animateMotion dur="4.8s" begin={`${g * -1.6 - i * 0.4}s`} repeatCount="indefinite" path={belt.flow} />
            </g>
          ))}
          <Line d={belt.rails} tone="mid" />
        </g>
      ))}
      {art.stations.slice(0, up).map((st) => (
        <g key={st.id} className="lr-station" data-active={active === st.index ? '' : undefined}
          onMouseEnter={() => onActive?.(st.index)} onMouseLeave={() => onActive?.(null)}>
          <StationArt st={st} motion={motion} building={building} />
        </g>
      ))}
      {leads && art.stations.slice(0, up).map((st) => (
        <g key={st.id} className={building ? 'lr-belt' : undefined} aria-hidden>
          <line x1={st.anchor[0]} y1={st.anchor[1]} x2={st.anchor[0]} y2={art.crop.y + art.crop.h} className="lr-lead" data-company={st.index === companyAt ? '' : undefined} />
          <circle cx={st.anchor[0]} cy={st.anchor[1]} r={2.6} className="lr-lead-dot" data-company={st.index === companyAt ? '' : undefined} />
        </g>
      ))}
    </svg>
  )
}
export default memo(Bench)
