import { api } from '@/lib/api'
import { supabase } from '@/lib/supabase'

/**
 * Command Center > Forensics. One report per covered stock, in cc_forensic_reports
 * (database/migration_command_center_forensics.sql), written by the backend engine
 * (backend/app/forensics) with the caller's own token. The shapes below mirror
 * engine.py's report dict.
 */

export type CheckStatus = 'GREEN' | 'AMBER' | 'RED' | 'CRITICAL' | 'NOT_TESTABLE' | 'NOT_APPLICABLE'
export type Confidence = 'High' | 'Medium' | 'Low' | null

export interface Evidence {
  date: string | null
  title: string
  summary?: string | null
  url: string | null
  source: string
  kind: string
  tier: number
  sentiment?: string | null
}

export interface CheckSeries {
  periods: string[]
  values: Array<number | null>
  unit: string
  label?: string | null
}

export interface CheckResult {
  id: string
  category: string
  name: string
  formula: string
  status: CheckStatus
  value: string | null
  previous: string | null
  trend: 'Improving' | 'Stable' | 'Deteriorating' | null
  benchmark: string | null
  series: CheckSeries | null
  inputs: Array<{ label: string; value: string }>
  explanation: string
  confidence: Confidence
  severity: 'Low' | 'Moderate' | 'High' | 'Critical' | null
  proxy: boolean
  evidence: Evidence[]
  data_needed: string | null
  source: { name: string; url: string | null; basis: string | null; unit: string } | null
}

export interface Pattern {
  id: string
  title: string
  output: string
  why: string
  members: string[]
  tested: number
  of: number
  severity: 'High' | 'Moderate'
}

export interface CategoryScore {
  label: string
  score: number | null
  tested: number
  applicable: number
  weight: number
  flags: number
}

export interface ForensicReport {
  engine_version: string
  company: {
    ticker: string; name: string | null; sector: string | null; industry: string | null
    group: string; group_label: string; market_cap_cr: number | null; currency_unit: string
  }
  period: { latest_annual: string | null; latest_quarter: string | null; basis: string | null
    years_of_history: number; quarters_of_history: number }
  retrieved_at: string
  duration_s?: number
  score: {
    overall: number | null; band: string | null; withheld?: string | null; coverage_pct: number; tested: number; applicable: number
    critical_floor: boolean; method: string; categories: Record<string, CategoryScore>
  }
  counts: Record<CheckStatus, number>
  patterns: Pattern[]
  top_flags: string[]
  checks: CheckResult[]
  categories: Array<{ key: string; label: string }>
  models: Array<{ name: string; value: number | null; zone?: string; note: string; of?: number; passed?: string[] }>
  growth: { label: string | null; basis: Array<{ id: string; name: string; status: CheckStatus; value: string | null }> }
  timeline: Evidence[]
  sources: Array<{ source: string; ok: boolean; error: string | null; seconds: number }>
  listing?: { yahoo: string; screener: string | null; via: string | null; tried: string[] }
  /** Sources that failed and annual-report sections not found, with the checks each left untested. */
  data_gaps?: Array<{ source: string; label: string; reason: string; checks: string[] }>
  annual_report?: {
    title: string | null; url: string | null; pages_read: number; pages_total: number; error: string | null
    sections: Record<string, { page: number; url: string }>; missing: string[]
  } | null
  documents: { annual_reports: Array<{ title: string; url: string }>; credit_ratings: Array<{ title: string; url: string }> }
  evidence_screened: number
  steps: Array<{ step: string; detail: string }>
  disclaimer: string
  narrative: {
    summary: string[]
    flags: Record<string, { why: string; investigate: string }>
    questions: string[]
    growth_reasoning: string | null
    generated_by: string
  }
}

/** Live state of a run, written to report.progress by the engine while it works. */
export type StepStatus = 'pending' | 'running' | 'done' | 'failed' | 'skipped'
export interface RunProgress {
  steps: Array<{ key: string; group: 'data' | 'finish'; label: string; status: StepStatus; detail?: string | null }>
  checks: Array<{ id: string; category: string; name: string; status: 'pending' | 'running' | CheckStatus }>
  categories: Array<{ key: string; label: string }>
}

export interface ForensicRow {
  id: string
  coverage_id: string
  ticker: string
  status: 'running' | 'ready' | 'failed'
  risk_score: number | null
  risk_band: string | null
  counts: Partial<Record<CheckStatus, number>>
  error: string | null
  started_at: string
  finished_at: string | null
}

/** A run still marked running after this long died with the server; offer a rerun. */
export const STALE_RUN_MS = 10 * 60_000

export function isStale(row: Pick<ForensicRow, 'status' | 'started_at'>, now = Date.now()): boolean {
  return row.status === 'running' && now - new Date(row.started_at).getTime() > STALE_RUN_MS
}

const LIST_COLUMNS = 'id, coverage_id, ticker, status, risk_score, risk_band, counts, error, started_at, finished_at'

/** Summary rows for every report the caller can see. Missing table reads as "none yet". */
export async function listForensicRows(): Promise<{ rows: ForensicRow[]; missingTable: boolean }> {
  const res = await supabase.from('cc_forensic_reports').select(LIST_COLUMNS)
  if (res.error) {
    const missing = res.error.code === '42P01' || res.error.code === 'PGRST205' || /cc_forensic_reports/.test(res.error.message)
    if (missing) return { rows: [], missingTable: true }
    throw new Error(`Could not load forensic reports: ${res.error.message}`)
  }
  return { rows: (res.data ?? []) as ForensicRow[], missingTable: false }
}

export async function getForensicReport(coverageId: string): Promise<ForensicReport | null> {
  const res = await supabase.from('cc_forensic_reports').select('report').eq('coverage_id', coverageId).maybeSingle()
  if (res.error) throw new Error(`Could not load the report: ${res.error.message}`)
  return (res.data?.report as ForensicReport | null) ?? null
}

/** report.progress only -- polled while a run is in flight. */
export async function getForensicProgress(coverageId: string): Promise<RunProgress | null> {
  const res = await supabase.from('cc_forensic_reports').select('progress:report->progress').eq('coverage_id', coverageId).maybeSingle()
  if (res.error) throw new Error(`Could not load run progress: ${res.error.message}`)
  return ((res.data as { progress?: RunProgress | null } | null)?.progress) ?? null
}

/** Starts a run; resolves with the run's checklist (every item pending) so it can draw at once. */
export async function runForensics(coverageId: string): Promise<RunProgress | null> {
  const { data: { session } } = await supabase.auth.getSession()
  if (!session?.access_token) throw new Error('Not signed in yet. Reload and try again.')
  try {
    const res = await api.post<{ progress?: RunProgress | null }>('/api/command-center/forensics/run', { coverage_id: coverageId }, {
      headers: { Authorization: `Bearer ${session.access_token}` },
    })
    return res.data?.progress ?? null
  } catch (err) {
    const e = err as { response?: { status?: number; data?: { detail?: string } } }
    const status = e.response?.status
    if (status === 429) throw new Error('Six runs in ten minutes is the limit. Give it a few minutes.')
    if (status === 401) throw new Error('Your session expired. Reload the page.')
    if (!e.response) throw new Error('Could not reach the AlphaBoard server.')
    throw new Error(e.response?.data?.detail || 'Could not start the forensic run.')
  }
}

export const STATUS_LABEL: Record<CheckStatus, string> = {
  GREEN: 'Clear', AMBER: 'Watch', RED: 'Red flag', CRITICAL: 'Critical',
  NOT_TESTABLE: 'Not testable', NOT_APPLICABLE: 'N/A',
}

export function bandFor(score: number | null): string {
  if (score === null) return 'Not scored'
  return score >= 55 ? 'High' : score >= 35 ? 'Elevated' : score >= 20 ? 'Moderate' : 'Low'
}

export interface StockProfile { symbol: string; name: string | null; sector: string | null; industry: string | null; source: string | null }

/** Sector and industry of any listed company (backend/app/stock_profile.py). */
export async function getStockProfile(symbol: string, name = ''): Promise<StockProfile> {
  const { data: { session } } = await supabase.auth.getSession()
  if (!session?.access_token) throw new Error('Not signed in yet. Reload and try again.')
  const res = await api.get<StockProfile>('/api/command-center/stock-profile', {
    params: { symbol, name }, headers: { Authorization: `Bearer ${session.access_token}` }, timeout: 30_000,
  })
  return res.data
}
