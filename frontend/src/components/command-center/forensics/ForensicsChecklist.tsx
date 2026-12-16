import { useMemo, useState } from 'react'
import { ChevronRight, ExternalLink } from 'lucide-react'
import type { CheckResult, CheckStatus, ForensicReport } from '@/lib/commandCenter/forensics'
import { Section, Sparkline, StatusChip, StatusDot, TrendMark } from './forensicsUi'
import { STATUS_COLOR, fmtDate } from './forensicsFormat'

const FLAGGED: CheckStatus[] = ['CRITICAL', 'RED', 'AMBER']
type Filter = 'flags' | 'tested' | 'all'

interface Props {
  report: ForensicReport
  open: Set<string>
  onToggle: (id: string) => void
}

/**
 * The full checklist, grouped by category: one ruled line per check (status, name, value,
 * trend), expanding to the formula, inputs, history, benchmark, evidence and source.
 */
export default function ForensicsChecklist({ report, open, onToggle }: Props) {
  const [filter, setFilter] = useState<Filter>('tested')
  const groups = useMemo(() => report.categories.map((c) => ({
    ...c,
    score: report.score.categories[c.key],
    checks: report.checks.filter((r) => r.category === c.key),
  })).filter((g) => g.checks.some((r) => r.status !== 'NOT_APPLICABLE')), [report])

  const visible = (r: CheckResult) =>
    filter === 'all' || (filter === 'flags' ? FLAGGED.includes(r.status) : r.status !== 'NOT_APPLICABLE')

  return (
    <Section
      code="CHK"
      title={`${report.checks.filter((c) => c.id.startsWith('C')).length}-point checklist`}
      aside={
        <div className="fx-no-print flex rounded border border-[#1C1B17] font-mono text-[10px]">
          {(['flags', 'tested', 'all'] as Filter[]).map((f) => (
            <button key={f} type="button" onClick={() => setFilter(f)}
              className={`px-2 py-0.5 uppercase tracking-[0.06em] ${filter === f ? 'bg-[#1C1B17] text-[#F1EEE0]' : 'text-[#1C1B17]'}`}>
              {f === 'flags' ? 'Flags' : f === 'tested' ? 'Tested' : 'All'}
            </button>
          ))}
        </div>
      }
    >
      {/* Two columns of categories on wide screens keeps the whole list to about a page. */}
      <div className="fx-cols gap-6 lg:columns-2">
        {groups.map((g) => {
          // Outside "All", untestable checks fold into one line per category -- they are
          // listed (nothing is hidden) but do not take a row each.
          const folded = filter === 'all' ? [] : g.checks.filter((r) => r.status === 'NOT_TESTABLE')
          const rows = g.checks.filter((r) => visible(r) && !folded.includes(r))
          if (!rows.length && (filter === 'flags' || !folded.length)) return null
          return (
            <div key={g.key} className="mb-3 break-inside-avoid">
              <div className="flex items-baseline justify-between gap-2 border-b border-[#D7D0C2] pb-1">
                <h4 className="font-mono text-[11px] font-semibold text-[#1C1B17]">{g.label}</h4>
                <span className="shrink-0 font-mono text-[10px] text-[#8B857A]">
                  {g.score?.flags ?? 0} flag{g.score?.flags === 1 ? '' : 's'} · {g.score?.tested ?? 0}/{g.score?.applicable ?? 0} tested
                </span>
              </div>
              <ul>
                {rows.map((r) => <CheckRow key={r.id} r={r} open={open.has(r.id)} onToggle={() => onToggle(r.id)} />)}
              </ul>
              {filter === 'tested' && folded.length > 0 && (
                <p className="pt-1 font-mono text-[10px] leading-relaxed text-[#8B857A]">
                  <span className="uppercase tracking-[0.06em]">Not testable:</span>{' '}
                  {folded.map((r, i) => (
                    <span key={r.id} title={r.data_needed ? `Needs: ${r.data_needed}` : undefined}>
                      {i > 0 && ' · '}{r.id} {r.name}
                    </span>
                  ))}
                </p>
              )}
            </div>
          )
        })}
      </div>
    </Section>
  )
}

function CheckRow({ r, open, onToggle }: { r: CheckResult; open: boolean; onToggle: () => void }) {
  const muted = r.status === 'NOT_TESTABLE' || r.status === 'NOT_APPLICABLE'
  return (
    <li id={`fx-check-${r.id}`} className="border-b border-[#E3DDCF] last:border-0">
      <button type="button" onClick={onToggle} aria-expanded={open}
        className="flex w-full items-center gap-2 py-1.5 text-left hover:bg-[#F7F2E6]">
        <ChevronRight className={`fx-no-print h-3 w-3 shrink-0 text-[#8B857A] transition-transform ${open ? 'rotate-90' : ''}`} />
        <span className="w-8 shrink-0 font-mono text-[10px] text-[#8B857A]">{r.id}</span>
        <StatusDot status={r.status} />
        <span className={`min-w-0 flex-1 truncate font-mono text-[12px] ${muted ? 'text-[#8B857A]' : 'text-[#1C1B17]'}`}>
          {r.name}{r.proxy && <span className="ml-1 text-[10px] text-[#8B857A]">(proxy)</span>}
        </span>
        <span className="hidden max-w-[42%] truncate text-right font-mono text-[11px] tabular-nums text-[#3F3C35] sm:inline">
          {r.value ?? ''}
        </span>
        <TrendMark trend={r.trend} iconOnly />
        {!muted && r.status !== 'GREEN' && <StatusChip status={r.status} compact />}
      </button>
      {open && <CheckDetail r={r} />}
    </li>
  )
}

function CheckDetail({ r }: { r: CheckResult }) {
  return (
    <div className="mb-2 ml-5 grid gap-3 border-l-2 pl-3 pb-2" style={{ borderColor: STATUS_COLOR[r.status] }}>
      <div className="min-w-0 space-y-1.5 font-mono text-[11px] text-[#3F3C35]">
        {r.value && <p className="md:hidden"><b className="text-[#1C1B17]">{r.value}</b></p>}
        <p className="text-[12px] leading-snug text-[#1C1B17]">{r.explanation}</p>
        <p><span className="text-[#8B857A]">Formula · </span>{r.formula}</p>
        {r.inputs.length > 0 && (
          <p className="flex flex-wrap gap-x-3">
            {r.inputs.map((i) => <span key={i.label}><span className="text-[#8B857A]">{i.label}:</span> {i.value}</span>)}
          </p>
        )}
        {(r.previous || r.benchmark) && (
          <p className="flex flex-wrap gap-x-3">
            {r.previous && <span><span className="text-[#8B857A]">Previous:</span> {r.previous}</span>}
            {r.benchmark && <span><span className="text-[#8B857A]">Benchmark:</span> {r.benchmark}</span>}
          </p>
        )}
        <p className="flex flex-wrap gap-x-3 text-[10px] text-[#8B857A]">
          {r.severity && <span>Severity {r.severity}</span>}
          {r.confidence && <span>Evidence confidence {r.confidence}</span>}
          {r.source && (
            <span>
              Source:{' '}
              {r.source.url ? <a className="underline" href={r.source.url} target="_blank" rel="noreferrer">{r.source.name}</a> : r.source.name}
              {r.source.basis ? ` · ${r.source.basis}` : ''} · {r.source.unit}
            </span>
          )}
        </p>
        {r.data_needed && <p className="text-[10px] text-[#8B857A]">Needs: {r.data_needed}</p>}
        {r.evidence.length > 0 && (
          <ul className="space-y-0.5 pt-1">
            {r.evidence.map((e, i) => (
              <li key={i} className="flex gap-1.5 text-[11px]">
                <span className="shrink-0 text-[#8B857A]">{e.date ? fmtDate(e.date) : e.source}</span>
                {e.url ? (
                  <a href={e.url} target="_blank" rel="noreferrer" className="min-w-0 underline decoration-[#D7D0C2] hover:decoration-[#1C1B17]">
                    {e.title} <ExternalLink className="inline h-2.5 w-2.5" />
                  </a>
                ) : <span className="min-w-0">{e.title}</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
      {r.series && <Sparkline series={r.series} color={r.status === 'GREEN' ? '#1C1B17' : STATUS_COLOR[r.status]} />}
    </div>
  )
}
