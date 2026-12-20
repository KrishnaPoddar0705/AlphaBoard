import { describe, it, expect } from 'vitest'
import { parseCommand } from './parse'
import { answerDecision, gate, isWoken } from './gate'
import { availableDestinations } from './registry'
import { validateAction } from './validate'
import type { VoiceStock } from './stockMatch'

const STOCKS: VoiceStock[] = [
  { ticker: 'TCS.NS', name: 'Tata Consultancy Services Ltd', coverageId: 'c-tcs' },
  { ticker: 'INFY.NS', name: 'Infosys Limited', coverageId: 'c-infy' },
]
const ctx = { destinations: availableDestinations({ paperPortfolioEnabled: true, role: 'analyst', isDev: false }), stocks: STOCKS }
const decide = (t: string, opts: { requireWake?: boolean; pending?: boolean } = {}) =>
  gate(t, parseCommand(t, ctx), { requireWake: opts.requireWake ?? false, pending: opts.pending ?? false })

describe('gate: always-on mic', () => {
  it.each([
    'open TCS',
    'go to recommendations',
    'Open the Thinking Board',
    'can you open the leaderboard',
    'please show me the matrix',
    'search for HDFC',
    'go back',
  ])('runs a command said to the app: %s', (t) => {
    expect(decide(t)).toBe('act')
  })

  it.each([
    'log a call with Infosys IR today, margins steady, neutral',
    'record a concall for TCS, guidance cut',
    'add a note that management sounded cautious',
  ])('sends verb-led writes to the LLM: %s', (t) => {
    expect(decide(t)).toBe('llm')
  })

  it.each([
    'Infosys had a rough quarter honestly',
    'yeah I think the margins will hold',
    'did you see what TCS did today',
    'so what about the thinking board meeting',
  ])('lets the AI judge anything longer than a word: %s', (t) => {
    expect(decide(t)).toBe('llm')
  })

  it.each(['infosys', 'recommendations', 'hmm', 'okay', 'yes', 'no', ''])(
    'drops one-word fillers, bare names and a lone yes/no: %s', (t) => {
      expect(decide(t)).toBe('ignore')
    })

  it('never acts on a stock or page mentioned in passing', () => {
    expect(decide('recommendations are due friday')).toBe('llm')
    expect(decide('infosys looks cheap')).toBe('llm')
  })

  it('treats "Alpha ..." as addressed to the app, even without a verb', () => {
    expect(isWoken('Hey Alpha, recommendations')).toBe(true)
    expect(decide('Hey Alpha, recommendations')).toBe('act')
    expect(decide('alpha infosys')).toBe('act')
    expect(decide('alphaboard what did we say about margins')).toBe('llm')
    expect(decide('alpha')).toBe('ignore')
  })

  it('accepts yes/no only while a save is waiting', () => {
    expect(decide('yes', { pending: true })).toBe('act')
    expect(decide('cancel', { pending: true })).toBe('act')
    expect(decide('yes')).toBe('ignore')
  })

  it('with the wake word required, only "Alpha ..." counts', () => {
    expect(decide('open TCS', { requireWake: true })).toBe('ignore')
    expect(decide('Alpha, open TCS', { requireWake: true })).toBe('act')
    expect(decide('yes', { requireWake: true, pending: true })).toBe('act')
  })
})

describe('validateAction: ignore', () => {
  it('passes the LLM ignore through as a silent no-op', () => {
    expect(validateAction({ name: 'ignore' }, ctx.destinations, STOCKS)).toEqual({ kind: 'ignore' })
  })
})

describe('answerDecision: replying to the assistant', () => {
  const answer = (t: string) => answerDecision(t, parseCommand(t, ctx))
  it.each([
    ['TCS', 'answer'],
    ['infosys', 'answer'],
    ['buy', 'answer'],
    ['FMCG', 'answer'],
    ['at 450', 'answer'],
    ['yes', 'answer'],
    ['never mind', 'drop'],
    ['cancel', 'drop'],
    ['open the thinking board', 'act'],
  ])('%s -> %s', (t, want) => {
    expect(answer(t)).toBe(want)
  })
})

describe('gate: speaking into an open note', () => {
  const d = (t: string) => gate(t, parseCommand(t, { ...ctx, noteOpen: true }), { requireWake: false, pending: false })
  it.each([
    'under the thesis I want to say that SBI has been one of the longest running banks with lowest interest rates',
    'in what changed, deposits grew faster than loans',
    'thesis: SBI is the cheapest large bank',
    'I want to say that asset quality keeps improving',
    'in the meeting they were cautious',
  ])('goes to the AI, which decides: %s', (t) => {
    expect(d(t)).toBe('llm')
  })
})
