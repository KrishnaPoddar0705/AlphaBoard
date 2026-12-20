import { fmtPct, fmtSigned, type Input } from '@/lib/learn'
import { GROUP_INK } from '../teardown/sankey'
import Spark from './Spark'

const ARROW = { up: '▲', down: '▼', flat: '◆' } as const

/** One raw input on the board: its price, its link to the stock and where it may go. */
export default function FactorCard({ input, stock, shock, onShock, active, onFocus }: {
  input: Input; stock: [number, number][] | null; shock: number; onShock: (v: number) => void
  active: boolean; onFocus: () => void
}) {
  const s = input.stats, l = input.link, p = input.projection
  const ink = GROUP_INK[input.proxy?.group ?? 'none']
  // An "up" outlook is a headwind for a cost: show it in the cost colour.
  const outlookInk = input.outlook === 'up' ? '#D9481C' : input.outlook === 'down' ? '#2F8F5B' : '#857F70'
  return (
    <article onMouseEnter={onFocus} onFocus={onFocus}
      className="flex flex-col gap-2 rounded-md border bg-[#FFFDF6] p-3 transition-shadow"
      style={{ borderColor: active ? '#1C1B17' : '#D7D0C2', boxShadow: active ? '0 6px 18px -10px #1C1B1755' : undefined }}>
      <header className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate font-mono text-[10px] uppercase tracking-[0.1em]" style={{ color: ink }}>{input.proxy?.name}</p>
          <h4 className="truncate font-mono text-sm font-semibold text-[#1C1B17]">{input.name}</h4>
        </div>
        <div className="text-right font-mono">
          <p className="text-sm tabular-nums text-[#1C1B17]">{s?.last?.toLocaleString(undefined, { maximumFractionDigits: 2 })}</p>
          <p className="text-[10px] text-[#8A8476]">{input.proxy?.unit} · <span style={{ color: (s?.chg_1y ?? 0) > 0 ? '#D9481C' : '#2F8F5B' }}>{fmtSigned(s?.chg_1y)} 1y</span></p>
        </div>
      </header>

      <Spark input={input} stock={stock} />

      <dl className="grid grid-cols-4 gap-1 font-mono text-[10.5px]">
        <Stat k="Weight" v={input.weight != null ? `${input.weight.toFixed(0)}%` : '–'} strong />
        <Stat k="Corr 3y" v={l?.corr_3y != null ? l.corr_3y.toFixed(2) : '–'} />
        <Stat k="Beta" v={l?.beta != null ? l.beta.toFixed(2) : '–'} />
        <Stat k="Vol" v={fmtPct(s?.vol_ann, 0)} />
      </dl>

      {/* Where the price sits in its 3-year range. */}
      <div className="font-mono text-[9.5px] text-[#8A8476]">
        <div className="relative h-1.5 bg-[#ECE6D7]">
          <span className="absolute top-1/2 h-3 w-[3px] -translate-y-1/2 bg-[#1C1B17]" style={{ left: `calc(${s?.range_pos ?? 50}% - 1px)` }} />
        </div>
        <div className="mt-0.5 flex justify-between"><span>3y low</span><span>3y high</span></div>
      </div>

      <div className="rounded-sm bg-[#F3EEE2] px-2 py-1.5 font-mono text-[10.5px] leading-snug">
        <div className="flex justify-between gap-2">
          <span className="text-[#8A8476]">6m baseline</span>
          <span className="tabular-nums">{fmtSigned(p?.exp_chg_6m)} → <span style={{ color: (input.margin.forecast_bps ?? 0) < 0 ? '#D9481C' : '#2F8F5B' }}>{fmtSigned(input.margin.forecast_bps, 0, ' bps')}</span></span>
        </div>
        <p className="mt-1 text-[#4A463D]"><span style={{ color: outlookInk }}>{ARROW[input.outlook]} AI view</span> · {input.why}</p>
      </div>

      <label className="font-mono text-[10px] text-[#8A8476]">
        <span className="flex justify-between"><span>SHOCK</span><span className="tabular-nums text-[#1C1B17]">{fmtSigned(shock, 0)}</span></span>
        <input type="range" min={-40} max={40} step={1} value={shock} onChange={(e) => onShock(Number(e.target.value))}
          className="lr-range w-full" aria-label={`Shock ${input.name} price`} />
      </label>
    </article>
  )
}

function Stat({ k, v, strong }: { k: string; v: string; strong?: boolean }) {
  return (
    <div className="rounded-sm border border-[#ECE6D7] px-1.5 py-1">
      <dt className="text-[9px] uppercase tracking-[0.08em] text-[#8A8476]">{k}</dt>
      <dd className="tabular-nums" style={{ color: strong ? '#D9481C' : '#1C1B17', fontWeight: strong ? 600 : 400 }}>{v}</dd>
    </div>
  )
}
