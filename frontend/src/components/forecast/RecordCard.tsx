import { cr, fmtDate, type LiveRecord } from '@/lib/forecast'
import { Section } from './ui'

const Mark = ({ ok }: { ok: boolean }) => <span className="ml-1" style={{ color: ok ? '#1F5F3A' : '#A3270F' }}>{ok ? '✓ in range' : '✕ outside'}</span>

/** Sealed forecasts against what was then filed. Misses stay. */
export default function RecordCard({ r }: { r: LiveRecord }) {
  return (
    <Section title="Live record" note="Forecasts sealed before results, scored automatically when the company files. Nothing here can be edited or removed.">
      {!r.available && <p className="text-sm text-[#6F6A60]">{r.reason}</p>}
      {r.available && r.rows.length === 0 && (
        <p className="text-sm text-[#4A463D]">
          {r.open.length > 0 ? `Nothing scored yet. The ${r.open[0].quarter} quarter's forecast was sealed on ${fmtDate(r.open[0].sealed_at)} and will be scored when results are filed.` : 'Nothing sealed or scored yet.'}
        </p>
      )}
      {r.rows.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-left text-[13px]">
            <thead><tr className="border-b border-[#D7D0C2] text-[12px] text-[#6F6A60]">
              {['Quarter', 'Sealed', 'Revenue', 'EBITDA margin'].map((h) => <th key={h} scope="col" className="py-1.5 pr-3 font-normal">{h}</th>)}
            </tr></thead>
            <tbody>
              {r.rows.map((x) => (
                <tr key={x.sha256} className="border-b border-[#EFE9DA] align-top">
                  <td className="py-2 pr-3 font-mono">{x.quarter}</td>
                  <td className="py-2 pr-3" title={x.sha256}>{fmtDate(x.sealed_at)}</td>
                  <td className="py-2 pr-3">{cr(x.forecast.revenue.mid)} against {cr(x.result.actual.revenue)}<Mark ok={x.result.inside.revenue} /></td>
                  <td className="py-2 pr-3">{x.forecast.ebitda_margin.mid}% against {x.result.actual.margin}%<Mark ok={x.result.inside.margin} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  )
}
