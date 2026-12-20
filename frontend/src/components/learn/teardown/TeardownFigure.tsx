import { useMemo, useState } from 'react'
import { fmtCr, fmtPct, type LearnMap } from '@/lib/learn'
import { PlateCorners } from '../anatomy/AnatomyFigure'
import { GROUP_INK, layout, lineage, SK, type SNode } from './sankey'
import InputDetail from './InputDetail'

/**
 * Act 2, the teardown: ₹100 of sales taken apart. Revenue splits into the filed cost
 * buckets and operating profit, each bucket into the inputs it buys, and each input
 * back to the raw material at the root of its chain. Pick any block to isolate its
 * whole lineage; an input opens its supply chain in the panel.
 */
export default function TeardownFigure({ map }: { map: LearnMap }) {
  const { nodes, links } = useMemo(() => layout(map), [map])
  const firstInput = nodes.find((n) => n.kind === 'input')
  const [picked, setPicked] = useState<string | null>(null)
  const focus = picked ? lineage(picked, links) : null
  const input = nodes.find((n) => n.id === (picked?.startsWith('i:') ? picked : firstInput?.id))?.input
  const tracked = map.inputs.filter((i) => i.proxy).reduce((s, i) => s + i.cost_pct, 0)

  return (
    <section className="lr-plate" aria-label="Cost teardown">
      <PlateCorners fig="Fig 2" title="₹100 of sales, taken apart" hint="Tap a block to isolate"
        readout={`${fmtPct(tracked, 0)} of sales tracks a market price`} />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="-mx-2 overflow-x-auto px-2">
          <svg className="min-w-[1000px] w-full md:min-w-[760px]" viewBox={`0 0 ${SK.w} ${SK.h}`} role="img" aria-label="Revenue to raw materials"
            onClick={(e) => { if (e.target === e.currentTarget) setPicked(null) }}>
            {['Revenue', 'Cost buckets · filed', 'Inputs · est. split', 'Root raw material'].map((t, c) => (
              <text key={t} x={[30, 330, 650, 980][c]} y={16} className="lr-col-head">{t.toUpperCase()}</text>
            ))}
            {links.map((l) => (
              <path key={l.id} d={l.d} fill="none" strokeWidth={l.w}
                stroke={l.group ? GROUP_INK[l.group] : '#1C1B17'}
                className="lr-ribbon" data-dim={focus && !focus.has(l.id) ? '' : undefined}
                data-on={focus?.has(l.id) ? '' : undefined} />
            ))}
            {nodes.map((n) => (
              <NodeBlock key={n.id} n={n} dim={!!focus && !focus.has(n.id)} active={picked === n.id}
                onPick={() => setPicked(picked === n.id ? null : n.id)} revenue={map.pnl.revenue} />
            ))}
          </svg>
        </div>
        {input ? <InputDetail input={input} map={map} /> : null}
      </div>
      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 font-mono text-[10.5px] text-[#8A8476]">
        {(['energy', 'metals', 'agri', 'fx', 'none'] as const).map((g) => (
          <span key={g}><span className="mr-1.5 inline-block h-2 w-3 align-middle" style={{ background: GROUP_INK[g], opacity: 0.55 }} />
            {g === 'none' ? 'no market proxy' : g === 'fx' ? 'currency / rates' : g}</span>
        ))}
        <span><span className="mr-1.5 inline-block h-2 w-3 border border-dashed border-[#857F70] align-middle" />estimated split</span>
        {map.pnl.source_url && <a className="underline" href={map.pnl.source_url} target="_blank" rel="noreferrer">Buckets: Screener · {map.pnl.basis}</a>}
      </div>
    </section>
  )
}

function NodeBlock({ n, dim, active, onPick, revenue }: { n: SNode; dim: boolean; active: boolean; onPick: () => void; revenue: number | null }) {
  const ink = n.kind === 'profit' ? '#2F8F5B' : n.group ? GROUP_INK[n.group] : '#1C1B17'
  const labelLeft = n.col === 3
  const value = n.kind === 'revenue' ? (revenue ? fmtCr(revenue) : '100%') : fmtPct(n.value)
  return (
    <g className="lr-node" data-dim={dim ? '' : undefined} onClick={(e) => { e.stopPropagation(); onPick() }}
      role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') onPick() }}>
      <rect x={n.x} y={n.y} width={SK.node} height={n.h} rx={1.5}
        fill={n.kind === 'revenue' || n.kind === 'bucket' ? '#1C1B17' : ink}
        fillOpacity={n.kind === 'input' || n.kind === 'root' ? 0.85 : 1}
        stroke={active ? '#D9481C' : 'none'} strokeWidth={2}
        strokeDasharray={n.estimated && n.kind === 'bucket' ? '3 2' : undefined} />
      <text x={labelLeft ? n.x + SK.node + 8 : n.x + SK.node + 6} y={n.y + Math.min(n.h / 2, 14) + 4}
        className="lr-node-label" data-strong={active ? '' : undefined}>
        {n.label}
        <tspan className="lr-node-value" dx={6}>{value}</tspan>
      </text>
    </g>
  )
}
