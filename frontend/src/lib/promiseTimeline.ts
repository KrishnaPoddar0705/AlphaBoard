import { STATUS, type PromiseRow, type Status } from '@/lib/forecast'

/**
 * Turns a flat list of promises into themes and lines for the timeline. Only arranges what
 * the report already says: no verdict is made or changed here.
 */

// -- colour: five outcomes, checked for colour-blind readers; the rest are neutral ------------
export const FILL: Record<Status, string> = {
  delivered: '#2E8055', partly: '#C4820A', missed: '#A3270F', walked_back: '#DD6C97', on_track: '#3A6FB0',
  off_track: '#C4820A', open: '#8F8775', replaced: '#6F6A60', no_proof: '#B9B09C',
}

// -- themes ------------------------------------------------------------------------------------
export const THEMES = ['Growth and sales', 'Margins and costs', 'Plants and capacity', 'Products and launches', 'Stores and markets', 'Cash, debt and capex', 'Deals and approvals', 'Sustainability and people', 'Other commitments'] as const
export type Theme = (typeof THEMES)[number]

const BY_METRIC: Record<string, Theme> = {
  revenue_growth: 'Growth and sales', revenue_level: 'Growth and sales', volume_growth: 'Growth and sales', order_book: 'Growth and sales',
  ebitda_margin: 'Margins and costs', ebitda_growth: 'Margins and costs', ebitda_level: 'Margins and costs', profit_growth: 'Margins and costs', profit_level: 'Margins and costs',
  capacity: 'Plants and capacity', capex: 'Cash, debt and capex', debt: 'Cash, debt and capex', working_capital: 'Cash, debt and capex',
  network: 'Stores and markets', mix: 'Stores and markets',
}
/** Project milestones and "other" targets say what they are about only in words. First match wins. */
const BY_WORDS: [RegExp, Theme][] = [
  [/\b(emissions?|carbon|water|sustainab\w*|esg|brsr|csr|training|technicians?|psychologist|emotional|women|ceo)\b/, 'Sustainability and people'],
  [/\b(revenue|run-?rate)\b(?!.*\b(share|mix)\b)/, 'Growth and sales'],
  [/\b(cash(?! market)|debt|capex|borrowings?|repayments?|fund ?raise|dividends?|working capital|receivables|inventory)\b/, 'Cash, debt and capex'],
  [/\b(margins?|ebitda|profit\w*|break-?even|costs?|expenses?|opex|warranty|savings?|spends?|spending|advertising)\b/, 'Margins and costs'],
  [/\b(acqui\w*|divest\w*|demerger|merger|consolidation|jv|joint venture|partnership|deal|agreement|contracts?|approvals?|redemption|pli)\b/, 'Deals and approvals'],
  [/\b(stores?|dealers?\w*|outlets?|showrooms?|network|exports?|market share|distribution|branch(es)?|touch ?points?)\b/, 'Stores and markets'],
  [/\b(plants?|\w*factory|facility|capacity|commission\w*|production|greenfield|brownfield|installation|construction|yields?|lines?|land|building)\b/, 'Plants and capacity'],
  [/\b(launch\w*|unveil\w*|availab\w*|portfolio|pilots?|deliver\w*|roll-?outs?|products?|models?|introduc\w*|variants?|platform|certification|transition|integration|r&d|prototype|trials?)\b/, 'Products and launches'],
  [/\b(revenue|sales|orders?|volumes?|growth|bookings?|guidance)\b/, 'Growth and sales'],
]

/** The name of the thing is trusted before the sentence about it. */
export function themeOf(p: PromiseRow): Theme {
  if (p.metric && BY_METRIC[p.metric]) return BY_METRIC[p.metric]
  for (const text of [p.thing, p.summary]) {
    const hit = text && BY_WORDS.find(([re]) => re.test(text.toLowerCase()))
    if (hit) return hit[1]
  }
  return 'Other commitments'
}

// -- one promise on the time axis --------------------------------------------------------------
const FINAL: Status[] = ['delivered', 'partly', 'missed', 'walked_back', 'replaced', 'no_proof']
export const isFinal = (s: Status) => FINAL.includes(s)

/** The quarter a promise's bar ends: where it was settled, else its deadline. */
export function endOf(p: PromiseRow): number {
  const s = p.verdict.status
  if (!isFinal(s) || s === 'no_proof') return p.due
  if (p.verdict.resolved_q != null) return Math.max(p.verdict.resolved_q, p.q)
  let end = p.changes.find((c) => c.kind === 'replaced')?.q ?? p.due
  for (let i = p.timeline.length - 1; i >= 0 && p.timeline[i].status === s; i--) end = p.timeline[i].q
  return Math.max(end, p.q)
}

export type EventKind = 'said' | 'repeated' | 'revised' | 'update' | 'end'
export interface TimelineEvent { q: number; kind: EventKind; text: string; status?: Status }
const CHANGED = { pushed: 'Date pushed', cut: 'Target cut', replaced: 'Plan changed' } as const

/** Everything that happened to a promise, in order: said, repeated, revised, progress, outcome. */
export function eventsOf(p: PromiseRow): TimelineEvent[] {
  const end = endOf(p), out: TimelineEvent[] = [{ q: p.q, kind: 'said', text: `Said${p.target ? `: ${p.target}` : ''}, due ${p.due_label}` }]
  const revised = new Set(p.changes.map((c) => c.q))
  for (const q of new Set(p.mentions.map((m) => m.q))) if (q > p.q && !revised.has(q)) out.push({ q, kind: 'repeated', text: 'Repeated' })
  for (const c of p.changes) out.push({ q: c.q, kind: 'revised', text: `${CHANGED[c.kind]} from ${c.from} to ${c.to}` })
  let was: Status = 'open'
  for (const t of p.timeline) {
    if (t.q < end && t.status !== was && (t.status === 'on_track' || t.status === 'off_track' || (t.status === 'open' && was !== 'open')))
      out.push({ q: t.q, kind: 'update', status: t.status, text: t.status === 'open' ? 'Back to open' : STATUS[t.status].label })
    was = t.status
  }
  const s = p.verdict.status
  if (isFinal(s)) out.push({ q: end, kind: 'end', status: s, text: STATUS[s].label })
  const rank: Record<EventKind, number> = { said: 0, repeated: 1, update: 2, revised: 3, end: 4 }
  return out.sort((a, b) => a.q - b.q || rank[a.kind] - rank[b.kind])
}

/** What the chart can be narrowed to: an outcome, or any promise management later changed. */
export type Pick = Status | 'revised'
export const picks = (p: PromiseRow, f: Pick | null) => f === null || (f === 'revised' ? p.changes.length > 0 : p.verdict.status === f)

// -- lines and themes --------------------------------------------------------------------------
export interface Line { key: string; label: string; rows: PromiseRow[][]; promises: PromiseRow[] }
export interface ThemeGroup { theme: Theme; lines: Line[]; promises: PromiseRow[]; kept: number; settled: number }

const plain = (s: string) => s.toLowerCase().replace(/\s+-\s+.*$/, '').replace(/[^\p{L}\p{N}%&.+-]+/gu, ' ').trim()

/** "bess container launch" -> "BESS container launch": capitals as the report itself writes them. */
function heading(name: string, ps: PromiseRow[]): string {
  const seen = new Map<string, string>()
  const word = /[\p{L}\p{N}][\p{L}\p{N}&+.-]*[\p{L}\p{N}+]|[\p{L}\p{N}]/gu
  for (const p of ps) {
    // Names keep their capital mid-sentence; elsewhere only words with capitals inside are names.
    for (const w of (p.summary.match(word) ?? []).slice(1)) if (/^\p{Lu}/u.test(w)) seen.set(w.toLowerCase(), w)
    for (const w of `${p.scope} ${p.quote}`.match(word) ?? []) if (/\p{Lu}.*[\p{Lu}\p{N}]|\p{N}.*\p{Lu}/u.test(w)) seen.set(w.toLowerCase(), w)
  }
  const out = name.split(' ').map((w) => seen.get(w) ?? w).join(' ')
  return out.charAt(0).toUpperCase() + out.slice(1)
}

/** Bars that would touch go on separate rows of the same line. */
export function stack(ps: PromiseRow[]): PromiseRow[][] {
  const rows: PromiseRow[][] = []
  for (const p of [...ps].sort((a, b) => a.q - b.q || endOf(a) - endOf(b))) {
    const free = rows.find((r) => endOf(r[r.length - 1]) < p.q)
    if (free) free.push(p)
    else rows.push([p])
  }
  return rows
}

/** Themes in a fixed order, each with one line per subject; the lines with most history first. */
export function groupPromises(ps: PromiseRow[]): ThemeGroup[] {
  const lines = new Map<string, PromiseRow[]>()
  for (const p of ps) {
    // Company-wide filed measures are one subject whatever the call named them.
    const name = p.check === 'filed' || !p.thing ? `${p.metric_label}${p.scope === 'company' ? '' : ` ${p.scope}`}` : p.thing
    const key = plain(name)
    lines.set(key, [...(lines.get(key) ?? []), p])
  }
  const groups = new Map<Theme, Line[]>()
  for (const [key, list] of lines) {
    const theme = themeOf(list[0])
    groups.set(theme, [...(groups.get(theme) ?? []), { key, label: heading(key, list), rows: stack(list), promises: list }])
  }
  const history = (l: Line) => l.promises.reduce((n, p) => n + eventsOf(p).length + 2 * p.changes.length, 0)
  const last = (l: Line) => Math.max(...l.promises.map((p) => p.q))
  return THEMES.filter((t) => groups.has(t)).map((theme) => {
    const found = groups.get(theme)!.sort((a, b) => history(b) - history(a) || last(b) - last(a) || a.key.localeCompare(b.key))
    const all = found.flatMap((l) => l.promises)
    const count = (...s: Status[]) => all.filter((p) => s.includes(p.verdict.status)).length
    return { theme, lines: found, promises: all, kept: count('delivered', 'partly'), settled: count('delivered', 'partly', 'missed', 'walked_back') }
  })
}

// -- the axis ----------------------------------------------------------------------------------
const AHEAD = 6
export interface Axis { first: number; last: number; latest: number; quarters: number[]; at: (q: number) => number; now: number }

/** Quarter columns from the first promise to the last deadline, at most six quarters ahead. */
export function axisOf(ps: PromiseRow[], latest: number): Axis {
  const first = Math.min(latest, ...ps.map((p) => p.q))
  const last = Math.min(Math.max(latest + 1, ...ps.map((p) => p.due)), latest + AHEAD)
  const quarters = Array.from({ length: last - first + 1 }, (_, i) => first + i), n = quarters.length
  return { first, last, latest, quarters, at: (q) => ((Math.min(q, last + 0.5) - first + 0.5) / n) * 100, now: ((latest - first + 1) / n) * 100 }
}
