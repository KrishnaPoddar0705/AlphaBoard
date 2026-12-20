import type { CSSProperties } from 'react'
import { Dots, Line, Solid } from '../iso/draw'
import type { Item } from './motifs/build'
import type { StationArt as Art } from './stations'

/** One station: plinth, its plate and screws, then the machine's items back to front, then smoke. */
export default function StationArt({ st, motion }: { st: Art; motion: boolean }) {
  return (
    <>
      <Solid paths={st.plinth.paths} tone="mid" halo inner={<Line d={st.plate.groove} tone="faint" />} />
      <Line d={st.plate.screws} tone="lo" />
      <Dots points={st.plate.screwDots} size={0.45} tone="mid" />
      <Solid paths={st.plate.paths} tone="lo" crease="none" inner={<Line d={st.plate.rules} tone="lo" free />} />
      {st.items.map((it) => <ItemArt key={it.key} it={it} />)}
      {motion && st.smoke.map(([x, y], i) => (
        <g key={i} className="lr-smoke" style={{ '--sx': `${x}px`, '--sy': `${y}px` } as CSSProperties} aria-hidden>
          {[0, 1, 2].map((p) => <circle key={p} cx={x} cy={y} r={2.2} style={{ animationDelay: `${p * 1.4 + i * 0.5}s` }} />)}
        </g>
      ))}
    </>
  )
}

function ItemArt({ it }: { it: Item }) {
  if (it.kind === 'line') return <Line d={it.d} tone={it.tone} dashed={it.dashed} />
  if (it.kind === 'dots') return <Dots points={it.points} tone={it.tone} size={it.size} pulse={it.pulse} />
  return <Solid paths={it.paths} tone={it.tone} lit={it.lit} halo={it.halo} inner={it.inner ? <Line d={it.inner} tone="faint" /> : undefined} />
}
