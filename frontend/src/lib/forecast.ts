import { api } from '@/lib/api'
import { supabase } from '@/lib/supabase'
import type { Step } from '@/lib/learn'

/**
 * Forecast: management's promises checked against what happened, a promise score, and a
 * sealed next-quarter forecast. Shapes mirror backend/app/forecast (engine.py, seal.py).
 * AI only finds and quotes; every verdict, score and forecast is computed in code.
 */

export type Status = 'delivered' | 'partly' | 'missed' | 'walked_back' | 'replaced' | 'on_track' | 'off_track' | 'open' | 'no_proof'

export interface Proof { kind: 'filed' | 'reported'; title: string; url: string | null; page?: number | null; date?: string | null; quote?: string; basis?: string | null }
export interface Verdict { status: Status; credit?: number | null; why: string; actual_text: string | null; proof: Proof | null; resolved_q?: number | null }

/** What the public teaser shows of a promise. */
export interface PromiseBrief {
  id: string; q: number; date: string | null; url: string | null; page: number | null; quote: string; summary: string
  metric_label: string; scope: string; target: string | null; due_label: string; verdict: Verdict
}
export interface Mention { q: number; date: string | null; url: string | null; page: number | null; quote: string; due_label: string }
export interface Change { kind: 'pushed' | 'cut' | 'replaced'; q: number; from: string; to: string; quote: string; url: string | null; page: number | null }
export interface PromiseRow extends PromiseBrief {
  speaker: string | null; due: number; due_how: string; firmness: 'commitment' | 'guidance' | 'aspiration'; weight: number | null
  mentions: Mention[]; changes: Change[]; timeline: { q: number; status: Status }[]
  metric?: string; check?: 'filed' | 'reported'; thing?: string
}

export interface Range { mid: number; low: number | null; high: number | null; last_year: number }
export interface ForecastNumbers {
  label: string; period: string; as_of: string; interval: number; basis: string | null
  revenue: Range & { growth: number; growth_low: number; growth_high: number }
  margin: Range; ebitda: Range
}
export interface Pair { growth: number; margin: number }
export interface FullForecast extends ForecastNumbers {
  how: { score: number | null; guidance_weight: number; trend: Pair; guided: Partial<Pair>; without_score: Pair; carry: Pair }
}

export interface NextResults { date: string; status: 'confirmed' | 'estimated'; source: string; url: string | null; label: string; period: string }
export interface Score { score: number | null; resolved: number; needed: number; counts: Partial<Record<Status, number>> }

export type Variant = 'ours' | 'no_score' | 'carry' | 'guidance'
export interface BacktestRow {
  q: number; label: string; score: number | null; used_guidance: boolean
  actual: Pair & { revenue: number }; ours: Pair; band: Pair; hit: { growth: boolean; margin: boolean }
}
export interface Backtest { rows: BacktestRow[]; n: number; mae: Partial<Record<Variant, Pair>>; with_guidance: number; with_score: number; coverage: Partial<Pair> }

export interface Doc { id: string; kind: string; quarter: string; q: number; title: string; url: string | null; date: string | null; source: string | null; error: string | null; read: boolean }
export interface Untestable { q: number; label: string; url: string | null; page: number | null; quote: string; summary: string; metric_label: string; untestable_why: string }

export interface Report {
  symbol: string; name: string; next_results: NextResults; generated_at: string
  results_through: { label: string; basis: string | null; url: string | null }
  documents: Doc[]; score: Score & { raw_rate: number | null }; promises: PromiseRow[]; untestable: Untestable[]
  counts: { claims: number; promises: number; untestable: number; rejected: number }
  backtest: Backtest | null; forecast: FullForecast | null; no_forecast_why: string | null
  seal: { sealed: boolean; reason: string | null; receipt: { sha256: string; sealed_at: string } | null }
}

interface Levels { revenue: Range & { growth: number }; ebitda_margin: Range; ebitda: Range }
export interface Scored {
  symbol: string; name: string; quarter: string; filed_at: string; sealed_at: string; sha256: string; forecast: Levels
  result: { actual: { revenue: number; ebitda: number; growth: number; margin: number }; inside: Record<'revenue' | 'margin' | 'ebitda', boolean>; error: { growth: number; margin: number } }
}
export interface LiveRecord {
  available: boolean; reason: string | null; rows: Scored[]
  summary: { scored: number; inside: Record<'revenue' | 'margin' | 'ebitda', number> | null }
  open: { symbol: string; name: string; quarter: string; sealed_at: string; sha256: string }[]
}

export type ScanStep = Step & { detail?: string | null }
/** One line of what the scan did; `quote` is a passage it has just read. */
export interface Activity { n: number; at: number; step: string; text: string; quote: string | null }
export interface ForecastJob {
  symbol: string; status: 'running' | 'ready' | 'failed'; progress: ScanStep[] | null; error: string | null
  report: Report | null; record?: LiveRecord; activity?: Activity[]; elapsed?: number
}

export interface Teaser {
  symbol: string; name: string; next_results: NextResults; generated_at: string; score: Score
  counts: Report['counts']; calls_read: number; forecast: ForecastNumbers | null; no_forecast_why: string | null
  seal: { sha256: string; sealed_at: string } | null; promises: PromiseBrief[]
}

async function auth() {
  const { data: { session } } = await supabase.auth.getSession()
  if (!session?.access_token) throw new Error('Not signed in yet. Reload and try again.')
  return { Authorization: `Bearer ${session.access_token}` }
}

function explain(err: unknown, fallback: string): Error {
  const e = err as { message?: string; response?: { status?: number; data?: { detail?: string } } }
  if (e.response?.status === 401) return new Error('Your session expired. Reload the page.')
  if (!e.response) return new Error(e.message?.startsWith('Not signed in') ? e.message : 'Could not reach the AlphaBoard server.')
  return new Error(e.response.data?.detail || fallback)
}

export async function startForecast(query: string, force = false): Promise<ForecastJob> {
  try {
    return (await api.post<ForecastJob>('/api/forecast/run', { query, force }, { headers: await auth() })).data
  } catch (err) { throw explain(err, 'Could not start the scan.') }
}

export async function pollForecast(symbol: string): Promise<ForecastJob> {
  try {
    return (await api.get<ForecastJob>(`/api/forecast/report/${encodeURIComponent(symbol)}`, { headers: await auth() })).data
  } catch (err) { throw explain(err, 'Could not load the report.') }
}

export async function loadTeaser(symbol: string): Promise<Teaser> {
  try {
    return (await api.get<Teaser>(`/api/forecast/public/${encodeURIComponent(symbol)}`)).data
  } catch (err) { throw explain(err, 'Could not load the report.') }
}

// -- the loading bar --------------------------------------------------------------

/** How full the bar is, 0 to 1: near 80% within ten seconds, the rest by steps really finished. */
export function barAt(seconds: number, steps: ScanStep[]): number {
  const quick = 0.8 * (1 - Math.exp(-Math.max(0, seconds) / 3))
  if (!steps.length) return quick
  const share = steps.reduce((n, s) => {
    const [, a, b] = /^(\d+) of (\d+)$/.exec(s.detail ?? '') ?? []
    return n + (s.status === 'done' || s.status === 'skipped' ? 1 : s.status === 'running' && Number(b) > 0 ? Number(a) / Number(b) : 0)
  }, 0) / steps.length
  return quick + (quick / 0.8) * 0.19 * share
}

// -- wording and colour ---------------------------------------------------------

type Look = { label: string; mark: string; ink: string; bg: string }
/** Every verdict has a mark as well as a colour, so the ledger reads without colour. */
export const STATUS: Record<Status, Look> = {
  delivered: { label: 'Delivered', mark: '✓', ink: '#1F5F3A', bg: '#DCEBDD' },
  partly: { label: 'Partly delivered', mark: '◐', ink: '#7A5510', bg: '#F5E6C4' },
  missed: { label: 'Missed', mark: '✕', ink: '#A3270F', bg: '#F8DCD3' },
  walked_back: { label: 'Walked back', mark: '↶', ink: '#A3270F', bg: '#F8DCD3' },
  replaced: { label: 'Plan replaced', mark: '⇄', ink: '#4A463D', bg: '#E8E2D3' },
  on_track: { label: 'On track', mark: '→', ink: '#2C4F7C', bg: '#DCE5F0' },
  off_track: { label: 'Off track', mark: '!', ink: '#7A5510', bg: '#F5E6C4' },
  open: { label: 'Open', mark: '·', ink: '#6F6A60', bg: '#EFE9DA' },
  no_proof: { label: 'No proof found', mark: '?', ink: '#6F6A60', bg: '#EFE9DA' },
}

export type Filter = 'all' | 'kept' | 'broken' | 'live' | 'no_proof'
const GROUP: Record<Filter, Status[] | null> = {
  all: null, kept: ['delivered', 'partly'], broken: ['missed', 'walked_back'],
  live: ['on_track', 'off_track', 'open'], no_proof: ['no_proof', 'replaced'],
}
export const inFilter = (s: Status, f: Filter) => GROUP[f]?.includes(s) ?? true

const MONTHS = ['Mar', 'Jun', 'Sep', 'Dec']
/** Quarter number -> "Q2 FY27" (year*4 + n, Mar = 0), as periods.py does. */
export function quarterLabel(q: number): string {
  const n = ((q % 4) + 4) % 4
  const fy = Math.floor(q / 4) + (n === 0 ? 0 : 1)
  return `Q${n === 0 ? 4 : n} FY${String(fy % 100).padStart(2, '0')}`
}
export const quarterEnd = (q: number) => `${MONTHS[((q % 4) + 4) % 4]} ${Math.floor(q / 4)}`

export const fmtDate = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '–'
export const cr = (v: number | null | undefined) => (v == null ? '–' : `₹${v.toLocaleString('en-IN', { maximumFractionDigits: v < 100 ? 1 : 0 })} Cr`)

/** Which of the four methods had the smallest average miss, in words the page can print. */
export function backtestVerdict(b: Backtest, key: keyof Pair): string {
  const ours = b.mae.ours?.[key], plain = b.mae.no_score?.[key], carry = b.mae.carry?.[key]
  if (ours == null || plain == null || carry == null) return ''
  const versusCarry = ours < carry ? `closer than carrying the last quarter forward (${carry.toFixed(1)})` : ours > carry ? `worse than carrying the last quarter forward (${carry.toFixed(1)})` : 'level with carrying the last quarter forward'
  const diff = plain - ours
  const score = Math.abs(diff) < 0.05 ? 'The promise score made no difference here.' : diff > 0 ? `The promise score helped by ${diff.toFixed(1)} pts.` : `The promise score hurt by ${(-diff).toFixed(1)} pts.`
  return `Average miss ${ours.toFixed(1)} pts, ${versusCarry}. ${score}`
}
