import { describe, expect, it } from 'vitest'
import { availableDestinations } from './registry'
import { validateAction } from './validate'
import { gate } from './gate'
import { parseCommand } from './parse'
import { pendingQuestion, pendingRows, marketOf } from './writes'
import type { VoiceStock } from './stockMatch'

const STOCKS: VoiceStock[] = [
  { ticker: 'TCS.NS', name: 'Tata Consultancy Services Ltd', coverageId: 'c-tcs', sector: 'IT' },
  { ticker: 'INFY.NS', name: 'Infosys Limited', coverageId: 'c-infy', sector: 'IT' },
]
const DESTS = availableDestinations({ paperPortfolioEnabled: true, role: 'analyst', isDev: false })
const v = (name: string, args: Record<string, unknown>) => validateAction({ name, args }, DESTS, STOCKS)

describe('validateAction: writes', () => {
  it('note_write keeps the words and a known style', () => {
    expect(v('note_write', { text: 'Margins expanding', style: 'bullet', section: 'What changed' })).toEqual({
      kind: 'write', request: { kind: 'note_write', text: 'Margins expanding', style: 'bullet', section: 'What changed' } })
    expect(v('note_write', { text: 'x', style: 'poem' })).toMatchObject({ request: { style: 'paragraph' } })
    expect(v('note_write', { text: '' })).toMatchObject({ kind: 'clarify' })
  })

  it('recommendations: no invented price, buy or sell only', () => {
    expect(v('add_recommendation', { stock: 'ITC', action: 'BUY', thesis: 'FMCG margins' })).toEqual({
      kind: 'write', request: { kind: 'add_recommendation', stock: 'ITC', action: 'BUY', entryPrice: null, thesis: 'FMCG margins' } })
    expect(v('add_recommendation', { stock: 'ITC', action: 'BUY', entry_price: 450 })).toMatchObject({ request: { entryPrice: 450 } })
    expect(v('add_recommendation', { stock: 'ITC', action: 'HOLD' })).toMatchObject({ kind: 'clarify' })
    expect(v('add_recommendation', { action: 'BUY' })).toEqual({ kind: 'clarify', message: 'Which stock?' })
  })

  it('contact, coverage, forensics, brief, new note', () => {
    expect(v('add_contact', { stock: 'TCS', name: 'Ravi', designation: 'Treasurer' })).toMatchObject({ request: { designation: 'Other' } })
    expect(v('add_coverage', { stock: 'HDFC Bank', sector: 'Banks' })).toMatchObject({ request: { kind: 'add_coverage', sector: 'Banks' } })
    expect(v('run_forensics', { stock: 'TCS' })).toMatchObject({ request: { kind: 'run_forensics', stock: 'TCS' } })
    expect(v('generate_brief', { kind: 'weekly' })).toMatchObject({ request: { kind: 'generate_brief', briefKind: 'weekly' } })
    expect(v('new_note', { stock: 'TCS', text: 'Thesis: deal wins' })).toMatchObject({ request: { kind: 'new_note', text: 'Thesis: deal wins' } })
  })

  it('log entries carry period (only valid, only for types that take one), broker, contacts, follow-ups', () => {
    const r = v('log_entry', { stock: 'INFY.NS', type_id: 'concall', date: '2026-12-01', kta: 'ok',
      period: 'q2 fy26', broker: 'Kotak', contacts: ['Jayesh', 7], open_questions: 'capex?' })
    expect(r).toMatchObject({ kind: 'log_entry', draft: { periodLabel: 'Q2 FY26', brokerName: 'Kotak', contactNames: ['Jayesh'], openQuestions: 'capex?' } })
    const call = v('log_entry', { stock: 'INFY.NS', type_id: 'call', date: '2026-12-01', kta: 'ok', period: 'Q2 FY26' })
    expect(call).toMatchObject({ draft: { periodLabel: null } })
  })
})

describe('confirm card text', () => {
  it('asks a short question and lists the fields', () => {
    const p = { kind: 'add_recommendation' as const, stock: { symbol: 'ITC.NS', name: 'ITC Ltd', market: 'IN' }, action: 'BUY' as const,
      entryPrice: 451.2, livePrice: true, thesis: 'FMCG margins' }
    expect(pendingQuestion(p)).toBe('Buy ITC at 451.2?')
    expect(pendingRows(p)).toContainEqual(['Entry', '451.2 (current price)'])
    expect(marketOf('AAPL')).toBe('US')
    expect(marketOf('ITC.NS')).toBe('IN')
  })
})

describe('gate: new command words', () => {
  const decide = (t: string) => gate(t, parseCommand(t, { destinations: DESTS, stocks: STOCKS, noteOpen: true }), { requireWake: false, pending: false })
  it.each([
    ['add a bullet: margins expanding', 'llm'],
    ['start dictating', 'llm'],
    ['undo that', 'llm'],
    ['ask the brain what management said about margins', 'llm'],
    ['buy ITC at 450 on FMCG margins', 'llm'],
    ['run forensics on TCS', 'llm'],
    ['write under what changed that pricing held', 'llm'],
    ['the margins were great honestly', 'llm'],
    ['hmm', 'ignore'],
  ])('%s -> %s', (t, want) => {
    expect(decide(t)).toBe(want)
  })
})

describe('Institutional Memory by voice', () => {
  const ctx = { destinations: DESTS, stocks: STOCKS }
  it('goes to the AI, not the instant rules (nor the header stock search)', () => {
    expect(parseCommand('Ask the brain what management said about margins?', ctx).kind).toBe('llm')
    expect(parseCommand('search the library for Kotak capex', ctx).kind).toBe('llm')
    expect(parseCommand('search for HDFC', ctx).kind).not.toBe('llm')
  })
  it('a spoken question goes to the AI on any screen', () => {
    const t = 'what did management say about margins last quarter'
    expect(gate(t, parseCommand(t, ctx), { requireWake: false, pending: false })).toBe('llm')
  })
  it('maps the AI\'s note actions to what the browser runs', () => {
    expect(v('dictation', { mode: 'start' })).toEqual({ kind: 'intent', intent: { kind: 'dictate_start' } })
    expect(v('dictation', { mode: 'stop' })).toEqual({ kind: 'intent', intent: { kind: 'dictate_stop' } })
    expect(v('note_undo', {})).toEqual({ kind: 'intent', intent: { kind: 'undo' } })
    expect(v('new_note', {})).toEqual({ kind: 'intent', intent: { kind: 'new_note' } })
  })
  it('validates the AI answer', () => {
    expect(v('ask_memory', { question: 'Who is the CFO of TCS?' })).toEqual({ kind: 'intent', intent: { kind: 'ask_memory', question: 'Who is the CFO of TCS?' } })
    expect(v('ask_memory', {})).toMatchObject({ kind: 'clarify' })
  })
})
