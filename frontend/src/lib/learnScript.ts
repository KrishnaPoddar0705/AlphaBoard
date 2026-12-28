import { fmtCr, fmtPct, type LearnMap, type Stage, type Step } from './learn'
import { isTracked } from './learnWhatIf'

/** One thing the loading screen types out, and the share of the wait it has. */
export interface Beat { from: number; to: number; tag: string; text: string }

/** The four things the page is about to show, each opened by the step that prepares it. */
export const CHAPTERS = [
  { from: 0, title: 'First, the company', sub: 'what it does and what it earns' },
  { from: 0.24, title: 'Its supply chain, stage by stage', sub: 'from raw material to the end customer' },
  { from: 0.84, title: 'Every cost, back to its raw material', sub: 'matched to prices that trade' },
  { from: 0.95, title: 'What would move its profit', sub: 'if this happens, that follows' },
]
export const chapterAt = (share: number) => CHAPTERS.reduce((at, c, i) => (share >= c.from ? i : at), 0)

/** Stations land during the value-chain step; this is how many have started by `share`. */
export const CHAIN = { from: 0.24, to: 0.84 }
export function stationsAt(share: number, count: number): number {
  if (share < CHAIN.from) return 0
  return Math.min(count, Math.floor(((share - CHAIN.from) / (CHAIN.to - CHAIN.from)) * count) + 1)
}

const list = (xs: string[], n = 3) => xs.slice(0, n).join(', ')
const stop = (s: string) => (/[.!?]$/.test(s) ? s : `${s}.`)

/** What to type for a finished map: its own facts, in the order the page shows them. */
export function script(map: LearnMap): Beat[] {
  const { pnl } = map
  const buckets = map.buckets.filter((b) => (b.pct ?? 0) > 0)
  const tracked = map.inputs.filter(isTracked)
  const beats: Beat[] = [
    { from: 0, to: 0.04, tag: 'Listing', text: [map.symbol, map.sector].filter(Boolean).join(' · ') },
    { from: 0.04, to: 0.12, tag: 'What it does', text: stop(map.one_liner) },
    { from: 0.12, to: 0.17, tag: 'Accounts', text: `Revenue ${fmtCr(pnl.revenue)}, operating margin ${fmtPct(pnl.opm)}.` },
    { from: 0.17, to: 0.24, tag: 'Each ₹100 of sales', text: buckets.length ? `${buckets.map((b) => `₹${Math.round(b.pct!)} ${b.label.toLowerCase()}`).join(', ')}.` : 'Cost split not filed, so it is estimated.' },
  ]
  const n = map.value_chain.length, w = (CHAIN.to - CHAIN.from) / Math.max(n, 1)
  map.value_chain.forEach((s, i) => beats.push({
    from: CHAIN.from + i * w, to: CHAIN.from + (i + 1) * w, tag: s.label,
    text: stop(s.does) + (s.players.length ? ` ${list(s.players)}.` : ''),
  }))
  beats.push(
    { from: CHAIN.to, to: 0.95, tag: 'Traded prices', text: tracked.length
      ? `${tracked.length} of ${map.inputs.length} costs follow a market price: ${list([...new Set(tracked.map((i) => i.proxy!.name))], 4)}.`
      : 'None of its costs follow a traded price. Wages and pricing power decide its margin.' },
    { from: 0.95, to: 1, tag: 'Sensitivities', text: 'What a 10% move in each does to margin and EBITDA.' },
  )
  return beats
}

/** A first build has no facts to type yet, so it says what is being read. */
const LIVE: Record<string, string> = {
  resolve: 'Finding the exchange listing.', facts: 'Reading the filed accounts and how costs split.',
  model: 'Working out who supplies it and who buys from it.', prices: 'Matching its costs to prices that trade.',
  factors: 'Working out what a 10% move in each does to the margin.',
}
export const liveBeat = (steps: Step[]): Beat => {
  const s = steps.find((x) => x.status === 'running') ?? steps[steps.length - 1]
  return { from: 0, to: 1, tag: s?.label ?? 'Starting', text: LIVE[s?.key ?? ''] ?? 'Starting.' }
}
/** How far a live build is, from its steps: the start of the running one. */
const STARTS: Record<string, number> = { resolve: 0, facts: 0.08, model: 0.24, prices: 0.84, factors: 0.95 }
export const liveShare = (steps: Step[]) => STARTS[steps.find((s) => s.status === 'running')?.key ?? ''] ?? 0
/** Where the step that starts at `from` ends. */
export const stepEnd = (from: number) => Math.min(1, ...Object.values(STARTS).filter((s) => s > from))

/** Before a build has worked out the real chain, the shape every chain has. */
export const ANY_CHAIN: Stage[] = ([
  ['source', 'Raw material'], ['process', 'Processing'], ['company', 'The company'], ['channel', 'Distribution'], ['customer', 'Customers'],
] as const).map(([kind, label]) => ({ id: kind, kind, label, does: '', players: [], margin: 'moderate', flow_out: '' }))
