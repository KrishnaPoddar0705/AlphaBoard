import { ArrowDownRight, ArrowRight, ArrowUpRight } from 'lucide-react'
import { STATUS_LABEL, type CheckResult, type CheckSeries, type CheckStatus } from '@/lib/commandCenter/forensics'
import { STATUS_COLOR } from './forensicsFormat'

/** Shared bits of the Forensics view: status colours, chips, trend arrows, sparklines. */

export function StatusDot({ status }: { status: CheckStatus }) {
  const hollow = status === 'NOT_TESTABLE' || status === 'NOT_APPLICABLE'
  return (
    <span
      aria-hidden
      className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
      style={hollow ? { border: `1.5px solid ${STATUS_COLOR[status]}` } : { background: STATUS_COLOR[status] }}
    />
  )
}

export function StatusChip({ status, compact = false }: { status: CheckStatus; compact?: boolean }) {
  const solid = status === 'RED' || status === 'CRITICAL'
  const c = STATUS_COLOR[status]
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-px font-mono uppercase tracking-[0.06em] ${compact ? 'text-[9px]' : 'text-[10px]'}`}
      style={solid ? { background: c, color: '#FBF7ED' } : { color: c, border: `1px solid ${c}` }}
    >
      {STATUS_LABEL[status]}
    </span>
  )
}

export function TrendMark({ trend, iconOnly = false }: { trend: CheckResult['trend']; iconOnly?: boolean }) {
  if (!trend) return null
  const Icon = trend === 'Improving' ? ArrowUpRight : trend === 'Deteriorating' ? ArrowDownRight : ArrowRight
  const color = trend === 'Improving' ? '#2F8F5B' : trend === 'Deteriorating' ? '#B23B2A' : '#8B857A'
  return (
    <span className="inline-flex items-center gap-0.5 font-mono text-[10px]" style={{ color }} title={`3Y trend: ${trend}`}>
      <Icon className="h-3 w-3" />
      {!iconOnly && <span className="hidden sm:inline">{trend}</span>}
    </span>
  )
}

/** A tiny bar chart of a check's history -- enough to see the shape, with values on hover. */
export function Sparkline({ series, color = '#1C1B17' }: { series: CheckSeries; color?: string }) {
  const pts = series.periods.map((p, i) => ({ p, v: series.values[i] }))
  const vals = pts.map((x) => x.v).filter((v): v is number => v !== null)
  if (vals.length < 2) return null
  const max = Math.max(...vals, 0)
  const min = Math.min(...vals, 0)
  const span = max - min || 1
  const w = 14
  const h = 56
  const zero = h - ((0 - min) / span) * h
  return (
    <figure className="min-w-0">
      <figcaption className="mb-1 font-mono text-[10px] uppercase tracking-[0.08em] text-[#8B857A]">
        {series.label ?? 'History'} · {series.unit}
      </figcaption>
      <div className="overflow-x-auto">
        <svg width={pts.length * w} height={h + 14} role="img" aria-label={`${series.label ?? 'History'} by period`}>
          <line x1={0} x2={pts.length * w} y1={zero} y2={zero} stroke="#D7D0C2" />
          {pts.map((x, i) => {
            if (x.v === null) return <text key={x.p} x={i * w + 4} y={zero - 2} fontSize={8} fill="#A39D90">·</text>
            const y = h - ((x.v - min) / span) * h
            const top = Math.min(y, zero)
            return (
              <g key={x.p}>
                <title>{`${x.p}: ${x.v.toLocaleString('en-IN', { maximumFractionDigits: 2 })} ${series.unit}`}</title>
                <rect x={i * w + 2} y={top} width={w - 4} height={Math.max(Math.abs(zero - y), 1)}
                  fill={x.v < 0 ? '#B23B2A' : color} opacity={i === pts.length - 1 ? 1 : 0.55} />
              </g>
            )
          })}
          <text x={0} y={h + 12} fontSize={8} fill="#8B857A" fontFamily="monospace">{pts[0].p}</text>
          <text x={pts.length * w} y={h + 12} fontSize={8} fill="#8B857A" fontFamily="monospace" textAnchor="end">
            {pts[pts.length - 1].p}
          </text>
        </svg>
      </div>
    </figure>
  )
}

export function Section({ code, title, children, aside }: { code: string; title: string; children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <section className="fx-section border-t border-[#1C1B17] pt-3">
      <header className="mb-2 flex flex-wrap items-baseline gap-2">
        <span className="font-mono text-[10px] font-semibold tracking-[0.12em] text-[#D06030]">{code}</span>
        <h3 className="font-mono text-[12px] font-semibold uppercase tracking-[0.1em] text-[#1C1B17]">{title}</h3>
        {aside && <div className="ml-auto">{aside}</div>}
      </header>
      {children}
    </section>
  )
}
