import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/api', () => ({ api: {} }))
vi.mock('@/lib/supabase', () => ({ supabase: {} }))
import type { LearnMap } from '@/lib/learn'
import { useReplay } from './useReplay'

const map = (symbol: string, duration_s: number) =>
  ({ symbol, duration_s, generated_at: '2026-12-28', pnl: { source_url: 'x' } }) as unknown as LearnMap

let root: Root, box: HTMLElement
/** Draws "wait" while the loading screen is up, and nothing once the map may show. */
function Probe({ m, skip }: { m: LearnMap | null; skip?: boolean }) { return <>{useReplay(m, skip) === null ? '' : 'wait'}</> }
const show = (m: LearnMap | null, skip?: boolean) => act(() => root.render(<Probe m={m} skip={skip} />))
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms) })

beforeEach(() => {
  ;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'performance'] })
  sessionStorage.clear()
  box = document.createElement('div')
  root = createRoot(box)
})
afterEach(() => { act(() => root.unmount()); vi.useRealTimers() })

describe('useReplay', () => {
  it('holds a stored map back for 18 seconds at most', () => {
    show(map('A.NS', 40))
    wait(17_500); expect(box.textContent).toBe('wait')
    wait(700); expect(box.textContent).toBe('')
  })
  it('takes the build time when that was shorter', () => {
    show(map('A.NS', 10))
    wait(9_500); expect(box.textContent).toBe('wait')
    wait(700); expect(box.textContent).toBe('')
  })
  it('starts over for the next company, and not for one already opened', () => {
    show(map('A.NS', 10)); wait(10_200)
    show(map('B.NS', 10)); expect(box.textContent).toBe('wait')
    wait(10_200); expect(box.textContent).toBe('')
    show(map('A.NS', 10)); expect(box.textContent).toBe('')
  })
  it('is skipped when the build was watched live', () => {
    show(map('A.NS', 10), true); expect(box.textContent).toBe('')
  })
})
