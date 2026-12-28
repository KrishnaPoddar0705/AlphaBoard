import { useMemo, useState } from 'react'
import { fmtPct, type LearnMap } from '@/lib/learn'
import { whatIfs, type WhatIf } from '@/lib/learnWhatIf'
import PlateCorners from '../PlateCorners'
import { useWidth } from '../useWidth'
import CompanyNotes from './CompanyNotes'
import InputDetail from './InputDetail'
import WhatIfCards from './WhatIfCards'
import { BAR, GROUP_INK, layout, lineage, type SNode } from './sankey'

/** Only what has a market price, and the profit, is coloured; the rest is a quiet warm grey. */
const flowInk = (group: string | undefined, profit: boolean) => (profit ? '#2F8F5B' : GROUP_INK[group ?? 'none'])

const HEADS = ['What it sells', 'Revenue', 'Where the money goes', 'What it buys', 'Raw material']

/**
 * Fig 2: the company itself. What would move its numbers, then one flow from what it sells,
 * through its accounts, to the raw materials it depends on, then its edge and threat. Pick a
 * block to follow it both ways; a cost also opens its own supply chain below the flow.
 */
export default function TeardownFigure({ map, onTry }: { map: LearnMap; onTry: (w: WhatIf) => void }) {
  const [ref, width] = useWidth<HTMLDivElement>()
  const flow = useMemo(() => (width ? layout(map, width) : null), [map, width])
  const cards = useMemo(() => whatIfs(map), [map])
  const [picked, setPicked] = useState<string | null>(null)
  const focus = picked && flow ? lineage(picked, flow.links) : null
  const input = flow?.nodes.find((n) => n.id === picked)?.input
  const tracked = map.inputs.filter((i) => i.proxy).reduce((s, i) => s + i.cost_pct, 0)
  const leaves = new Set(flow?.links.map((l) => l.from))
  const groups = [...new Set(map.inputs.map((i) => i.proxy?.group ?? 'none'))].map((g) => (g === 'rates' ? 'fx' : g))

  return (
    <section className="lr-plate flex flex-col gap-5" aria-label={`Inside ${map.name}`}>
      <div>
        <PlateCorners fig="Fig 2" title={`Inside ${map.name}`} readout={`${fmtPct(tracked, 0)} of sales is spent on things with a market price`} />
        <WhatIfCards cards={cards} onTry={onTry} />
      </div>

      <div>
        <div ref={ref}>
          {flow && (
            <>
              <div className="relative mb-2 h-8 font-mono text-[11px] leading-tight text-[#6F6A60]" aria-hidden>
                {flow.cols.map((c, i) => c.w > 0 && <span key={i} className="absolute bottom-0" style={{ left: c.x, width: c.w }}>{HEADS[i]}</span>)}
              </div>
              <div className="relative" style={{ height: flow.height }}>
                <svg className="absolute inset-0" width={width} height={flow.height} aria-hidden>
                  {flow.links.map((l) => (
                    <path key={l.id} d={l.d} fill={flowInk(l.group, l.to === 'profit')}
                      className="lr-ribbon" data-dim={focus && !focus.has(l.id) ? '' : undefined} data-on={focus?.has(l.id) ? '' : undefined} />
                  ))}
                </svg>
                {flow.nodes.map((n) => (
                  <Block key={n.id} n={n} dim={!!focus && !focus.has(n.id)} on={!!focus?.has(n.id)} active={picked === n.id} open={leaves.has(n.id)} onPick={() => setPicked(picked === n.id ? null : n.id)} />
                ))}
              </div>
            </>
          )}
        </div>
        {input && <InputDetail input={input} map={map} />}
        <div className="mt-4 flex flex-wrap gap-x-5 gap-y-1 font-mono text-[10.5px] text-[#6F6A60]">
          {[...new Set(groups)].map((g) => (
            <span key={g}><span className="mr-1.5 inline-block h-2 w-3 align-middle" style={{ background: GROUP_INK[g], opacity: g === 'none' ? 0.35 : 0.7 }} />
              {g === 'none' ? 'no market price' : g === 'fx' ? 'currency / rates' : g}</span>
          ))}
          <span>Tap a block to follow it. % are of sales; the split of sales and of each cost is an AI estimate.</span>
          {map.pnl.source_url && <a className="underline" href={map.pnl.source_url} target="_blank" rel="noreferrer">Accounts: Screener, {map.pnl.basis?.toLowerCase()}</a>}
        </div>
      </div>

      {/* The flow has room for what it sells only on a wide page; elsewhere the notes list it. */}
      <CompanyNotes map={map} offerings={!!flow && flow.cols[0].w === 0} />
    </section>
  )
}

function Block({ n, dim, on, active, open, onPick }: { n: SNode; dim: boolean; on: boolean; active: boolean; open: boolean; onPick: () => void }) {
  const ink = n.kind === 'profit' ? '#2F8F5B' : n.kind === 'rest' ? '#9A9384' : n.group ? GROUP_INK[n.group] : '#1C1B17'
  const bar = { top: n.y - n.top, height: n.h, width: BAR, background: ink }
  return (
    <button type="button" onClick={onPick} aria-pressed={active} className="lr-node absolute flex items-center text-left" data-dim={dim ? '' : undefined}
      data-on={on ? '' : undefined} style={{ left: n.x, top: n.top, width: n.w, height: n.slot }}>
      {/* The flow carries on behind the label, so it reads as one band. A thin one is as tall as its row, or it would strike the text through. */}
      <span className="lr-body absolute inset-y-0" style={{ left: BAR, right: open ? BAR : 0, background: flowInk(n.group, n.kind === 'profit') }} />
      <span className="absolute left-0" style={bar} />
      <span className="relative min-w-0 break-words font-mono text-[11px] leading-[14px] text-[#1C1B17]" style={{ padding: `0 ${BAR + 6}px`, width: '100%' }}>
        {n.label} <span className="tabular-nums" style={{ color: n.kind === 'profit' ? '#1D5C38' : '#4A463D' }}>{n.note ?? fmtPct(n.value)}</span>
      </span>
      {open && <span className="absolute right-0" style={bar} />}
    </button>
  )
}
