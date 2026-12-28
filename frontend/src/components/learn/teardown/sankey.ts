/**
 * Layout for Fig 2: what the company sells makes its revenue, revenue splits into filed cost
 * buckets and profit, buckets into the inputs it buys, and each input goes back to the raw
 * material at the root of its chain.
 *
 * Drawn at the container's own width in real pixels, so it never scrolls and text never
 * shrinks. A node is [bar | label | bar] on a tinted ground that joins the ribbons on
 * either side of it. Bar heights are true shares of sales; a small one gets a taller row, not a taller bar.
 * Pure: the map and a width in, boxes and ribbon paths out.
 */
import { fmtCr, fmtPct, type Input, type LearnMap } from '@/lib/learn'
import { isLender, unexplained } from '@/lib/learnWhatIf'

export const BAR = 6
const GAP = 6, LINE = 14, CHAR = 6.7, BASE_H = 470
/** Offerings, revenue, buckets, inputs, roots: each node's share of the width. Ribbons get the rest. */
const WIDE = [0.17, 0.11, 0.15, 0.2, 0.15], MID = [0, 0.155, 0.2, 0.28, 0.2], NARROW = [0, 0, 0.38, 0.5, 0]
const sharesFor = (width: number) => (width >= 900 ? WIDE : width >= 640 ? MID : NARROW)

export type NodeKind = 'offer' | 'revenue' | 'bucket' | 'profit' | 'rest' | 'input' | 'root'
export interface SNode {
  id: string; col: number; kind: NodeKind; label: string; value: number
  note?: string                 // shown in place of the value, when that is not a share of sales
  x: number; w: number
  top: number; slot: number     // the row the label sits in
  y: number; h: number          // the bar, centred in its row
  group?: string; estimated?: boolean; input?: Input
}
export interface SLink { id: string; from: string; to: string; value: number; d: string; w: number; group?: string }
export interface Sankey { nodes: SNode[]; links: SLink[]; height: number; cols: { x: number; w: number }[] }

export const GROUP_INK: Record<string, string> = {
  energy: '#D9481C', metals: '#3E63DD', agri: '#2F8F5B', fx: '#8A4FBF', rates: '#8A4FBF', none: '#9A9384',
}

const at0 = { x: 0, w: 0, top: 0, slot: 0, y: 0, h: 0 }
const rootKey = (s: string) => s.trim().toLowerCase().replace(/s$/, '')

/** Lines a label takes when wrapped at whole words, as the browser will wrap it. */
export function rowsOf(text: string, chars: number): number {
  let rows = 1, at = 0
  for (const w of text.split(' ')) {
    if (at && at + 1 + w.length > chars) { rows++; at = 0 }
    rows += Math.max(0, Math.ceil(w.length / Math.max(chars, 1)) - 1)      // a word longer than the line breaks
    at += (at ? 1 : 0) + w.length
  }
  return rows
}

export function layout(map: LearnMap, width: number): Sankey {
  const opm = map.pnl.opm ?? 0
  const buckets = map.buckets.filter((b) => (b.pct ?? 0) > 0)
  const nodes: SNode[] = []
  const links: Omit<SLink, 'd' | 'w'>[] = []

  // What the filing's buckets and margin leave over. For a lender that is the interest it pays:
  // Screener's financing margin is after interest, but its expense split does not list it.
  const spent = buckets.reduce((s, b) => s + (b.pct ?? 0), 0)
  const rest = unexplained(map)
  const showRest = rest > 3
  const total = Math.max(100, spent + Math.max(opm, 0) + (showRest ? rest : 0))

  const sold = map.offerings.filter((o) => o.share > 0).map((o) => ({ label: o.name, share: o.share }))
  const named = sold.reduce((s, o) => s + o.share, 0)
  if (sold.length && named < 97) sold.push({ label: 'Everything else', share: 100 - named })
  const all = Math.max(100, named)
  sold.forEach((o, i) => {
    const value = (o.share / all) * total
    nodes.push({ ...at0, id: `o:${i}`, col: 0, kind: 'offer', label: o.label, value, note: fmtPct(o.share, 0), estimated: true })
    links.push({ id: `o:${i}>rev`, from: `o:${i}`, to: 'rev', value })
  })
  nodes.push({ ...at0, id: 'rev', col: 1, kind: 'revenue', label: 'Revenue', value: total, note: map.pnl.revenue ? fmtCr(map.pnl.revenue).replace(/ /g, '\u00a0') : '100%' })
  const side = (id: string, kind: NodeKind, label: string, value: number, estimated = false) => {
    nodes.push({ ...at0, id, col: 2, kind, label, value, estimated })
    links.push({ id: `rev>${id}`, from: 'rev', to: id, value })
  }
  for (const b of buckets) side(`b:${b.id}`, 'bucket', b.label, b.pct ?? 0, b.estimated)
  if (showRest) side('rest', 'rest', isLender(map) ? 'Interest and other, not itemised' : 'Not itemised in the filing', rest)
  if (opm > 0) side('profit', 'profit', 'Operating profit', opm, map.pnl.opm_estimated)

  const roots = new Map<string, SNode>()
  for (const b of buckets) {
    for (const i of map.inputs.filter((x) => x.bucket === b.id && x.cost_pct > 0)) {
      const group = i.proxy?.group ?? 'none'
      nodes.push({ ...at0, id: `i:${i.id}`, col: 3, kind: 'input', label: i.name, value: i.cost_pct, group, estimated: true, input: i })
      links.push({ id: `${b.id}>${i.id}`, from: `b:${b.id}`, to: `i:${i.id}`, value: i.cost_pct, group })
      const name = i.chain[0] || i.name
      const key = rootKey(name)
      const r: SNode = roots.get(key) ?? { ...at0, id: `r:${key}`, col: 4, kind: 'root', label: name, value: 0, group }
      r.value += i.cost_pct
      if (group !== 'none') r.group = group
      roots.set(key, r)
      links.push({ id: `${i.id}>${key}`, from: `i:${i.id}`, to: r.id, value: i.cost_pct, group })
    }
  }
  // Roots follow the order of the inputs above them, so ribbons cross as little as possible.
  nodes.push(...roots.values())

  const share = sharesFor(width)
  const live = share.filter((s) => s > 0).length
  const run = (width * (1 - share.reduce((a, b) => a + b, 0))) / Math.max(live - 1, 1)
  let x = 0
  const cols = share.map((s) => { const c = { x, w: s * width }; if (s > 0) x += c.w + run; return c })

  const shown = nodes.filter((n) => cols[n.col].w > 0)
  const perCol = cols.map((_, c) => shown.filter((n) => n.col === c))
  const most = Math.max(...perCol.map((ns) => ns.length))
  const k = (BASE_H - (most - 1) * GAP) / total
  const rowFor = (n: SNode) => {
    const chars = Math.floor((cols[n.col].w - BAR * 2 - 12) / CHAR)
    return Math.max(n.value * k, rowsOf(`${n.label} ${n.note ?? fmtPct(n.value)}`, chars) * LINE + 3)
  }
  const span = (ns: SNode[]) => ns.reduce((s, n) => s + rowFor(n), 0) + Math.max(ns.length - 1, 0) * GAP
  const height = Math.max(...perCol.map(span))
  perCol.forEach((ns, c) => {
    let y = (height - span(ns)) / 2
    for (const n of ns) {
      n.x = cols[c].x; n.w = cols[c].w; n.top = y; n.slot = rowFor(n)
      n.h = Math.max(n.value * k, 1.5); n.y = y + (n.slot - n.h) / 2
      y += n.slot + GAP
    }
  })

  // Ribbons leave and enter each bar stacked in link order.
  const byId = new Map(shown.map((n) => [n.id, n]))
  const outAt = new Map<string, number>(), inAt = new Map<string, number>()
  const out = links.flatMap((l): SLink[] => {
    const a = byId.get(l.from), b = byId.get(l.to)
    if (!a || !b) return []
    const w = Math.max(l.value * k, 1)
    const y0 = a.y + (outAt.get(a.id) ?? 0) + w / 2, y1 = b.y + (inAt.get(b.id) ?? 0) + w / 2
    outAt.set(a.id, (outAt.get(a.id) ?? 0) + w)
    inAt.set(b.id, (inAt.get(b.id) ?? 0) + w)
    // A filled shape, not a thick stroke: a stroke wider than its run is long flares at the ends.
    const x0 = (a.x + a.w).toFixed(1), x1 = b.x.toFixed(1), mx = ((a.x + a.w + b.x) / 2).toFixed(1)
    const at = (y: number, side: number) => (y + (side * w) / 2).toFixed(1)
    const d = `M${x0} ${at(y0, -1)}C${mx} ${at(y0, -1)} ${mx} ${at(y1, -1)} ${x1} ${at(y1, -1)}`
      + `L${x1} ${at(y1, 1)}C${mx} ${at(y1, 1)} ${mx} ${at(y0, 1)} ${x0} ${at(y0, 1)}Z`
    return [{ ...l, w, d }]
  })
  return { nodes: shown, links: out, height, cols }
}

/** Every node and link upstream and downstream of `id`: what the isolate highlights. */
export function lineage(id: string, links: SLink[]): Set<string> {
  const keep = new Set<string>([id])
  const walk = (dir: 'up' | 'down', at: string) => {
    for (const l of links) {
      const [here, there] = dir === 'down' ? [l.from, l.to] : [l.to, l.from]
      if (here === at && !keep.has(l.id)) { keep.add(l.id); keep.add(there); walk(dir, there) }
    }
  }
  walk('down', id); walk('up', id)
  return keep
}
