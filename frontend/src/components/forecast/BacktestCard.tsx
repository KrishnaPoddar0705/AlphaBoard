import { useState } from 'react'
import { ResponsiveLine } from '@nivo/line'
import { backtestVerdict, type Backtest, type Pair, type Variant } from '@/lib/forecast'
import { Section } from './ui'

const NAMES: Record<Variant, string> = {
  ours: 'This forecast', no_score: 'Without the promise score', carry: 'Last quarter carried forward', guidance: 'Guidance at face value',
}
const METRIC: Record<keyof Pair, string> = { growth: 'Revenue growth', margin: 'EBITDA margin' }

/** The same method replayed on past quarters, using only what was known before each one. */
export default function BacktestCard({ b }: { b: Backtest }) {
  const [m, setM] = useState<keyof Pair>('growth')
  if (b.n === 0) return <Section title="Backtest"><p className="text-sm text-[#6F6A60]">Too few filed quarters to replay.</p></Section>
  const best = Math.min(...Object.values(b.mae).map((v) => v[m]))
  const data = [
    { id: 'Actual', color: '#1C1B17', data: b.rows.map((r) => ({ x: r.label, y: r.actual[m] })) },
    { id: 'Forecast', color: '#2C4F7C', data: b.rows.map((r) => ({ x: r.label, y: r.ours[m] })) },
  ]
  return (
    <Section title="Backtest" note={`The same method replayed on ${b.n} past quarters, each using only what was known before it. This is a replay, not a live record, and ${b.n} quarters is a small sample.`}>
      <div className="mb-3 flex gap-1.5" role="group" aria-label="Backtest measure">
        {(Object.keys(METRIC) as (keyof Pair)[]).map((k) => (
          <button key={k} type="button" aria-pressed={m === k} onClick={() => setM(k)}
            className={`min-h-9 rounded-full border px-3 font-mono text-[12px] ${m === k ? 'border-[#1C1B17] bg-[#1C1B17] text-[#F7F2E6]' : 'border-[#D7D0C2] text-[#4A463D]'}`}>{METRIC[k]}</button>
        ))}
      </div>
      <p className="mb-3 text-[13.5px] text-[#1C1B17]">{backtestVerdict(b, m)}</p>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div>
          <div className="mb-1 flex gap-4 text-[12px] text-[#4A463D]">
            <span><span aria-hidden className="mr-1 inline-block h-0.5 w-4 bg-[#1C1B17] align-middle" />Actual</span>
            <span><span aria-hidden className="mr-1 inline-block h-0.5 w-4 bg-[#2C4F7C] align-middle" />Forecast</span>
          </div>
          <div className="h-56" role="img" aria-label={`${METRIC[m]}, forecast against actual, ${b.rows.map((r) => `${r.label}: ${r.ours[m]} against ${r.actual[m]}`).join('; ')}`}>
            <ResponsiveLine data={data} colors={(d) => d.color} margin={{ top: 8, right: 14, bottom: 40, left: 40 }}
              yScale={{ type: 'linear', min: 'auto', max: 'auto', nice: true }} enableGridX={false} pointSize={6} lineWidth={2} enableSlices="x"
              axisBottom={{ tickSize: 0, tickPadding: 8, tickRotation: b.n > 6 ? -35 : 0 }} axisLeft={{ tickSize: 0, tickPadding: 6, tickValues: 4, format: (v) => `${v}%` }}
              theme={{ text: { fontSize: 11, fill: '#6F6A60' }, grid: { line: { stroke: '#EFE9DA' } } }}
              sliceTooltip={({ slice }) => (
                <div className="rounded border border-[#D7D0C2] bg-[#FFFDF7] px-2 py-1 font-mono text-[11px] text-[#1C1B17] shadow-sm">
                  <p>{String(slice.points[0].data.x)}</p>
                  {slice.points.map((p) => <p key={p.id}>{String(p.seriesId)} {Number(p.data.y).toFixed(1)}%</p>)}
                </div>
              )} />
          </div>
          {b.coverage[m] != null && <p className="mt-1 text-[12px] text-[#6F6A60]">The actual figure fell inside the 80% range in {b.coverage[m]}% of these quarters.</p>}
        </div>
        <table className="h-fit w-full text-left text-[13px]">
          <thead><tr className="border-b border-[#D7D0C2] text-[12px] text-[#6F6A60]"><th scope="col" className="py-1.5 font-normal">Method</th><th scope="col" className="py-1.5 text-right font-normal">Average miss</th></tr></thead>
          <tbody>
            {(Object.keys(NAMES) as Variant[]).map((v) => b.mae[v] && (
              <tr key={v} className="border-b border-[#EFE9DA]">
                <td className={`py-2 ${v === 'ours' ? 'font-semibold' : ''}`}>{NAMES[v]}</td>
                <td className="py-2 text-right font-mono tabular-nums">{b.mae[v]![m].toFixed(1)} pts{b.mae[v]![m] === best ? ' ✓' : ''}</td>
              </tr>
            ))}
          </tbody>
          <caption className="caption-bottom pt-2 text-left text-[12px] leading-snug text-[#6F6A60]">✓ marks the smallest miss. Guidance was usable in {b.with_guidance} of {b.n} quarters, and a promise score existed in {b.with_score}.</caption>
        </table>
      </div>
    </Section>
  )
}
