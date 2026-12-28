import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/api', () => ({ api: {} }))
vi.mock('@/lib/supabase', () => ({ supabase: {} }))
import type { Input, LearnMap } from './learn'
import { ebitdaMove, isLender, marginMove, whatIfs } from './learnWhatIf'

const input = (id: string, name: string, cost_pct: number, pass_through: number, tracked = true) => ({
  id, name, cost_pct, pass_through, bucket: 'm', chain: [name], projection: { exp_chg_6m: -10 },
  proxy: tracked ? { name, group: 'agri' } : null, stats: tracked ? { vol_ann: 20 } : null,
}) as unknown as Input
const map = (opm: number | null, inputs: Input[], spent = 100 - (opm ?? 0)) => ({
  pnl: { opm, revenue: 1000 }, buckets: [{ id: 'm', label: 'Material', pct: spent }], inputs, offerings: [],
}) as unknown as LearnMap
const say = (m: LearnMap) => whatIfs(m).map((c) => `${c.id}: If ${c.cause}, ${c.metric} ${c.effect}.`)

describe('the shock maths', () => {
  it('takes only the part of a price rise the company absorbs', () => {
    expect(marginMove([input('a', 'Palm oil', 40, 0.5)], { a: 10 })).toBeCloseTo(-2)
    expect(ebitdaMove(20, -2)).toBeCloseTo(-10)
    expect(ebitdaMove(-3, -2)).toBeNull()
  })
})

describe('the cards', () => {
  it('ask about profit, margin, revenue and where prices are heading', () => {
    expect(say(map(20, [input('a', 'Palm oil', 40, 0.5), input('b', 'PET resin', 10, 0.2)]))).toEqual([
      'profit: If the cost of palm oil rises 10%, EBITDA falls 10%.',
      'margin: If the cost of PET resin rises 10%, operating margin falls to 19.2%.',
      'revenue: If the cost of palm oil rises 10%, revenue rises 2.0%.',
      'baseline: If input prices drift towards their 3-year average for six months, EBITDA rises 14%.',
    ])
  })
  it('never give a % of EBITDA when there is no profit to take it of', () => {
    expect(say(map(-5, [input('a', 'Steel', 50, 0)]))).toEqual(['profit: If the cost of steel rises 10%, operating margin falls to −10.0%.'])
    expect(whatIfs(map(null, [input('a', 'Steel', 50, 0)]))).toEqual([])
  })
  it('call a margin after unlisted interest a financing margin, and skip revenue', () => {
    const bank = map(10, [input('a', 'Software', 10, 0.1)], 40)
    expect(isLender(bank)).toBe(true)
    expect(say(bank)).toEqual(['profit: If the cost of software rises 10%, financing margin falls to 9.1%.'])
  })
  it('fall back on a cost with no traded price when every traded one is passed on', () => {
    expect(say(map(20, [input('a', 'Diesel', 30, 1), input('b', 'Haulage cost', 20, 0, false)]))[0]).toBe('profit: If haulage costs rise 10%, EBITDA falls 10%.')
  })
  it('only offer the sliders when every input has one', () => {
    expect(whatIfs(map(20, [input('a', 'Wages', 30, 0, false)]))[0].playable).toBe(false)
    expect(whatIfs(map(20, [input('a', 'Steel', 30, 0)]))[0].playable).toBe(true)
  })
})
