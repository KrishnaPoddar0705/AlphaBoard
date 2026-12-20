import { supabase } from '@/lib/supabase'
import { createEvent } from './api'
import { today } from './format'
import type { CheckResult, CheckStatus, ForensicReport } from './forensics'
import { STATUS_LABEL } from './forensics'

/**
 * Forensics review (database/migration_command_center_forensics_review.sql):
 * - cc_forensic_runs: every finished report, by run date -- the history on a stock's page.
 * - cc_forensic_flag_reviews: an analyst's acknowledgement of one flag from one run, with
 *   their comment. Acknowledging also writes an entry to the stock's log (cc_events).
 */

export type ReviewableStatus = Extract<CheckStatus, 'CRITICAL' | 'RED' | 'AMBER'>

export interface FlagReview {
  id: string
  coverage_id: string
  run_finished_at: string
  check_id: string
  check_name: string
  check_status: ReviewableStatus
  comment: string | null
  event_id: string | null
  reviewed_by: string
  reviewed_at: string
}

export interface ForensicRunRow {
  id: string
  coverage_id: string
  ticker: string
  risk_score: number | null
  risk_band: string | null
  counts: Partial<Record<CheckStatus, number>>
  run_by: string | null
  finished_at: string
}

function isMissingTable(err: { code?: string; message?: string }, table: string): boolean {
  return err.code === '42P01' || err.code === 'PGRST205' || new RegExp(table).test(err.message ?? '')
}

/**
 * The flags a run asks the analyst to look at, in the engine's ranked order: the ranked
 * top flags first, then any CRITICAL / RED the ranking left out, then (if asked) the
 * AMBER watch items.
 */
export function deckFor(report: ForensicReport, withWatch: boolean): CheckResult[] {
  const byId = new Map(report.checks.map((c) => [c.id, c]))
  const seen = new Set<string>()
  const out: CheckResult[] = []
  const add = (c: CheckResult | undefined) => {
    if (!c || seen.has(c.id)) return
    seen.add(c.id)
    out.push(c)
  }
  report.top_flags.forEach((id) => {
    const c = byId.get(id)
    if (c && (c.status === 'CRITICAL' || c.status === 'RED' || withWatch)) add(c)
  })
  report.checks.filter((c) => c.status === 'CRITICAL').forEach(add)
  report.checks.filter((c) => c.status === 'RED').forEach(add)
  if (withWatch) report.checks.filter((c) => c.status === 'AMBER').forEach(add)
  return out
}

export async function listFlagReviews(
  coverageId: string, runFinishedAt: string,
): Promise<{ reviews: FlagReview[]; missingTable: boolean }> {
  const res = await supabase
    .from('cc_forensic_flag_reviews')
    .select('*')
    .eq('coverage_id', coverageId)
    .eq('run_finished_at', runFinishedAt)
  if (res.error) {
    if (isMissingTable(res.error, 'cc_forensic_flag_reviews')) return { reviews: [], missingTable: true }
    throw new Error(`Could not load flag reviews: ${res.error.message}`)
  }
  return { reviews: (res.data ?? []) as FlagReview[], missingTable: false }
}

export interface AcknowledgeInput {
  coverageId: string
  runFinishedAt: string
  report: ForensicReport
  check: CheckResult
  comment: string
}

/** The log entry body: the flag as the engine stated it, then the analyst's comment. */
function logBody(report: ForensicReport, check: CheckResult, comment: string): string {
  const n = report.narrative.flags[check.id]
  const lines = [
    `**${STATUS_LABEL[check.status]} · ${check.name}** (${check.id}, ${check.category})`,
    '',
    `- Value: ${check.value ?? '—'}${check.benchmark ? ` (benchmark ${check.benchmark})` : ''}${check.trend ? ` · ${check.trend}` : ''}`,
    `- Forensic run: ${new Date(report.retrieved_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })} · risk ${report.score.overall ?? '—'}/100 ${report.score.band ?? ''}`.trimEnd(),
    '',
    n?.why || check.explanation,
  ]
  if (n?.investigate) lines.push('', `**Investigate:** ${n.investigate}`)
  if (comment) lines.push('', '**Analyst comment**', '', comment)
  return lines.join('\n')
}

/**
 * Acknowledges one flag: writes the log entry first, then the review row that points at
 * it. If someone else acknowledged the same flag a moment earlier, the entry stays (a
 * comment is still worth keeping) and their review is returned.
 */
export async function acknowledgeFlag(input: AcknowledgeInput): Promise<FlagReview> {
  const { coverageId, runFinishedAt, report, check } = input
  const comment = input.comment.trim()
  const event = await createEvent({
    id: crypto.randomUUID(),
    coverage_id: coverageId,
    kind: 'other',
    title: `Forensic flag acknowledged: ${check.name}`,
    event_date: today(),
    kta: logBody(report, check, comment),
  })

  const res = await supabase
    .from('cc_forensic_flag_reviews')
    .insert({
      coverage_id: coverageId,
      run_finished_at: runFinishedAt,
      check_id: check.id,
      check_name: check.name,
      check_status: check.status,
      comment: comment || null,
      event_id: event.id,
    })
    .select('*')
    .single()
  if (res.error) {
    if (res.error.code === '23505') {
      const existing = await supabase.from('cc_forensic_flag_reviews').select('*')
        .eq('coverage_id', coverageId).eq('run_finished_at', runFinishedAt).eq('check_id', check.id).maybeSingle()
      if (existing.data) return existing.data as FlagReview
    }
    if (isMissingTable(res.error, 'cc_forensic_flag_reviews')) {
      throw new Error('Logged, but flag reviews need migration_command_center_forensics_review.sql applied.')
    }
    throw new Error(`Logged, but could not mark the flag acknowledged: ${res.error.message}`)
  }
  return res.data as FlagReview
}

export async function listForensicRuns(coverageId: string): Promise<{ runs: ForensicRunRow[]; missingTable: boolean }> {
  const res = await supabase
    .from('cc_forensic_runs')
    .select('id, coverage_id, ticker, risk_score, risk_band, counts, run_by, finished_at')
    .eq('coverage_id', coverageId)
    .order('finished_at', { ascending: false })
  if (res.error) {
    if (isMissingTable(res.error, 'cc_forensic_runs')) return { runs: [], missingTable: true }
    throw new Error(`Could not load forensic runs: ${res.error.message}`)
  }
  return { runs: (res.data ?? []) as ForensicRunRow[], missingTable: false }
}

export async function getForensicRun(runId: string): Promise<{ report: ForensicReport; finished_at: string } | null> {
  const res = await supabase.from('cc_forensic_runs').select('report, finished_at').eq('id', runId).maybeSingle()
  if (res.error) throw new Error(`Could not load that run: ${res.error.message}`)
  return (res.data as { report: ForensicReport; finished_at: string } | null) ?? null
}
