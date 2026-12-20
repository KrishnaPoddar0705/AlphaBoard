import { useMemo, useState } from 'react'
import { fmtPct, fmtSigned, type LearnMap } from '@/lib/learn'
import { PlateCorners } from '../anatomy/AnatomyFigure'
import { GROUP_INK } from '../teardown/sankey'
import FactorCard from './FactorCard'
import Dial from './Dial'

type Scenario = 'reset' | 'baseline' | 'up1' | 'down1'

/**
 * Act 3, the factor board. Every market-priced input gets a card; a shock on any of
 * them flows through cost % of sales and pass-through into the operating margin and
 * EBITDA dials above. Weight is each input's share of the margin at risk from a
 * one-sigma year: the "degree and weight" of what moves this stock's bottom line.
 */
export default function FactorBoard({ map }: { map: LearnMap }) {
  const tracked = useMemo(() => map.inputs.filter((i) => i.proxy && i.stats).sort((a, b) => (b.weight ?? 0) - (a.weight ?? 0)), [map])
  const untracked = map.inputs.filter((i) => !i.proxy || !i.stats)
  const [shock, setShock] = useState<Record<string, number>>({})
  const [focus, setFocus] = useState<string | null>(null)

  const opm = map.pnl.opm ?? 0
  const delta = tracked.reduce((s, i) => s - ((shock[i.id] ?? 0) / 100) * i.cost_pct * (1 - i.pass_through), 0)
  const ebitdaChg = opm > 0 ? (delta / opm) * 100 : 0

  const apply = (sc: Scenario) => setShock(Object.fromEntries(tracked.map((i) => [i.id,
    sc === 'reset' ? 0
      : sc === 'baseline' ? Math.round(i.projection?.exp_chg_6m ?? 0)
      : Math.round((sc === 'up1' ? 1 : -1) * (i.stats?.vol_ann ?? 0))])))

  if (!tracked.length) {
    return (
      <section className="lr-plate">
        <PlateCorners fig="Fig 3" title="Factor board" hint="" readout="no market-priced inputs" />
        <p className="font-mono text-sm text-[#4A463D]">None of this company's costs track a traded price; its margin turns on wages, pricing power and volume instead.</p>
        <Untracked items={untracked.map((i) => i.name)} />
      </section>
    )
  }

  return (
    <section className="lr-plate" aria-label="Raw material factor board">
      <PlateCorners fig="Fig 3" title="What moves the bottom line" hint="Drag a shock or pick a scenario"
        readout={`margin ${fmtPct(opm + delta)} · EBITDA ${fmtSigned(ebitdaChg)}`} />

      <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
        <div className="grid grid-cols-2 gap-3">
          <Dial label="Operating margin" value={opm + delta} base={opm} min={Math.max(0, opm - 10)} max={opm + 10} unit="%" />
          <Dial label="EBITDA change" value={ebitdaChg} base={0} min={-40} max={40} unit="%" signed />
          <div className="col-span-2 flex flex-wrap gap-1.5 font-mono text-[10.5px]">
            {([['baseline', '6m baseline'], ['up1', 'Costs +1σ'], ['down1', 'Costs −1σ'], ['reset', 'Reset']] as [Scenario, string][]).map(([k, t]) => (
              <button key={k} type="button" onClick={() => apply(k)}
                className="rounded-sm border border-[#1C1B17] px-2 py-1 uppercase tracking-[0.08em] hover:bg-[#1C1B17] hover:text-[#F7F3E7]">{t}</button>
            ))}
          </div>
        </div>

        {/* Degree and weight: share of one-sigma margin risk, with correlation to the stock. */}
        <ol className="space-y-1.5 font-mono text-[11px]">
          {tracked.map((i) => (
            <li key={i.id} onMouseEnter={() => setFocus(i.id)} className="grid grid-cols-[minmax(0,9rem)_1fr_3.2rem] items-center gap-2"
              style={{ opacity: focus && focus !== i.id ? 0.45 : 1 }}>
              <span className="truncate">{i.name}</span>
              <span className="relative h-3 bg-[#ECE6D7]">
                <span className="absolute inset-y-0 left-0" style={{ width: `${i.weight ?? 0}%`, background: GROUP_INK[i.proxy!.group] }} />
              </span>
              <span className="text-right tabular-nums">{(i.weight ?? 0).toFixed(0)}%</span>
            </li>
          ))}
          <li className="pt-1 text-[10px] text-[#8A8476]">Weight = share of EBITDA at risk from a 1σ yearly price move, after pass-through.</li>
        </ol>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {tracked.map((i) => (
          <FactorCard key={i.id} input={i} stock={map.stock.history} shock={shock[i.id] ?? 0}
            onShock={(v) => setShock((s) => ({ ...s, [i.id]: v }))} active={focus === i.id} onFocus={() => setFocus(i.id)} />
        ))}
      </div>
      <Untracked items={untracked.map((i) => i.name)} />
      <p className="mt-2 font-mono text-[10px] text-[#8A8476]">
        Prices: Yahoo weekly closes. Baseline: AR(1) mean reversion on 3y log prices, shaded 1σ/2σ; not a forecast of supply or policy.
        Grey line: {map.stock.symbol}, rescaled. AI view is the model's read, shown apart from the maths.
      </p>
    </section>
  )
}

function Untracked({ items }: { items: string[] }) {
  if (!items.length) return null
  return (
    <p className="mt-3 font-mono text-[10.5px] text-[#8A8476]">
      Not market-priced: {items.map((n, i) => <span key={n} className="text-[#4A463D]">{i ? ' · ' : ''}{n}</span>)}
    </p>
  )
}
