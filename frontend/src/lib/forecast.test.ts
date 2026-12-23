import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/api', () => ({ api: {} }))
vi.mock('@/lib/supabase', () => ({ supabase: {} }))
import { barAt, backtestVerdict, inFilter, quarterEnd, quarterLabel, STATUS, type Backtest, type Filter, type ScanStep, type Status } from './forecast'

const bt = (ours: number, no_score: number, carry: number) =>
  ({ mae: { ours: { growth: ours, margin: 1 }, no_score: { growth: no_score, margin: 1 }, carry: { growth: carry, margin: 1 }, guidance: { growth: 9, margin: 1 } } }) as unknown as Backtest

describe('quarters', () => {
  it('match the backend numbering', () => {
    expect([8104, 8105, 8106, 8107].map(quarterLabel)).toEqual(['Q4 FY26', 'Q1 FY27', 'Q2 FY27', 'Q3 FY27'])
    expect(quarterEnd(8107)).toBe('Dec 2026')
  })
})

describe('ledger filters', () => {
  it('put every status in exactly one group', () => {
    const groups: Filter[] = ['kept', 'broken', 'live', 'no_proof']
    for (const s of Object.keys(STATUS) as Status[]) expect(groups.filter((g) => inFilter(s, g))).toHaveLength(1)
  })
})

describe('backtestVerdict', () => {
  it('says so when the promise score did not help', () => {
    expect(backtestVerdict(bt(8, 8, 12), 'growth')).toContain('made no difference')
    expect(backtestVerdict(bt(8, 7, 12), 'growth')).toContain('hurt by 1.0')
    expect(backtestVerdict(bt(8, 9, 12), 'growth')).toContain('helped by 1.0')
  })
  it('admits losing to the simple method', () => {
    expect(backtestVerdict(bt(8, 8, 5), 'growth')).toContain('worse than carrying')
  })
})

describe('loading bar', () => {
  const step = (status: ScanStep['status'], detail?: string) => ({ key: 'k', label: 'l', status, detail }) as ScanStep
  it('is near 80% within ten seconds, whatever the scan has done', () => {
    expect(barAt(0, [])).toBe(0)
    expect(barAt(10, [step('pending')])).toBeGreaterThan(0.75)
  })
  it('passes 80% only on finished work, and never looks complete while running', () => {
    expect(barAt(600, [step('pending'), step('pending')])).toBeLessThanOrEqual(0.8)
    const some = barAt(600, [step('running', '6 of 12'), step('pending')]), all = barAt(600, [step('done'), step('skipped')])
    expect(some).toBeGreaterThan(0.8)
    expect(all).toBeGreaterThan(some)
    expect(all).toBeLessThan(1)
  })
})
