import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('@/lib/api', () => ({ api: {} }))
vi.mock('@/lib/supabase', () => ({ supabase: {} }))
import type { LearnMap, Step } from '@/lib/learn'
import LearnProgress from './LearnProgress'

const stage = (id: string, label: string, kind: string) => ({ id, label, kind, does: `${label} work`, players: ['Acme'], margin: 'thin', flow_out: 'x' })
const map = {
  symbol: 'AWL.NS', name: 'AWL Agri Business Ltd', sector: 'Food', one_liner: 'Sells edible oil', duration_s: 10, pnl: { revenue: 100, opm: 10 },
  buckets: [{ id: 'm', label: 'Material', pct: 90 }], inputs: [], offerings: [],
  value_chain: [stage('a', 'Farming', 'source'), stage('b', 'Refining', 'company'), stage('c', 'Shops', 'channel'), stage('d', 'Homes', 'customer')],
} as unknown as LearnMap

let root: Root, box: HTMLElement
const steps = (...status: Step['status'][]) => ['resolve', 'facts', 'model', 'prices', 'factors'].map((key, i) => ({ key, label: key, status: status[i] ?? 'pending' }))
const standing = () => box.querySelectorAll('.lr-station').length

beforeEach(() => {
  ;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'performance'] })
  box = document.createElement('div'); root = createRoot(box)
})
afterEach(() => { act(() => root.unmount()); vi.useRealTimers() })

it('puts a stored map\'s stations up one by one and types about each', () => {
  const at = (share: number) => act(() => root.render(<LearnProgress map={map} share={share} />))
  at(0.1); expect(standing()).toBe(0); expect(box.textContent).toContain('Sells edible oil.')
  at(0.31); expect(standing()).toBe(1); expect(box.textContent).toContain('Farming work. Acme.')
  at(0.6); expect(standing()).toBe(3)
  at(0.9); expect(standing()).toBe(4)
})
it('shows a real first build moving, without inventing facts about the company', () => {
  act(() => root.render(<LearnProgress steps={steps('done', 'done', 'running')} symbol="NEW.NS" />))
  act(() => { vi.advanceTimersByTime(1000) })
  const early = standing()
  expect(box.textContent).toContain('Working out who supplies it')
  act(() => { vi.advanceTimersByTime(20_000) })
  expect(standing()).toBeGreaterThan(early)
  // However long the step runs, the screen never claims the next one.
  act(() => { vi.advanceTimersByTime(300_000) })
  expect(box.querySelector('h2')!.textContent).toBe('Its supply chain, stage by stage')
})
