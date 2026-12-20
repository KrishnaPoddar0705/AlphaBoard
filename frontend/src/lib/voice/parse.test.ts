import { describe, it, expect } from 'vitest'
import { parseCommand, type Intent } from './parse'
import { availableDestinations } from './registry'
import { matchStock, joinSpelledLetters, type VoiceStock } from './stockMatch'
import { validateAction } from './validate'

const STOCKS: VoiceStock[] = [
  { ticker: 'TCS.NS', name: 'Tata Consultancy Services Ltd', coverageId: 'c-tcs' },
  { ticker: 'INFY.NS', name: 'Infosys Limited', coverageId: 'c-infy' },
  { ticker: 'RELIANCE.NS', name: 'Reliance Industries Ltd', coverageId: 'c-ril' },
  { ticker: 'HDFCBANK.NS', name: 'HDFC Bank Limited', coverageId: 'c-hdfc' },
  { ticker: 'M&M.NS', name: 'Mahindra & Mahindra Ltd', coverageId: 'c-mm' },
  { ticker: 'TATAMOTORS.NS', name: 'Tata Motors Limited', coverageId: 'c-tm' },
]
const DESTS = availableDestinations({ paperPortfolioEnabled: true, role: 'analyst', isDev: false })
const ctx = { destinations: DESTS, stocks: STOCKS }
const parse = (t: string) => parseCommand(t, ctx)

function nav(i: Intent) { return i.kind === 'navigate' ? i.destination.id : `<${i.kind}>` }
function stock(i: Intent) { return i.kind === 'open_stock' ? i.stock.ticker : `<${i.kind}>` }

describe('parseCommand: navigation (fast path)', () => {
  it.each([
    ['Open the Thinking Board', 'cc:thinking'],
    ['go to recommendations', 'recommendations'],
    ['Go to Recommendations.', 'recommendations'],
    ['open institutional memory', 'research'],
    ['take me to my watchlist', 'watchlist'],
    ['show me the matrix', 'cc:matrix'],
    ['open coverage', 'cc:board'],
    ['switch to the calendar view', 'cc:calendar'],
    ['go home', 'cc:home'],
    ['open command center', 'cc:home'],
    ['forensics', 'cc:forensics'],
    ['activity feed', 'cc:activity'],
    ['hey alphaboard open my performance please', 'performance'],
    ['can you open the leaderboard', 'leaderboard'],
    ['open settings', 'settings-privacy'],
    ['open log', 'cc:activity'],
    ['paper portfolio', 'portfolio'],
  ])('%s -> %s', (said, id) => {
    expect(nav(parse(said))).toBe(id)
  })

  it('does not offer guarded pages', () => {
    expect(parse('open the admin dashboard').kind).toBe('llm')
    const noPaper = availableDestinations({ paperPortfolioEnabled: false, role: 'analyst', isDev: false })
    expect(parseCommand('open portfolio', { destinations: noPaper, stocks: STOCKS }).kind).toBe('llm')
  })
})

describe('parseCommand: stocks (fast path)', () => {
  it.each([
    ['open TCS', 'TCS.NS'],
    ['open t c s', 'TCS.NS'],
    ['open Infosys', 'INFY.NS'],
    ['open tata consultancy services', 'TCS.NS'],
    ['open reliance', 'RELIANCE.NS'],
    ['show HDFC bank', 'HDFCBANK.NS'],
    ['go to stock infy', 'INFY.NS'],
    ['open mahindra and mahindra', 'M&M.NS'],
    ['infosys', 'INFY.NS'],
    ['find TCS', 'TCS.NS'],
  ])('%s -> %s', (said, ticker) => {
    expect(stock(parse(said))).toBe(ticker)
  })

  it('targets the Thinking Board when asked', () => {
    const i = parse('open TCS on the thinking board')
    expect(i).toMatchObject({ kind: 'open_stock', surface: 'thinking', stock: { ticker: 'TCS.NS' } })
    expect(parse('open infosys notes')).toMatchObject({ kind: 'open_stock', surface: 'thinking' })
  })

  it('leaves the surface to the current screen for a plain "open TCS"', () => {
    const i = parse('open TCS')
    expect(i.kind).toBe('open_stock')
    expect(i.kind === 'open_stock' && i.surface).toBeFalsy()
  })

  it('opens an uncovered ticker only when named as a stock', () => {
    expect(parse('open stock a a p l')).toEqual({ kind: 'open_ticker', ticker: 'AAPL' })
    expect(parse('open zomato').kind).toBe('llm')
  })

  it('does not act on an ambiguous name', () => {
    // "tata" is the first word of two covered names.
    expect(parse('open tata').kind).toBe('llm')
  })

  it('searches for what is not covered', () => {
    expect(parse('search for zomato')).toEqual({ kind: 'search_stock', query: 'zomato' })
  })
})

describe('parseCommand: other intents', () => {
  it.each([
    ['yes', 'confirm'], ['Yeah.', 'confirm'], ['ok', 'confirm'], ['save it', 'confirm'],
    ['no', 'cancel'], ['cancel', 'cancel'], ['never mind', 'cancel'],
    ['go back', 'back'], ['help', 'help'], ['what can I say', 'help'],
  ])('%s -> %s', (said, kind) => {
    expect(parse(said).kind).toBe(kind)
  })

  it('new note', () => {
    expect(parse('new thinking board')).toEqual({ kind: 'new_note' })
    expect(parse('start a note for infosys')).toMatchObject({ kind: 'new_note', stock: { ticker: 'INFY.NS' } })
  })

  it('sends writes and anything unclear to the LLM', () => {
    expect(parse('Log an activity: call with Infosys IR today, margins steady, neutral').kind).toBe('llm')
    expect(parse('record a concall for TCS, guidance cut').kind).toBe('llm')
    expect(parse('what did we say about margins last quarter').kind).toBe('llm')
    expect(parse('').kind).toBe('llm')
  })
})

describe('stock matching', () => {
  it('joins spelled-out letters', () => {
    expect(joinSpelledLetters('h d f c bank')).toBe('hdfc bank')
    expect(joinSpelledLetters('open t c s now')).toBe('open tcs now')
  })

  it('tolerates a one-letter slip on longer tickers only', () => {
    expect(matchStock('infi', STOCKS)?.stock.ticker).toBe('INFY.NS')
    expect(matchStock('tcx', STOCKS)).toBeNull()
  })
})

describe('validateAction (LLM output, re-checked in the browser)', () => {
  it('turns log_entry into a draft against a covered stock', () => {
    const r = validateAction({ name: 'log_entry', args: {
      stock: 'INFY.NS', type_id: 'call', date: '2026-12-20', kta: 'Margins steady.', thesis_impact: 'neutral',
    } }, DESTS, STOCKS)
    expect(r).toMatchObject({ kind: 'log_entry', draft: {
      stock: { coverageId: 'c-infy' }, typeId: 'call', title: 'Call -- INFY', date: '2026-12-20',
      kta: 'Margins steady.', thesisImpact: 'neutral', isScheduled: false,
    } })
  })

  it('refuses a stock outside coverage, and unknown actions or pages', () => {
    expect(validateAction({ name: 'log_entry', args: { stock: 'ZOMATO', type_id: 'call' } }, DESTS, STOCKS).kind).toBe('clarify')
    expect(validateAction({ name: 'delete_all' }, DESTS, STOCKS).kind).toBe('clarify')
    expect(validateAction({ name: 'navigate', args: { destination: 'organization-admin' } }, DESTS, STOCKS).kind).toBe('clarify')
  })

  it('maps navigate and open_stock to fast-path intents', () => {
    expect(validateAction({ name: 'navigate', args: { destination: 'research' } }, DESTS, STOCKS))
      .toMatchObject({ kind: 'intent', intent: { kind: 'navigate', destination: { path: '/research' } } })
    expect(validateAction({ name: 'open_stock', args: { query: 'TCS', surface: 'thinking' } }, DESTS, STOCKS))
      .toMatchObject({ kind: 'intent', intent: { kind: 'open_stock', surface: 'thinking', stock: { ticker: 'TCS.NS' } } })
  })

  it('falls back to safe defaults for bad fields', () => {
    const r = validateAction({ name: 'log_entry', args: { stock: 'TCS', type_id: 'party', date: 'soon', thesis_impact: 'great', is_scheduled: true } }, DESTS, STOCKS)
    expect(r.kind).toBe('log_entry')
    if (r.kind !== 'log_entry') return
    expect(r.draft.typeId).toBe('other')
    expect(r.draft.date).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(r.draft.thesisImpact).toBeNull()
    expect(r.draft.isScheduled).toBe(false) // not in the future
  })
})
