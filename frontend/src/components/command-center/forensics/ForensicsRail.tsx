import { useMemo, useState } from 'react'
import { Loader2, Search } from 'lucide-react'
import { useRailFilters } from '@/lib/commandCenter/railFilters'
import { useCommandCenterSession } from '@/hooks/commandCenter/useCommandCenterSession'
import { useMyTeams, useRoster } from '@/hooks/commandCenter/useHome'
import { stockTeams } from '@/lib/commandCenter/teams'
import { isStale, type ForensicRow } from '@/lib/commandCenter/forensics'
import type { CoverageBoardRow } from '@/lib/commandCenter/types'
import { scoreColor } from './forensicsFormat'

/**
 * The Forensics stock list, with the Coverage rail's search, Mine / All, team and sector
 * filters. It shares that rail's filter store (railFilters.ts), so a desk narrowed to
 * "Finance" on Coverage is still narrowed here. In place of the activity filter it
 * filters by report state.
 */

type ReportFilter = 'any' | 'notrun' | 'flagged' | 'scored' | 'unscored'
const REPORT_FILTERS: Array<{ value: ReportFilter; label: string }> = [
  { value: 'any', label: 'All reports' },
  { value: 'notrun', label: 'Not run yet' },
  { value: 'flagged', label: 'With red flags' },
  { value: 'scored', label: 'Scored' },
  { value: 'unscored', label: 'Not scored (data missing)' },
]

const selectClass =
  'w-full rounded-md border border-[#D7D0C2] bg-[#FBF7ED] px-2 py-1.5 font-mono text-[11px] text-[#1C1B17] focus:border-[#8B857A] focus:outline-none'

function isMine(r: CoverageBoardRow, userId: string | null): boolean {
  return r.lead_analyst_id === userId || (!r.lead_analyst_id && r.created_by === userId)
}

function redCount(row?: ForensicRow): number {
  return row?.counts ? (row.counts.CRITICAL ?? 0) + (row.counts.RED ?? 0) : 0
}

interface Props {
  stocks: CoverageBoardRow[]
  byCoverage: Map<string, ForensicRow>
  selectedTicker: string | null
  onSelect: (ticker: string) => void
}

export default function ForensicsRail({ stocks, byCoverage, selectedTicker, onSelect }: Props) {
  const { userId, organizationId, role } = useCommandCenterSession()
  const { data: teams = [] } = useMyTeams()
  const { data: roster } = useRoster(null)
  const [{ query, scope, team, sector }, setFilters] = useRailFilters()
  const [report, setReport] = useState<ReportFilter>('any')

  const sectors = useMemo(() => [...new Set(stocks.map((r) => r.sector).filter(Boolean) as string[])].sort(), [stocks])
  const teamsByRow = useMemo(() => {
    const map = new Map<string, ReturnType<typeof stockTeams>>()
    for (const r of stocks) map.set(r.id, stockTeams(r, roster, teams))
    return map
  }, [stocks, roster, teams])

  const visible = useMemo(() => {
    const term = query.trim().toLowerCase()
    return stocks.filter((r) => {
      const row = byCoverage.get(r.id)
      if (organizationId && scope === 'mine' && !isMine(r, userId)) return false
      if (team && !teamsByRow.get(r.id)?.some((t) => t.id === team)) return false
      if (sector && r.sector !== sector) return false
      if (term && !`${r.ticker} ${r.company_name ?? ''} ${r.sector ?? ''}`.toLowerCase().includes(term)) return false
      const ready = row?.status === 'ready'
      if (report === 'notrun' && row) return false
      if (report === 'flagged' && !(ready && redCount(row) > 0)) return false
      if (report === 'scored' && !(ready && row?.risk_score != null)) return false
      if (report === 'unscored' && !(ready && row?.risk_score == null)) return false
      return true
    })
  }, [stocks, byCoverage, query, scope, team, sector, report, userId, organizationId, teamsByRow])

  const mine = useMemo(() => stocks.filter((r) => isMine(r, userId)).length, [stocks, userId])
  const ready = [...byCoverage.values()].filter((r) => r.status === 'ready').length
  const chip = (active: boolean) =>
    `flex-1 rounded-md border px-2 py-1 font-mono text-[10px] transition-colors ${
      active ? 'border-[#1C1B17] bg-[#1C1B17] text-[#F7F2E6]' : 'border-[#D7D0C2] bg-[#FBF7ED] text-[#6F6A60] hover:text-[#1C1B17]'}`

  return (
    <div className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-[#D7D0C2] bg-[#F7F2E6] md:sticky md:top-4 md:max-h-[calc(100dvh-7rem)]">
      <div className="flex flex-col gap-2.5 border-b border-[#D7D0C2] bg-[#F1EEE0] px-3 py-3">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#6F6A60]">Forensics</h2>
          <span className="font-mono text-[10px] tabular-nums text-[#8B857A]">
            {visible.length}{visible.length !== stocks.length ? ` / ${stocks.length}` : ''} · {ready} reports
          </span>
        </div>
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8B857A]" />
          <input value={query} onChange={(e) => setFilters({ query: e.target.value })} placeholder="Name, ticker or sector"
            className="w-full rounded-md border border-[#D7D0C2] bg-[#FBF7ED] py-1.5 pl-8 pr-2.5 font-mono text-[11px] text-[#1C1B17] placeholder:text-[#8B857A] focus:border-[#8B857A] focus:outline-none" />
        </div>
        {organizationId && (
          <div className="flex gap-1.5">
            <button type="button" className={chip(scope === 'mine')} onClick={() => setFilters({ scope: 'mine' })}>Mine ({mine})</button>
            <button type="button" className={chip(scope === 'all')} onClick={() => setFilters({ scope: 'all' })}>
              {role === 'admin' ? 'All desk' : 'My teams'} ({stocks.length})
            </button>
          </div>
        )}
        <div className="flex flex-col gap-1.5">
          {teams.length > 0 && (
            <select value={team} onChange={(e) => setFilters({ team: e.target.value })} aria-label="Team" className={selectClass}>
              <option value="">All teams</option>
              {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          )}
          {sectors.length > 0 && (
            <select value={sector} onChange={(e) => setFilters({ sector: e.target.value })} aria-label="Sector" className={selectClass}>
              <option value="">All sectors</option>
              {sectors.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          )}
          <select value={report} onChange={(e) => setReport(e.target.value as ReportFilter)} aria-label="Report" className={selectClass}>
            {REPORT_FILTERS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
          </select>
        </div>
      </div>

      <ul className="min-h-0 flex-1 overflow-y-auto">
        {visible.length === 0 ? (
          <li className="px-3 py-4 font-mono text-[11px] leading-relaxed text-[#8B857A]">
            {scope === 'mine' && organizationId ? 'Nothing matches. You may not be the lead — try the other scope.' : 'Nothing matches those filters.'}
          </li>
        ) : visible.map((s) => (
          <StockRow key={s.id} stock={s} row={byCoverage.get(s.id)} active={s.ticker === selectedTicker} onSelect={() => onSelect(s.ticker)} />
        ))}
      </ul>
    </div>
  )
}

function StockRow({ stock, row, active, onSelect }: { stock: CoverageBoardRow; row?: ForensicRow; active: boolean; onSelect: () => void }) {
  const running = row?.status === 'running' && !isStale(row)
  const sub = active ? 'text-[#C9C1AF]' : 'text-[#8B857A]'
  return (
    <li className="border-b border-[#E3DDCF] last:border-0">
      <button type="button" onClick={onSelect}
        className={`flex w-full items-center gap-2 px-3 py-2 text-left ${active ? 'bg-[#1C1B17] text-[#F1EEE0]' : 'hover:bg-[#F1EEE0]'}`}>
        <div className="min-w-0 flex-1">
          <p className="truncate font-mono text-[12px] font-semibold">{stock.ticker.replace(/(\.(NS|BO))+$/, '')}</p>
          <p className={`truncate text-[11px] ${active ? 'text-[#C9C1AF]' : 'text-[#6F6A60]'}`}>{stock.company_name ?? stock.sector ?? ''}</p>
        </div>
        {running ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : row?.status === 'ready' ? (
          <div className="text-right font-mono">
            <p className="text-[13px] font-semibold tabular-nums" style={{ color: active ? '#F1EEE0' : row.risk_score == null ? '#8B857A' : scoreColor(row.risk_score) }}>
              {row.risk_score ?? 'n/s'}
            </p>
            <p className={`text-[9px] ${sub}`}>{row.risk_score == null ? 'no data' : `${redCount(row)} red`}</p>
          </div>
        ) : (
          <span className={`font-mono text-[10px] ${sub}`}>{row?.status === 'failed' || (row && isStale(row)) ? 'failed' : 'not run'}</span>
        )}
      </button>
    </li>
  )
}
