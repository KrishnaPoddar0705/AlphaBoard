import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/api', () => ({ api: {} }))
vi.mock('@/lib/supabase', () => ({ supabase: {} }))
import { replaySeconds } from './learn'

describe('the loading screen for a stored map', () => {
  it('lasts as long as the build did, and never more than 18 seconds', () => {
    expect([11.2, 18, 41].map((duration_s) => replaySeconds({ duration_s }))).toEqual([11.2, 18, 18])
    expect(replaySeconds({ duration_s: 0 })).toBe(18)
  })
})
