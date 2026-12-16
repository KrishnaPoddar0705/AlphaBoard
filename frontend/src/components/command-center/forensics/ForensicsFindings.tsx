import { ExternalLink } from 'lucide-react'
import type { CheckResult, ForensicReport } from '@/lib/commandCenter/forensics'
import { Section, StatusChip, StatusDot } from './forensicsUi'
import { fmtDate } from './forensicsFormat'

/** The top red flags and the correlated patterns behind them. Clicking a flag opens its checklist row. */
export function RedFlags({ report, onOpen }: { report: ForensicReport; onOpen: (id: string) => void }) {
  const byId = Object.fromEntries(report.checks.map((c) => [c.id, c])) as Record<string, CheckResult>
  const flags = report.top_flags.map((id) => byId[id]).filter(Boolean)
  return (
    <>
      <Section code="RFL" title={`Top red flags · ${flags.length}`}>
        {flags.length === 0 ? (
          <p className="font-mono text-[12px] text-[#6F6A60]">No check raised a flag on the data available. Read this together with the coverage figure above.</p>
        ) : (
          <ol className="divide-y divide-[#E3DDCF]">
            {flags.map((r, i) => {
              const n = report.narrative.flags[r.id]
              return (
                <li key={r.id} className="py-2">
                  <button type="button" onClick={() => onOpen(r.id)} className="flex w-full items-start gap-2 text-left">
                    <span className="w-4 shrink-0 font-mono text-[11px] text-[#8B857A]">{i + 1}</span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusChip status={r.status} />
                        <span className="font-mono text-[12px] font-semibold text-[#1C1B17] underline decoration-[#D7D0C2] underline-offset-2">{r.name}</span>
                        <span className="font-mono text-[11px] tabular-nums text-[#3F3C35]">{r.value}</span>
                        <span className="font-mono text-[10px] text-[#8B857A]">{r.id} · {r.confidence} confidence{r.proxy ? ' · proxy' : ''}</span>
                      </div>
                      <p className="mt-1 text-[12.5px] leading-snug text-[#1C1B17]">{n?.why || r.explanation}</p>
                      {n?.investigate && (
                        <p className="mt-0.5 text-[12px] leading-snug text-[#4A463E]"><b className="font-mono text-[10px] uppercase tracking-[0.06em] text-[#D06030]">Investigate</b> {n.investigate}</p>
                      )}
                    </div>
                  </button>
                </li>
              )
            })}
          </ol>
        )}
      </Section>

      {report.patterns.length > 0 && (
        <Section code="PAT" title="Correlated red-flag patterns">
          <ul className="divide-y divide-[#E3DDCF]">
            {report.patterns.map((p) => (
              <li key={p.id} className="py-1.5">
                <p className="font-mono text-[12px] text-[#1C1B17]">
                  <b className={p.severity === 'High' ? 'text-[#B23B2A]' : 'text-[#C0841A]'}>{p.id}</b>{' '}
                  <b>{p.title}</b>
                  <span className="text-[#8B857A]"> · {p.members.length} of {p.tested} tested adverse</span>
                </p>
                <p className="text-[12px] leading-snug text-[#3F3C35]">{p.why}</p>
                <div className="mt-1 flex flex-wrap gap-1">
                  {p.members.map((m) => (
                    <button key={m} type="button" onClick={() => onOpen(m)} title={byId[m]?.name}
                      className="inline-flex items-center gap-1 rounded border border-[#D7D0C2] px-1.5 py-px font-mono text-[10px] text-[#1C1B17] hover:border-[#1C1B17]">
                      <StatusDot status={byId[m]?.status ?? 'NOT_TESTABLE'} /> {byId[m]?.name ?? m}
                    </button>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </>
  )
}

/** Page two: models, growth, questions to resolve, the event timeline and documents. */
export function Closing({ report }: { report: ForensicReport }) {
  const n = report.narrative
  return (
    <>
      <div className="grid gap-4 md:grid-cols-2">
        <Section code="MDL" title="Screening models">
          <ul className="space-y-1.5">
            {report.models.map((m) => (
              <li key={m.name} className="font-mono text-[11px]">
                <span className="text-[#1C1B17]"><b>{m.name}</b> {m.value ?? '—'}{m.zone ? ` · ${m.zone}` : ''}</span>
                <span className="block text-[10px] text-[#8B857A]">{m.note}</span>
              </li>
            ))}
          </ul>
        </Section>
        <Section code="GRW" title={`Growth prospects · ${report.growth.label ?? 'Not judged'}`}>
          {n.growth_reasoning && <p className="mb-1.5 text-[12.5px] leading-snug text-[#1C1B17]">{n.growth_reasoning}</p>}
          <ul className="flex flex-wrap gap-1">
            {report.growth.basis.map((b) => (
              <li key={b.id} className="inline-flex items-center gap-1 rounded border border-[#D7D0C2] px-1.5 py-px font-mono text-[10px] text-[#3F3C35]">
                <StatusDot status={b.status} /> {b.name}
              </li>
            ))}
          </ul>
        </Section>
      </div>

      {n.questions.length > 0 && (
        <Section code="ASK" title="Investor investigation checklist">
          <ol className="list-decimal space-y-1 pl-5 text-[12.5px] leading-snug text-[#1C1B17] marker:font-mono marker:text-[#8B857A]">
            {n.questions.map((q, i) => <li key={i}>{q}</li>)}
          </ol>
        </Section>
      )}

      {report.timeline.length > 0 && (
        <Section code="EVT" title="Event timeline" aside={<span className="font-mono text-[10px] text-[#8B857A]">{report.evidence_screened} items screened</span>}>
          <ul className="space-y-0.5">
            {report.timeline.slice(0, 12).map((e, i) => (
              <li key={i} className="flex gap-2 font-mono text-[11px]">
                <span className="w-20 shrink-0 text-[#8B857A]">{fmtDate(e.date)}</span>
                <span className="min-w-0 flex-1 truncate text-[#1C1B17]">
                  {e.url ? <a href={e.url} target="_blank" rel="noreferrer" className="hover:underline">{e.title}</a> : e.title}
                </span>
                <span className="hidden shrink-0 text-[10px] text-[#8B857A] sm:inline">{e.source}</span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {(report.documents.annual_reports.length > 0 || report.documents.credit_ratings.length > 0) && (
        <Section code="DOC" title="Primary documents">
          <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px]">
            {[...report.documents.annual_reports, ...report.documents.credit_ratings].map((d, i) => (
              <a key={i} href={d.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[#1C1B17] underline decoration-[#D7D0C2]">
                {d.title} <ExternalLink className="h-2.5 w-2.5" />
              </a>
            ))}
          </div>
        </Section>
      )}

      <p className="border-t border-[#D7D0C2] pt-2 font-mono text-[10px] leading-relaxed text-[#8B857A]">
        {report.disclaimer} Scoring: {report.score.method} Engine {report.engine_version}
        {report.duration_s ? ` · ran in ${report.duration_s}s` : ''}.
      </p>
    </>
  )
}
