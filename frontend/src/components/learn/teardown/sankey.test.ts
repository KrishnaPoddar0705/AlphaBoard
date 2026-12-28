import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/api', () => ({ api: {} }))
vi.mock('@/lib/supabase', () => ({ supabase: {} }))
import type { LearnMap } from '@/lib/learn'
import { BAR, layout, lineage, rowsOf } from './sankey'

const map = {
  pnl: { opm: 15, revenue: 1000 }, offerings: [{ name: 'Oil', share: 70, customer: '' }, { name: 'Flour', share: 20, customer: '' }],
  buckets: [{ id: 'm', label: 'Material', pct: 80 }, { id: 'e', label: 'Employee', pct: 5 }],
  inputs: [{ id: 'a', bucket: 'm', name: 'Palm oil', cost_pct: 50, chain: ['Palm fruit'] }, { id: 'b', bucket: 'm', name: 'Packaging film and pouches', cost_pct: 30, chain: ['Crude oil'] },
    { id: 'c', bucket: 'e', name: 'Wages', cost_pct: 5, chain: ['Labour'] }],
} as unknown as LearnMap

describe('layout', () => {
  it('never draws wider than it is given, whatever the width', () => {
    for (const w of [300, 700, 960, 1300]) expect(Math.max(...layout(map, w).nodes.map((n) => n.x + n.w))).toBeLessThanOrEqual(w + 0.01)
  })
  it('keeps the revenue figure on one line', () => {
    for (const revenue of [61631, 1199000]) for (const w of [640, 700, 900, 1300]) {
      const rev = layout({ ...map, pnl: { ...map.pnl, revenue } }, w).nodes.find((n) => n.kind === 'revenue')!
      expect(rev.note!.length * 6.7).toBeLessThanOrEqual(rev.w - BAR * 2 - 12)
    }
  })
  it('gives every label a row of its own', () => {
    for (const w of [300, 700, 1300]) {
      const { nodes } = layout(map, w)
      for (let c = 0; c < 5; c++) {
        const col = nodes.filter((n) => n.col === c)
        col.slice(1).forEach((n, i) => expect(n.top).toBeGreaterThanOrEqual(col[i].top + col[i].slot))
      }
    }
  })
  it('adds what the offerings leave out, and drops outer columns as the page narrows', () => {
    expect(layout(map, 1300).nodes.filter((n) => n.kind === 'offer').map((n) => `${n.label} ${n.note}`)).toEqual(['Oil 70%', 'Flour 20%', 'Everything else 10%'])
    expect(new Set(layout(map, 700).nodes.map((n) => n.col))).toEqual(new Set([1, 2, 3, 4]))
    expect(new Set(layout(map, 340).nodes.map((n) => n.col))).toEqual(new Set([2, 3]))
  })
  it('follows a cost to its raw material and back to what is sold, not to its neighbours', () => {
    const on = lineage('i:a', layout(map, 1300).links)
    expect(on.has('r:palm fruit') && on.has('b:m') && on.has('rev') && on.has('o:0')).toBe(true)
    expect(on.has('i:b')).toBe(false)
  })
})

it('counts lines the way words wrap', () => {
  expect([rowsOf('Palm oil 50.0%', 20), rowsOf('Packaging film and pouches', 10), rowsOf('a'.repeat(25), 10)]).toEqual([1, 3, 3])
})
