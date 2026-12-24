import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/api', () => ({ api: {} }))
vi.mock('@/lib/supabase', () => ({ supabase: {} }))
import type { PromiseRow, Status } from './forecast'
import { axisOf, endOf, eventsOf, groupPromises, picks, stack, themeOf } from './promiseTimeline'

let n = 0
const promise = (q: number, due: number, status: Status, over: Partial<PromiseRow> = {}, resolved_q: number | null = null): PromiseRow => ({
  id: `p${n++}`, q, due, date: null, url: null, page: null, quote: 'said', summary: 'The company plans something.', metric: 'milestone', metric_label: 'Project milestone',
  check: 'reported', thing: 'something', scope: 'company', target: null, due_label: 'later', speaker: null, due_how: 'stated', firmness: 'guidance', weight: null,
  mentions: [{ q, date: null, url: null, page: null, quote: 'said', due_label: 'later' }], changes: [], timeline: [],
  verdict: { status, why: '', actual_text: null, proof: null, resolved_q }, ...over,
})
const change = (q: number, kind: 'pushed' | 'cut' | 'replaced' = 'cut') => ({ kind, q, from: '35%', to: '30%', quote: '', url: null, page: null })

describe('themes', () => {
  it.each([
    ['revenue_growth', 'x', 'Growth and sales'], ['capacity', 'store capacity', 'Plants and capacity'], ['milestone', 'gen 3 s1 launch', 'Products and launches'],
    ['milestone', 'ehv cable plant', 'Plants and capacity'], ['other', 'gross margin', 'Margins and costs'], ['other', 'auto free cash flow', 'Cash, debt and capex'],
    ['milestone', 'dealership go-live', 'Stores and markets'], ['milestone', 'nbfc consolidation approvals', 'Deals and approvals'],
    ['other', 'scope 3 emissions reduction', 'Sustainability and people'], ['milestone', 'cash market share', 'Stores and markets'], ['other', 'top-quartile satisfaction', 'Other commitments'],
    ['milestone', 'new mid-term guidance', 'Growth and sales'],
  ])('%s / %s is %s', (metric, thing, theme) => expect(themeOf(promise(1, 2, 'open', { metric, thing }))).toBe(theme))

  it('keep every promise, once', () => {
    const ps = [promise(1, 3, 'missed'), promise(2, 5, 'open'), promise(2, 4, 'delivered', { thing: 'cell yield' }), promise(1, 9, 'open', { thing: undefined, metric: 'capex', metric_label: 'Capex' })]
    const ids = groupPromises(ps).flatMap((g) => g.lines.flatMap((l) => l.rows.flat())).map((p) => p.id)
    expect(ids.sort()).toEqual(ps.map((p) => p.id).sort())
  })
  it('count kept out of settled only', () => {
    const [g] = groupPromises([promise(1, 2, 'delivered'), promise(1, 2, 'partly'), promise(1, 2, 'missed'), promise(1, 2, 'no_proof'), promise(1, 9, 'open')])
    expect([g.promises.length, g.kept, g.settled]).toEqual([5, 2, 3])
  })
  it('write names as the report does', () => {
    const [g] = groupPromises([promise(1, 2, 'open', { thing: 'bess launch india', summary: 'Launch of BESS is planned in India.' })])
    expect(g.lines[0].label).toBe('BESS launch India')
  })
})

describe('bars', () => {
  it('end where the promise was settled, else at the deadline', () => {
    expect(endOf(promise(8100, 8106, 'delivered', {}, 8103))).toBe(8103)
    expect(endOf(promise(8100, 8104, 'partly', {}, 8106))).toBe(8106)
    expect(endOf(promise(8100, 8110, 'on_track'))).toBe(8110)
    expect(endOf(promise(8100, 8104, 'no_proof'))).toBe(8104)
    expect(endOf(promise(8100, 8110, 'replaced', { changes: [change(8102, 'replaced')] }))).toBe(8102)
  })
  it('never overlap on a row', () => {
    const rows = stack([promise(1, 4, 'open'), promise(2, 3, 'open'), promise(4, 6, 'open'), promise(5, 7, 'open')])
    expect(rows.map((r) => r.map((p) => p.q))).toEqual([[1, 5], [2, 4]])
  })
  it('tell the history in order', () => {
    const m = (q: number) => ({ q, date: null, url: null, page: null, quote: '', due_label: '' })
    const p = promise(1, 6, 'walked_back', { mentions: [m(1), m(1), m(2), m(4)], changes: [change(4)], timeline: [{ q: 2, status: 'open' }, { q: 3, status: 'on_track' }, { q: 4, status: 'walked_back' }] }, 4)
    expect(eventsOf(p).map((e) => [e.q, e.kind])).toEqual([[1, 'said'], [2, 'repeated'], [3, 'update'], [4, 'revised'], [4, 'end']])
  })
  it('can be narrowed to revised promises whatever their outcome', () => {
    const ps = [promise(1, 6, 'delivered', { changes: [change(3)] }), promise(1, 6, 'walked_back')]
    expect(ps.map((p) => picks(p, 'revised'))).toEqual([true, false])
    expect(ps.map((p) => picks(p, 'walked_back'))).toEqual([false, true])
  })
})

it('the axis stops six quarters ahead and puts far deadlines at its edge', () => {
  const a = axisOf([promise(8100, 8130, 'open')], 8106)
  expect([a.first, a.last, a.quarters.length]).toEqual([8100, 8112, 13])
  expect(a.at(8130)).toBe(100)
  expect(a.now).toBeCloseTo((7 / 13) * 100)
})
