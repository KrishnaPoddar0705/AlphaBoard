import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/api', () => ({ api: {} }))
vi.mock('@/lib/supabase', () => ({ supabase: {} }))
import type { LearnMap, Step } from './learn'
import { CHAIN, chapterAt, liveBeat, liveShare, script, stationsAt, stepEnd } from './learnScript'

const map = {
  symbol: 'AWL.NS', sector: 'Food', one_liner: 'Sells edible oil', pnl: { revenue: 82318, opm: 2.9 },
  buckets: [{ id: 'm', label: 'Material Cost', pct: 90 }], inputs: [],
  value_chain: [{ label: 'Farming', does: 'Grows seed', players: ['A', 'B'] }, { label: 'Refining', does: 'Refines oil.', players: [] }],
} as unknown as LearnMap

describe('the loading screen', () => {
  it('leaves no gap between lines, from start to end', () => {
    const beats = script(map)
    expect(beats[0].from).toBe(0)
    expect(beats[beats.length - 1].to).toBe(1)
    beats.slice(1).forEach((b, i) => expect(b.from).toBeCloseTo(beats[i].to))
  })
  it('types the company\'s own facts', () => {
    const text = script(map).map((b) => b.text)
    expect(text).toContain('Revenue ₹82,318 Cr, operating margin 2.9%.')
    expect(text).toContain('Grows seed. A, B.')
  })
  it('puts one station up at a time and has them all standing when the chapter ends', () => {
    expect([0, CHAIN.from, 0.5, CHAIN.to, 1].map((s) => stationsAt(s, 6))).toEqual([0, 1, 3, 6, 6])
    expect([0, 0.3, 0.85, 0.95].map(chapterAt)).toEqual([0, 1, 2, 3])
  })
  it('follows the running step when the build is real', () => {
    const steps = [{ key: 'facts', label: 'Read', status: 'done' }, { key: 'model', label: 'Map', status: 'running' }] as Step[]
    expect(liveShare(steps)).toBe(0.24)
    expect(stepEnd(0.24)).toBe(0.84)
    expect(liveBeat(steps).tag).toBe('Map')
  })
})
