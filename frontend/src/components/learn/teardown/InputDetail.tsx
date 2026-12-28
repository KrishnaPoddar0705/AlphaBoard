import { fmtPct, fmtSigned, type Input, type LearnMap } from '@/lib/learn'
import { GROUP_INK } from './sankey'

/**
 * One input exploded: its supply chain from the raw material to the company's P&L,
 * drawn as parts pulled apart on a rail, with the teardown console's readouts beside it.
 */
export default function InputDetail({ input, map }: { input: Input; map: LearnMap }) {
  const ink = GROUP_INK[input.proxy?.group ?? 'none']
  const steps = [...input.chain, map.name.replace(/ Ltd\.?$| Limited$/i, '')]
  const bucket = map.buckets.find((b) => b.id === input.bucket)
  return (
    <aside key={input.id} className="lr-fade mt-4 grid items-start gap-x-6 gap-y-3 border-t border-[#D7D0C2] pt-4 text-[#1C1B17] md:grid-cols-2 lg:grid-cols-3">
      <div className="md:col-span-full">
        <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-[#8A8476]">Input · {bucket?.label}</p>
        <h3 className="font-mono text-base font-semibold">{input.name}</h3>
      </div>

      {/* The chain as an exploded rail: each step a part, the last one lit. */}
      <svg viewBox={`0 0 300 ${steps.length * 34 + 6}`} className="w-full max-w-sm" aria-label={`Supply chain: ${steps.join(' to ')}`}>
        <line x1={14} y1={14} x2={14} y2={(steps.length - 1) * 34 + 14} stroke="#B3AC9B" strokeDasharray="2 4" className="lr-rail" />
        {steps.map((s, i) => {
          const last = i === steps.length - 1
          return (
            <g key={`${s}-${i}`} transform={`translate(0 ${i * 34})`} className="lr-step" style={{ animationDelay: `${i * 90}ms` }}>
              <rect x={6} y={6} width={16} height={16} rx={2} fill={last ? '#FFF4EC' : '#FFFDF6'}
                stroke={last ? '#D9481C' : i === 0 ? ink : '#857F70'} strokeWidth={last || i === 0 ? 1.6 : 1} />
              <circle cx={14} cy={14} r={1.6} fill={last ? '#D9481C' : '#1C1B17'} />
              <text x={32} y={18} className="lr-step-label" data-last={last ? '' : undefined}>{s}</text>
              <text x={294} y={18} textAnchor="end" className="lr-step-tag">{i === 0 ? 'ROOT' : last ? 'P&L' : `STEP ${i}`}</text>
            </g>
          )
        })}
      </svg>

      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-[#D7D0C2] bg-[#D7D0C2] font-mono text-[11px]">
        <Cell k="Of sales" v={fmtPct(input.cost_pct)} />
        <Cell k="Of bucket" v={fmtPct(input.share, 0)} />
        <Cell k="+10% price → margin" v={fmtSigned(input.margin.bps_per_10, 0, ' bps')} tone="red" />
        <Cell k="+10% price → EBITDA" v={fmtSigned(input.margin.ebitda_per_10, 1)} tone="red" />
        <Cell k="Lag to P&L" v={`${input.lag_months} mo`} />
        <Cell k="Market proxy" v={input.proxy?.name ?? 'none'} />
      </dl>

      <div className="flex flex-col gap-3 font-mono text-[10.5px]">
       <div>
        <div className="mb-1 flex justify-between text-[#8A8476]"><span>PASSED TO CUSTOMERS</span><span className="tabular-nums text-[#1C1B17]">{Math.round(input.pass_through * 100)}%</span></div>
        <div className="flex h-2 border border-[#1C1B17]">
          <div className="h-full bg-[#2F8F5B]" style={{ width: `${input.pass_through * 100}%` }} />
          <div className="h-full flex-1 bg-[repeating-linear-gradient(135deg,#D9481C_0_2px,transparent_2px_5px)]" />
        </div>
        <p className="mt-1 text-[#8A8476]">hatched = the share the company absorbs</p>
       </div>

      {input.drivers.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {input.drivers.map((d) => <span key={d} className="rounded-sm border border-[#D7D0C2] px-1.5 py-0.5 font-mono text-[10.5px]">{d}</span>)}
        </div>
      )}
      </div>
      <p className="font-mono text-[10px] md:col-span-full text-[#8A8476]">Split within the bucket, chain and pass-through are model estimates; the bucket itself is {bucket?.estimated ? 'estimated' : 'filed'}.</p>
    </aside>
  )
}

function Cell({ k, v, tone }: { k: string; v: string; tone?: 'red' }) {
  return (
    <div className="bg-[#FFFDF6] px-2 py-1.5">
      <dt className="text-[9.5px] uppercase tracking-[0.08em] text-[#8A8476]">{k}</dt>
      <dd className="mt-0.5 truncate tabular-nums" style={{ color: tone === 'red' ? '#D9481C' : '#1C1B17' }}>{v}</dd>
    </div>
  )
}
