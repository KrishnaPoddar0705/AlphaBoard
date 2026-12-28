import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/api', () => ({ api: {} }))
vi.mock('@/lib/supabase', () => ({ supabase: {} }))
import { replaySeconds, replaySteps, type LearnMap } from './learn'

const pnl = (source_url: string | null) => ({ pnl: { source_url } as LearnMap['pnl'] })
const marks = (share: number, url: string | null = 'x') => replaySteps(pnl(url), share).map((s) => s.status)

describe('the loading screen for a stored map', () => {
  it('lasts as long as the build did, and never more than 18 seconds', () => {
    expect([11.2, 18, 41].map((duration_s) => replaySeconds({ duration_s }))).toEqual([11.2, 18, 18])
    expect(replaySeconds({ duration_s: 0 })).toBe(18)
  })
  it('ticks the steps off in order', () => {
    expect(marks(0)).toEqual(['running', 'pending', 'pending', 'pending', 'pending'])
    expect(marks(0.5)).toEqual(['done', 'done', 'running', 'pending', 'pending'])
    expect(marks(1)).toEqual(['done', 'done', 'done', 'done', 'done'])
  })
  it('says so when the cost split was not filed', () => {
    expect(marks(1, null)[1]).toBe('skipped')
  })
})
