import { cr, type ForecastNumbers, type Range } from '@/lib/forecast'
import { Section } from './ui'

const pct = (v: number | null) => (v == null ? '–' : `${v.toFixed(1)}%`)

/** The next quarter's three numbers, each a range on a line with last year marked. */
export default function ForecastCards({ f, why }: { f: ForecastNumbers | null; why: string | null }) {
  if (!f) return <Section title="Forecast"><p className="text-sm text-[#4A463D]">{why}</p></Section>
  const g = f.revenue
  return (
    <Section title={`${f.label} forecast`} note={`Uses results filed up to ${f.as_of}. The range is built to hold the actual figure ${f.interval}% of the time. The backtest shows how often it did. ${f.basis ?? ''} figures.`}>
      <div className="grid gap-3 md:grid-cols-3">
        <Card title="Revenue" r={f.revenue} fmt={cr} sub={`${g.growth > 0 ? '+' : ''}${g.growth.toFixed(1)}% on last year, range ${g.growth_low.toFixed(0)}% to ${g.growth_high.toFixed(0)}%`} />
        <Card title="EBITDA margin" r={f.margin} fmt={pct} sub={`${(f.margin.mid - f.margin.last_year) >= 0 ? '+' : ''}${(f.margin.mid - f.margin.last_year).toFixed(1)} pts on last year`} />
        <Card title="EBITDA" r={f.ebitda} fmt={cr} sub={f.ebitda.last_year > 0 ? `${f.ebitda.mid >= f.ebitda.last_year ? '+' : ''}${((f.ebitda.mid / f.ebitda.last_year - 1) * 100).toFixed(0)}% on last year` : ''} />
      </div>
    </Section>
  )
}

function Card({ title, r, fmt, sub }: { title: string; r: Range; fmt: (v: number | null) => string; sub: string }) {
  const { low, high } = r
  return (
    <div className="rounded-md border border-[#E4DDCC] p-3">
      <p className="text-[13px] text-[#6F6A60]">{title}</p>
      <p className="font-mono text-2xl font-semibold tabular-nums text-[#1C1B17]">{fmt(r.mid)}</p>
      <p className="min-h-[2.4em] text-[12px] leading-snug text-[#6F6A60]">{sub}</p>
      {low != null && high != null && <Line r={{ ...r, low, high }} fmt={fmt} />}
    </div>
  )
}

function Line({ r, fmt }: { r: { mid: number; low: number; high: number; last_year: number }; fmt: (v: number | null) => string }) {
  const min = Math.min(r.low, r.last_year), max = Math.max(r.high, r.last_year)
  const pad = (max - min) * 0.06 || 1
  const x = (v: number) => ((v - min + pad) / (max - min + 2 * pad)) * 100
  return (
    <div className="mt-2">
      <div className="relative h-5" role="img" aria-label={`Range ${fmt(r.low)} to ${fmt(r.high)}, middle ${fmt(r.mid)}, last year ${fmt(r.last_year)}`}>
        <span className="absolute top-1/2 h-px w-full bg-[#D7D0C2]" />
        <span className="absolute top-1/2 h-2 -translate-y-1/2 rounded-full bg-[#2C4F7C]/30" style={{ left: `${x(r.low)}%`, width: `${x(r.high) - x(r.low)}%` }} />
        <span className="absolute top-1/2 h-3.5 w-1 -translate-x-1/2 -translate-y-1/2 rounded bg-[#2C4F7C]" style={{ left: `${x(r.mid)}%` }} />
        <span className="absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rotate-45 border border-[#1C1B17] bg-[#FFFDF7]" style={{ left: `${x(r.last_year)}%` }} />
      </div>
      <div className="flex justify-between font-mono text-[11px] tabular-nums text-[#4A463D]"><span>{fmt(r.low)}</span><span>{fmt(r.high)}</span></div>
      <p className="mt-0.5 text-[11.5px] text-[#6F6A60]"><span aria-hidden>◇</span> Last year {fmt(r.last_year)}</p>
    </div>
  )
}
