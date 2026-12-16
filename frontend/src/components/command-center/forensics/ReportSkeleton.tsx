import { ThinkingOrb } from 'thinking-orbs'
import type { CheckStatus, RunProgress } from '@/lib/commandCenter/forensics'
import { STATUS_LABEL } from '@/lib/commandCenter/forensics'
import { STATUS_COLOR } from './forensicsFormat'

const COUNT_ORDER: CheckStatus[] = ['CRITICAL', 'RED', 'AMBER', 'GREEN', 'NOT_TESTABLE', 'NOT_APPLICABLE']

interface Props {
  name: string
  ticker: string
  /** Real check counts when known (the checks are done); placeholders otherwise. */
  counts?: Partial<Record<CheckStatus, number>>
  /** The closing steps still running (patterns, score, write-up), for the status line. */
  finishing?: RunProgress['steps']
}

/**
 * The report's own layout -- header, score box and count tiles, the risk map, summary
 * paragraphs and flags -- drawn before the report arrives. Optimistic: the counts are the
 * real ones the moment the checks finish; only what is still being written pulses.
 */
export default function ReportSkeleton({ name, ticker, counts, finishing = [] }: Props) {
  const now = finishing.find((s) => s.status === 'running') ?? finishing.find((s) => s.status === 'pending')
  const known = counts && Object.keys(counts).length > 0
  return (
    <article aria-busy="true" className="flex min-w-0 flex-col gap-4 rounded-md border border-[#1C1B17] bg-[#FFFDF7] p-3 sm:p-5">
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-[#6F6A60]">Forensic financial screening</p>
          <h2 className="font-mono text-xl font-semibold text-[#1C1B17]">
            {name}<span className="ml-2 text-[13px] font-normal text-[#6F6A60]">{ticker}</span>
          </h2>
        </div>
        <div className="flex gap-2">
          <Bar className="h-8 w-16" /><Bar className="h-8 w-20" />
        </div>
      </header>

      <div className="flex flex-col gap-3 md:flex-row md:items-stretch">
        <div className="flex shrink-0 items-center gap-4 rounded-md border border-[#1C1B17] bg-[#FBF7ED] px-4 py-3">
          <ThinkingOrb state="composing" size={64} theme="light" />
          <div className="font-mono">
            <p className="text-[10px] uppercase tracking-[0.12em] text-[#6F6A60]">Forensic risk</p>
            <p className="text-[12px] font-semibold text-[#1C1B17]">{now ? `${now.label}…` : 'Opening the report…'}</p>
            <Bar className="mt-1.5 h-2.5 w-28" />
          </div>
        </div>
        <div className="grid min-w-0 flex-1 grid-cols-3 gap-1 sm:grid-cols-6">
          {COUNT_ORDER.map((s) => (
            <div key={s} className="rounded border border-[#D7D0C2] bg-[#FBF7ED] px-2 py-1.5">
              <p className="font-mono text-[9px] uppercase tracking-[0.08em]" style={{ color: STATUS_COLOR[s] }}>{STATUS_LABEL[s]}</p>
              {known
                ? <p className="font-mono text-xl font-semibold tabular-nums text-[#1C1B17]">{counts?.[s] ?? 0}</p>
                : <Bar className="mt-1.5 h-5 w-8" />}
            </div>
          ))}
        </div>
      </div>

      <Bar className="h-3 w-3/4" />

      <Block title="Where the risk sits">
        <div className="grid grid-cols-2 gap-1 sm:grid-cols-4 lg:grid-cols-6">
          {Array.from({ length: 12 }, (_, i) => <Bar key={i} className="h-11" />)}
        </div>
      </Block>

      <Block title="Executive summary">
        <div className="space-y-2">
          {[100, 96, 98, 70, 0, 100, 94, 99, 85, 60].map((w, i) => (w ? <Bar key={i} className="h-3" style={{ width: `${w}%` }} /> : <div key={i} className="h-1" />))}
        </div>
      </Block>

      <Block title="Top red flags">
        <div className="space-y-2">
          {Array.from({ length: 4 }, (_, i) => <Bar key={i} className="h-14" />)}
        </div>
      </Block>
    </article>
  )
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-t border-[#1C1B17] pt-3">
      <p className="mb-2 font-mono text-[11px] font-semibold uppercase tracking-[0.1em] text-[#A39D90]">{title}</p>
      {children}
    </section>
  )
}

function Bar({ className = '', style }: { className?: string; style?: React.CSSProperties }) {
  return <div className={`animate-pulse rounded bg-[#EFE9DA] ${className}`} style={style} />
}
