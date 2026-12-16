import type { CheckStatus, ForensicReport } from '@/lib/commandCenter/forensics'
import { STATUS_LABEL } from '@/lib/commandCenter/forensics'
import { Section } from './forensicsUi'
import { STATUS_COLOR, fmtDate, scoreColor } from './forensicsFormat'

const COUNT_ORDER: CheckStatus[] = ['CRITICAL', 'RED', 'AMBER', 'GREEN', 'NOT_TESTABLE', 'NOT_APPLICABLE']

/** Page one, top half: who, when, the score, where the risk sits, the CA's summary and how it was checked. */
export default function ForensicsSummary({ report }: { report: ForensicReport }) {
  const { company: co, period, score } = report
  return (
    <>
      <div className="fx-row flex flex-col gap-3 md:flex-row md:items-stretch">
        <div className="flex shrink-0 items-center gap-4 rounded-md border border-[#1C1B17] bg-[#FBF7ED] px-4 py-3">
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-[#6F6A60]">Forensic risk</p>
            <p className="font-mono text-4xl font-semibold tabular-nums leading-none" style={{ color: scoreColor(score.overall) }}>
              {score.overall ?? '—'}<span className="text-base text-[#8B857A]">/100</span>
            </p>
            <p className="mt-1 font-mono text-[11px] font-semibold uppercase tracking-[0.08em]" style={{ color: scoreColor(score.overall) }}>
              {score.band ?? 'Not scored'}
            </p>
          </div>
          <div className="border-l border-[#D7D0C2] pl-4 font-mono text-[10px] text-[#6F6A60]">
            <p><b className="text-[13px] text-[#1C1B17]">{score.coverage_pct}%</b> coverage</p>
            <p>{score.tested} of {score.applicable} checks tested</p>
            {score.critical_floor && <p className="text-[#7A1F14]">Floored at 60 by a critical flag</p>}
          </div>
        </div>

        <div className="grid min-w-0 flex-1 grid-cols-3 gap-1 sm:grid-cols-6">
          {COUNT_ORDER.map((s) => (
            <div key={s} className="rounded border border-[#D7D0C2] bg-[#FBF7ED] px-2 py-1.5">
              <p className="font-mono text-[9px] uppercase tracking-[0.08em]" style={{ color: STATUS_COLOR[s] }}>{STATUS_LABEL[s]}</p>
              <p className="font-mono text-xl font-semibold tabular-nums text-[#1C1B17]">{report.counts[s] ?? 0}</p>
            </div>
          ))}
        </div>
      </div>

      <p className="font-mono text-[11px] text-[#6F6A60]">
        {co.group_label}
        {report.listing ? ` · listing ${report.listing.yahoo}` : ''} ·{' '}
        {period.years_of_history > 0
          ? <>{period.basis ?? ''} statements to {period.latest_annual ?? '—'} ({period.years_of_history}y annual, {period.quarters_of_history} quarters) · latest quarter {period.latest_quarter ?? '—'}</>
          : 'no annual statements retrieved'}
        {' '}· data retrieved {fmtDate(report.retrieved_at, true)}
        {co.market_cap_cr ? ` · mkt cap ${co.market_cap_cr.toLocaleString('en-IN')} ${co.currency_unit}` : ''}
      </p>

      {score.withheld && <Withheld report={report} />}

      <Section code="MAP" title="Where the risk sits">
        <div className="fx-map grid grid-cols-2 gap-1 sm:grid-cols-4 lg:grid-cols-6">
          {report.categories.map(({ key }) => {
            const c = report.score.categories[key]
            if (!c || c.applicable === 0) return null
            return (
              <div key={key} className="rounded border px-2 py-1.5" title={`Weight ${c.weight}%`}
                style={{ borderColor: scoreColor(c.score), background: c.score === null ? '#F7F2E6' : `${scoreColor(c.score)}14` }}>
                <p className="truncate font-mono text-[10px] text-[#3F3C35]">{c.label}</p>
                <p className="font-mono text-[13px] font-semibold tabular-nums" style={{ color: scoreColor(c.score) }}>
                  {c.score ?? '—'} <span className="text-[10px] font-normal text-[#8B857A]">{c.flags} flag{c.flags === 1 ? '' : 's'} · {c.tested}/{c.applicable}</span>
                </p>
              </div>
            )
          })}
        </div>
      </Section>

      <Section code="SUM" title="Executive summary"
        aside={<span className="font-mono text-[10px] text-[#8B857A]">
          {report.narrative.generated_by === 'engine' ? 'Engine summary (AI write-up unavailable)' : 'CA-style write-up from computed results'}
        </span>}>
        <div className="space-y-2 text-[13px] leading-relaxed text-[#1C1B17]">
          {report.narrative.summary.map((p, i) => <p key={i}>{p}</p>)}
        </div>
      </Section>

      <Section code="HOW" title="How this was checked">
        <ol className="grid gap-x-6 gap-y-1 font-mono text-[11px] text-[#3F3C35] md:grid-cols-2">
          {report.steps.map((s, i) => (
            <li key={s.step} className="flex gap-2">
              <span className="w-4 shrink-0 text-[#D06030]">{i + 1}</span>
              <span><b className="text-[#1C1B17]">{s.step}.</b> {s.detail}</span>
            </li>
          ))}
        </ol>
        <div className="mt-2 flex flex-wrap gap-1">
          {report.sources.map((s) => (
            <span key={s.source} title={s.error ?? `${s.seconds}s`}
              className={`rounded border px-1.5 py-px font-mono text-[10px] ${s.ok ? 'border-[#2F8F5B] text-[#2F8F5B]' : 'border-[#C9C1AF] text-[#8B857A] line-through'}`}>
              {SOURCE_NAME[s.source] ?? s.source}
            </span>
          ))}
        </div>
      </Section>
    </>
  )
}

const SOURCE_NAME: Record<string, string> = {
  screener_consolidated: 'Screener · consolidated',
  screener_standalone: 'Screener · standalone',
  yahoo: 'Yahoo Finance',
  news: 'Yahoo + Google News',
  drishti_results: 'Drishti · results',
  drishti_concall: 'Drishti · concall',
  drishti_events: 'Drishti · filings',
  drishti_news: 'Drishti · news',
  drishti_guidance: 'Drishti · guidance history',
  annual_report: 'Annual report',
}

/** A score withheld for thin coverage: say so first, and show which sources came back empty. */
function Withheld({ report }: { report: ForensicReport }) {
  const failed = report.sources.filter((s) => !s.ok)
  return (
    <div className="rounded-md border border-dashed border-[#C0841A] bg-[#C0841A0F] px-4 py-3 font-mono text-[11.5px] leading-relaxed text-[#3F3C35]">
      <p className="font-semibold text-[#8A5A0E]">{report.score.withheld}</p>
      {failed.length > 0 && (
        <p className="mt-1">Returned nothing: {failed.map((s) => `${SOURCE_NAME[s.source] ?? s.source}${s.error ? ` (${s.error})` : ''}`).join(' · ')}</p>
      )}
      {report.listing && report.listing.tried.length > 1 && <p className="mt-1">Listings tried: {report.listing.tried.join(', ')}</p>}
    </div>
  )
}
