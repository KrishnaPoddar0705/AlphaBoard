/**
 * Layout for Act 2: revenue split into cost buckets, buckets into inputs, inputs traced
 * back to the most basic raw material at the root of each input's chain.
 *
 * Every height is a true share of sales: a 15%-of-sales input is 15% of the column.
 * Pure: the map in, rectangles and ribbon paths out.
 */
import type { Input, LearnMap } from '@/lib/learn'

export const SK = { w: 1200, h: 600, top: 34, bottom: 18, node: 14, gap: 7 }
const COLS = [30, 330, 650, 980]

export type NodeKind = 'revenue' | 'bucket' | 'profit' | 'input' | 'root'
export interface SNode {
  id: string; col: number; kind: NodeKind; label: string; value: number
  x: number; y: number; h: number; group?: string; estimated?: boolean; input?: Input
}
export interface SLink { id: string; from: string; to: string; value: number; d: string; w: number; group?: string }

export const GROUP_INK: Record<string, string> = {
  energy: '#D9481C', metals: '#3E63DD', agri: '#2F8F5B', fx: '#8A4FBF', rates: '#8A4FBF', none: '#9A9384',
}

// Nodes are positioned after the columns are known; they start at the origin.
const at0 = { x: 0, y: 0, h: 0 }
const rootKey = (s: string) => s.trim().toLowerCase().replace(/s$/, '')

export function layout(map: LearnMap): { nodes: SNode[]; links: SLink[] } {
  const opm = Math.max(map.pnl.opm ?? 0, 0)
  const buckets = map.buckets.filter((b) => (b.pct ?? 0) > 0)
  const nodes: SNode[] = []
  const links: Omit<SLink, 'd' | 'w'>[] = []

  // Column 0: revenue. Column 1: buckets + operating profit (+ whatever the filing leaves).
  const used = buckets.reduce((s, b) => s + (b.pct ?? 0), 0) + opm
  const total = Math.max(100, used)
  nodes.push({ ...at0, id: 'rev', col: 0, kind: 'revenue', label: 'Revenue', value: total })
  for (const b of buckets) {
    nodes.push({ ...at0, id: `b:${b.id}`, col: 1, kind: 'bucket', label: b.label, value: b.pct ?? 0, estimated: b.estimated })
    links.push({ id: `rev>${b.id}`, from: 'rev', to: `b:${b.id}`, value: b.pct ?? 0 })
  }
  if (opm > 0) {
    nodes.push({ ...at0, id: 'profit', col: 1, kind: 'profit', label: 'Operating profit', value: opm, estimated: map.pnl.opm_estimated })
    links.push({ id: 'rev>profit', from: 'rev', to: 'profit', value: opm })
  }

  // Column 2: inputs, grouped under their bucket. Column 3: roots, merged by name.
  const roots = new Map<string, SNode>()
  for (const b of buckets) {
    for (const i of map.inputs.filter((x) => x.bucket === b.id && x.cost_pct > 0)) {
      const group = i.proxy?.group ?? 'none'
      nodes.push({ ...at0, id: `i:${i.id}`, col: 2, kind: 'input', label: i.name, value: i.cost_pct, group, estimated: true, input: i })
      links.push({ id: `${b.id}>${i.id}`, from: `b:${b.id}`, to: `i:${i.id}`, value: i.cost_pct, group })
      const name = i.chain[0] || i.name
      const key = rootKey(name)
      const r: SNode = roots.get(key) ?? { ...at0, id: `r:${key}`, col: 3, kind: 'root', label: name, value: 0, group }
      r.value += i.cost_pct
      if (group !== 'none') r.group = group
      roots.set(key, r)
      links.push({ id: `${i.id}>${key}`, from: `i:${i.id}`, to: r.id, value: i.cost_pct, group })
    }
  }
  nodes.push(...[...roots.values()].sort((a, b) => b.value - a.value))

  // Stack each column top-down; one scale for the whole figure so widths compare.
  const perCol = [0, 1, 2, 3].map((c) => nodes.filter((n) => n.col === c))
  const tallest = Math.max(...perCol.map((ns) => ns.length))
  const k = (SK.h - SK.top - SK.bottom - (tallest - 1) * SK.gap - tallest * 4) / total
  perCol.forEach((ns, c) => {
    // A tiny input still gets a row tall enough for its label; its bar stays true to scale.
    const slot = (n: SNode) => Math.max(n.value * k, n.col >= 2 ? 13 : 1.5)
    const span = ns.reduce((s, n) => s + slot(n), 0) + (ns.length - 1) * SK.gap
    let y = SK.top + Math.max(0, (SK.h - SK.top - SK.bottom - span) / 2)
    for (const n of ns) {
      n.x = COLS[c]; n.y = y; n.h = Math.max(n.value * k, 1.5)
      y += slot(n) + SK.gap
    }
  })

  // Ribbons leave and enter each node stacked in link order.
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const outAt = new Map<string, number>(), inAt = new Map<string, number>()
  const out: SLink[] = links.map((l) => {
    const a = byId.get(l.from)!, b = byId.get(l.to)!
    const w = Math.max(l.value * k, 1)
    const y0 = a.y + (outAt.get(a.id) ?? 0) + w / 2
    const y1 = b.y + (inAt.get(b.id) ?? 0) + w / 2
    outAt.set(a.id, (outAt.get(a.id) ?? 0) + w)
    inAt.set(b.id, (inAt.get(b.id) ?? 0) + w)
    const x0 = a.x + SK.node, x1 = b.x, mx = (x0 + x1) / 2
    return { ...l, w, d: `M${x0} ${y0.toFixed(1)}C${mx} ${y0.toFixed(1)} ${mx} ${y1.toFixed(1)} ${x1} ${y1.toFixed(1)}` }
  })
  return { nodes, links: out }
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
