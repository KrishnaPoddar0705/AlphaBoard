import { api } from '@/lib/api'
import { supabase } from '@/lib/supabase'

/**
 * Learn: an industry anatomy + cost teardown for any listed company. The backend
 * (backend/app/learn) builds one map per symbol; these shapes mirror engine.py.
 * Numbers marked `estimated` came from the model; the rest are filed or computed.
 */

export type StageKind = 'source' | 'process' | 'company' | 'channel' | 'customer'

export interface Stage {
  id: string; label: string; kind: StageKind; does: string; players: string[]
  margin: 'thin' | 'moderate' | 'fat'; flow_out: string
}

export interface Bucket {
  id: string; label: string; pct: number | null; estimated: boolean
  sub: { label: string; pct: number }[]; history: [string, number][]
}

export interface ProjPoint { t: number; mid: number; lo1: number; hi1: number; lo2: number; hi2: number }

export interface Input {
  id: string; bucket: string; name: string; share: number; cost_pct: number; estimated: boolean
  chain: string[]; pass_through: number; lag_months: number; drivers: string[]
  outlook: 'up' | 'down' | 'flat'; why: string; weight: number | null
  proxy: { key: string; symbol: string; name: string; unit: string; group: string } | null
  stats: { last: number; chg_1y: number | null; range_pos: number | null; vol_ann: number | null; lo_3y: number; hi_3y: number } | null
  history: [number, number][] | null
  projection: { points: ProjPoint[]; exp_chg_6m: number | null; half_life_w: number | null; method: string } | null
  link: { corr_1y: number | null; corr_3y: number | null; beta: number | null; weeks: number } | null
  margin: { bps_per_10: number | null; ebitda_per_10: number | null; risk_pp: number | null; forecast_bps: number | null; ebitda_at_risk: number | null }
}

export interface LearnMap {
  version: number; symbol: string; code: string | null; market: 'IN' | 'US'; name: string
  sector: string | null; industry_tag: string | null; one_liner: string
  industry: { name: string; how_it_works: string }
  position: { edge: string; risk: string }
  value_chain: Stage[]
  offerings: { name: string; share: number; customer: string }[]
  pnl: { revenue: number | null; revenue_unit: string | null; opm: number | null; opm_estimated: boolean
    basis: string | null; source_url: string | null }
  buckets: Bucket[]
  inputs: Input[]
  stock: { symbol: string; history: [number, number][] | null }
  generated_by: string; generated_at: string; duration_s: number
}

export interface Step { key: string; label: string; status: 'pending' | 'running' | 'done' | 'failed' | 'skipped' }

export interface LearnJob {
  symbol: string
  status: 'running' | 'ready' | 'failed'
  progress: Step[] | null
  error: string | null
  map: LearnMap | null
}

async function auth() {
  const { data: { session } } = await supabase.auth.getSession()
  if (!session?.access_token) throw new Error('Not signed in yet. Reload and try again.')
  return { Authorization: `Bearer ${session.access_token}` }
}

function explain(err: unknown, fallback: string): Error {
  const e = err as { response?: { status?: number; data?: { detail?: string } } }
  if (e.response?.status === 429) return new Error(e.response.data?.detail?.startsWith('Too many requests') ? e.response.data.detail : 'Ten rebuilds in ten minutes is the limit. Give it a few minutes.')
  if (e.response?.status === 401) return new Error('Your session expired. Reload the page.')
  if (!e.response) return new Error('Could not reach the AlphaBoard server.')
  return new Error(e.response.data?.detail || fallback)
}

export async function startLearn(query: string, force = false): Promise<LearnJob> {
  try {
    const res = await api.post<LearnJob>('/api/learn/run', { query, force }, { headers: await auth() })
    return res.data
  } catch (err) {
    throw explain(err, 'Could not start the map.')
  }
}

export async function pollLearn(symbol: string): Promise<LearnJob> {
  try {
    const res = await api.get<LearnJob>(`/api/learn/map/${encodeURIComponent(symbol)}`, { headers: await auth() })
    return res.data
  } catch (err) {
    throw explain(err, 'Could not load the map.')
  }
}

export interface LearnListing { symbol: string; name: string | null; sector: string | null }

/** Stored maps, open to anyone; these never start a build. */
export async function loadPublicIndex(): Promise<LearnListing[]> {
  try {
    return (await api.get<LearnListing[]>('/api/learn/public')).data
  } catch (err) {
    throw explain(err, 'Could not load the companies.')
  }
}

export async function loadPublicMap(symbol: string): Promise<LearnMap> {
  try {
    return (await api.get<LearnMap>(`/api/learn/public/${encodeURIComponent(symbol)}`)).data
  } catch (err) {
    throw explain(err, 'Could not load the map.')
  }
}

// -- the loading screen for a map that is already stored ---------------------------

/** The longest a stored map waits. One that was built faster takes the time it took. */
export const REPLAY_MAX_S = 18

export const replaySeconds = (map: Pick<LearnMap, 'duration_s'>) =>
  map.duration_s > 0 ? Math.min(REPLAY_MAX_S, map.duration_s) : REPLAY_MAX_S

/** The build's steps, and the share of the time gone when each one ends. */
const REPLAY: [key: string, label: string, ends: number][] = [
  ['resolve', 'Find the listing', 0.08], ['facts', 'Read filed cost split', 0.3], ['model', 'Map the value chain', 0.78],
  ['prices', 'Pull commodity history', 0.93], ['factors', 'Compute sensitivities', 1],
]

/** The checklist as it stood `share` (0 to 1) of the way through this map's build. */
export function replaySteps(map: Pick<LearnMap, 'pnl'>, share: number): Step[] {
  let started = true
  return REPLAY.map(([key, label, ends]) => {
    const done = share >= ends
    const status = done ? (key === 'facts' && !map.pnl.source_url ? 'skipped' : 'done') : started ? 'running' : 'pending'
    started = done
    return { key, label, status }
  })
}

/** ₹ Cr and % formatting shared by the canvases. */
export const fmtPct = (v: number | null | undefined, d = 1) => (v == null ? '–' : `${v.toFixed(d)}%`)
export const fmtSigned = (v: number | null | undefined, d = 1, unit = '%') =>
  v == null ? '–' : `${v > 0 ? '+' : ''}${v.toFixed(d)}${unit}`
export const fmtCr = (v: number | null | undefined) =>
  v == null ? '–' : v >= 1e5 ? `₹${(v / 1e5).toFixed(2)} L Cr` : `₹${Math.round(v).toLocaleString('en-IN')} Cr`
