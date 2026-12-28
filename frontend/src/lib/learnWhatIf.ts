import { fmtCr, type Input, type LearnMap } from './learn'

/** Shocks by input id: how far each input's price moves, in %. */
export type Shocks = Record<string, number>

/** The % of sales neither a cost bucket nor the margin accounts for. */
export const unexplained = (map: Pick<LearnMap, 'pnl' | 'buckets'>) =>
  map.pnl.opm == null ? 0 : 100 - map.pnl.opm - map.buckets.reduce((s, b) => s + Math.max(b.pct ?? 0, 0), 0)

/**
 * A lender's filed margin is after the interest it pays, which the expense split leaves out, so
 * a large gap is what marks one. Sector names do not: some are blank, and "Finance" also holds
 * holding companies and rating agencies that have ordinary margins.
 */
export const isLender = (map: Pick<LearnMap, 'pnl' | 'buckets'>) => unexplained(map) > 8

export const isTracked = (i: Input) => !!i.proxy && !!i.stats

/** What a set of price moves does to the operating margin, in points: cost share x move x the part not passed on. */
export const marginMove = (inputs: Input[], shocks: Shocks) =>
  inputs.reduce((s, i) => s - ((shocks[i.id] ?? 0) / 100) * i.cost_pct * (1 - i.pass_through), 0)

/** The same move as a % of EBITDA; null when there is no profit to measure it against. */
export const ebitdaMove = (opm: number, points: number) => (opm > 0 ? (points / opm) * 100 : null)

export interface WhatIf {
  id: string
  cause: string          // "the cost of palm oil rises 10%"
  metric: string         // "EBITDA"
  effect: string         // "falls 62%"
  note: string
  good: boolean
  shocks: Shocks
  playable: boolean      // every input in it has a slider in Fig 3
}

const num = (v: number) => { const a = Math.abs(v); return a >= 10 ? a.toFixed(0) : a.toFixed(1) }
const pct = (v: number) => `${v < 0 ? '−' : ''}${Math.abs(v).toFixed(1)}%`
/** "Palm oil" reads "palm oil" mid-sentence; "PET resin" stays as it is. */
export const midSentence = (s: string) => (/^[A-Z][a-z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s)

/**
 * The cards above the flowchart: "If <this> happens, <metric> <moves by this much>". Up to
 * four, each on a different question: profit, margin, revenue, and where prices are heading.
 */
export function whatIfs(map: LearnMap, step = 10): WhatIf[] {
  const opm = map.pnl.opm
  if (opm == null) return []
  const lender = isLender(map)
  const hit = (i: Input) => i.cost_pct * (1 - i.pass_through)
  const tracked = map.inputs.filter(isTracked)
  // Costs with a traded price come first; the rest only fill in, so a company that passes every
  // traded cost on still gets a card.
  const byHit = (xs: Input[]) => xs.filter((i) => (step / 100) * hit(i) >= 0.05).sort((a, b) => hit(b) - hit(a))
  const ranked = [...byHit(tracked), ...byHit(map.inputs.filter((i) => !isTracked(i)))]
  const out: Omit<WhatIf, 'playable'>[] = []

  const profitCard = (id: string, cause: string, shocks: Shocks, note: string) => {
    const pts = marginMove(map.inputs, shocks)
    const e = lender ? null : ebitdaMove(opm, pts)
    if (Math.abs(pts) < 0.05) return
    const good = pts > 0
    if (e == null) { marginCard(id, cause, shocks, note); return }
    const rupees = map.pnl.revenue ? `About ${fmtCr(Math.abs(map.pnl.revenue * pts) / 100)} a year. ` : ''
    out.push({ id, cause, metric: 'EBITDA', effect: e <= -100 ? 'is wiped out' : `${good ? 'rises' : 'falls'} ${num(e)}%`,
      note: rupees + note, good, shocks })
  }
  const marginCard = (id: string, cause: string, shocks: Shocks, note: string) => {
    const pts = marginMove(map.inputs, shocks)
    if (Math.abs(pts) < 0.05) return
    out.push({ id, cause, metric: lender ? 'financing margin' : 'operating margin', effect: `${pts > 0 ? 'rises' : 'falls'} to ${pct(opm + pts)}`,
      note: `From ${pct(opm)} today. ${note}`, good: pts > 0, shocks })
  }
  const costlier = (i: Input) => (/ costs?$/i.test(i.name)
    ? `${midSentence(i.name).replace(/ costs?$/i, ' costs')} rise ${step}%`
    : `the cost of ${midSentence(i.name)} rises ${step}%`)
  const absorbs = (i: Input) => `It absorbs ${Math.round((1 - i.pass_through) * 100)}% of the rise.`

  if (ranked[0]) profitCard('profit', costlier(ranked[0]), { [ranked[0].id]: step }, absorbs(ranked[0]))
  if (ranked[1]) marginCard('margin', costlier(ranked[1]), { [ranked[1].id]: step }, absorbs(ranked[1]))

  // The part passed on is a price rise: revenue at the same volumes.
  const lift = (i: Input) => (step / 100) * i.cost_pct * i.pass_through
  const passed = map.inputs.filter((i) => i.cost_pct > 0).sort((a, b) => lift(b) - lift(a))
  // A cost the cards above have not used, unless it moves revenue far less than the largest does.
  const p = passed.find((i) => i !== ranked[0] && i !== ranked[1] && lift(i) >= lift(passed[0]) / 2) ?? passed[0]
  if (p && !lender && lift(p) >= 0.1) {
    out.push({ id: 'revenue', cause: costlier(p), metric: 'revenue', effect: `rises ${num(lift(p))}%`,
      note: `${Math.round(p.pass_through * 100)}% is passed on in prices, if volumes hold.`, good: true, shocks: { [p.id]: step } })
  }

  const drift = Object.fromEntries(tracked.filter((i) => i.projection?.exp_chg_6m != null).map((i) => [i.id, Math.round(i.projection!.exp_chg_6m!)]))
  if (Object.keys(drift).length > 1) profitCard('baseline', 'input prices drift towards their 3-year average for six months', drift, 'The 6m baseline in Fig 3.')
  const sliders = new Set(tracked.map((i) => i.id))
  return out.map((w) => ({ ...w, playable: Object.keys(w.shocks).every((id) => sliders.has(id)) }))
}
