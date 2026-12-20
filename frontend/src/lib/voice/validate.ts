import { EVENT_TYPES } from '@/lib/commandCenter/constants'
import type { ThesisImpact } from '@/lib/commandCenter/types'
import { LLM_ACTIONS, destinationById, type Destination, type LlmActionName } from './registry'
import { matchStock, type VoiceStock } from './stockMatch'
import type { Intent } from './parse'
import type { WriteRequest } from './writes'
import type { NoteStyle } from './noteBridge'
import type { ContactDesignation } from '@/lib/commandCenter/types'

/**
 * Checks the LLM fallback's answer against the same registry the fast path uses, before
 * the browser acts on it. The backend validates too (backend/app/voice.py); the server's
 * answer is still only a suggestion here. Pure, so it is unit-tested directly.
 */
export interface LogEntryDraft {
  stock: VoiceStock
  typeId: string
  title: string
  date: string
  kta: string
  thesisImpact: ThesisImpact | null
  isScheduled: boolean
  /** 'Q2 FY26' / 'FY25', for the types that take a period. */
  periodLabel: string | null
  /** As said; matched to a broker id (and contacts to ids) before the card shows. */
  brokerName: string | null
  brokerId?: string | null
  contactNames: string[]
  contacts?: Array<{ id: string; name: string }>
  /** Names said that matched no saved contact for the stock; shown, not saved. */
  unmatchedContacts?: string[]
  openQuestions: string | null
}

export type LlmResult =
  | { kind: 'intent'; intent: Intent }
  | { kind: 'log_entry'; draft: LogEntryDraft }
  | { kind: 'clarify'; message: string }
  /** Heard by the always-on mic but not said to the app: do nothing, say nothing. */
  | { kind: 'ignore' }
  | { kind: 'write'; request: WriteRequest }

export interface RawAction {
  name: string
  args?: Record<string, unknown>
}

const IMPACTS: ThesisImpact[] = ['positive', 'neutral', 'negative']
const NOTE_STYLES: NoteStyle[] = ['paragraph', 'bullet', 'heading', 'task']
const DESIGNATIONS: ContactDesignation[] = ['IR', 'CSO', 'CFO', 'MD', 'CEO', 'COO', 'Chairman', 'Other']
// Same rule as the cc_events_period_label_format CHECK (lib/commandCenter/periods.ts).
const PERIOD = /^(Q[1-4] )?(FY|CY)[0-9]{2}([0-9]{2})?$/
const str = (v: unknown, max = 4000) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

export function localDate(d = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** Turns the backend's action into something the browser can run, or a clarify message. */
export function validateAction(raw: RawAction, destinations: Destination[], stocks: VoiceStock[]): LlmResult {
  const name = raw.name as LlmActionName
  const args = raw.args ?? {}
  if (!LLM_ACTIONS.includes(name)) return { kind: 'clarify', message: "Sorry, I can't do that yet." }

  if (name === 'ignore') return { kind: 'ignore' }
  if (name === 'dictation') return { kind: 'intent', intent: { kind: args.mode === 'stop' ? 'dictate_stop' : 'dictate_start' } }
  if (name === 'note_undo') return { kind: 'intent', intent: { kind: 'undo' } }
  // "New note" with no stock opens the stock picker.
  if (name === 'new_note' && !str(args.stock, 120)) return { kind: 'intent', intent: { kind: 'new_note' } }
  if (name === 'ask_memory' || name === 'search_memory') {
    const q = str(args.question ?? args.query, 1000)
    if (!q) return { kind: 'clarify', message: 'What should I ask?' }
    return { kind: 'intent', intent: name === 'ask_memory' ? { kind: 'ask_memory', question: q } : { kind: 'search_memory', query: q } }
  }
  if (name === 'navigate') {
    const dest = destinationById(str(args.destination, 80), destinations)
    return dest ? { kind: 'intent', intent: { kind: 'navigate', destination: dest } }
      : { kind: 'clarify', message: "I couldn't find that page." }
  }
  if (name === 'open_stock' || name === 'search_stock') {
    const query = str(args.query ?? args.stock, 120)
    if (!query) return { kind: 'clarify', message: 'Which stock?' }
    const m = matchStock(query, stocks)
    if (m) return { kind: 'intent', intent: { kind: 'open_stock', stock: m.stock, surface: args.surface === 'thinking' ? 'thinking' : undefined } }
    return { kind: 'intent', intent: { kind: 'search_stock', query } }
  }
  if (name === 'log_entry') {
    const stockQuery = str(args.stock, 120)
    const m = stockQuery ? matchStock(stockQuery, stocks) : null
    if (!m) {
      return { kind: 'clarify', message: stockQuery ? `${stockQuery} isn't in your coverage.` : 'Which stock is this for?' }
    }
    const type = EVENT_TYPES.find((t) => t.id === str(args.type_id, 40)) ?? EVENT_TYPES.find((t) => t.id === 'other')!
    const date = /^\d{4}-\d{2}-\d{2}$/.test(str(args.date, 10)) ? str(args.date, 10) : localDate()
    const impact = str(args.thesis_impact, 10) as ThesisImpact
    const ticker = m.stock.ticker.replace(/\.(NS|BO)$/i, '')
    const period = str(args.period, 20).toUpperCase().replace(/\s+/g, ' ')
    const contactNames = Array.isArray(args.contacts) ? args.contacts.map((c) => str(c, 80)).filter(Boolean).slice(0, 10) : []
    return {
      kind: 'log_entry',
      draft: {
        stock: m.stock,
        typeId: type.id,
        title: str(args.title, 200) || `${type.label} -- ${ticker}`,
        date,
        kta: str(args.kta),
        thesisImpact: IMPACTS.includes(impact) ? impact : null,
        isScheduled: args.is_scheduled === true && date > localDate(),
        periodLabel: type.wantsPeriod && PERIOD.test(period) ? period : null,
        brokerName: str(args.broker, 80) || null,
        contactNames,
        openQuestions: str(args.open_questions, 1000) || null,
      },
    }
  }
  const write = writeRequest(name, args)
  if (write) return write
  return { kind: 'clarify', message: str(args.message, 300) || "Sorry, I didn't catch that." }
}

/** The write actions. Stocks stay as said; useVoiceWrites resolves them before confirming. */
function writeRequest(name: LlmActionName, args: Record<string, unknown>): LlmResult | null {
  const stock = str(args.stock ?? args.query, 120)
  const ask = (message: string): LlmResult => ({ kind: 'clarify', message })
  const write = (request: WriteRequest): LlmResult => ({ kind: 'write', request })
  switch (name) {
    case 'note_write': {
      const text = str(args.text)
      if (!text) return ask('What should I write?')
      const style = NOTE_STYLES.includes(args.style as NoteStyle) ? args.style as NoteStyle : 'paragraph'
      return write({ kind: 'note_write', text, style, section: str(args.section, 120) || undefined })
    }
    case 'generate_brief':
      return write({ kind: 'generate_brief', briefKind: args.kind === 'weekly' ? 'weekly' : 'daily' })
    case 'new_note':
    case 'add_recommendation':
    case 'add_watchlist':
    case 'add_coverage':
    case 'add_contact':
    case 'run_forensics':
      if (!stock) return ask('Which stock?')
      break
    default:
      return null
  }
  switch (name) {
    case 'new_note':
      return write({ kind: 'new_note', stock, text: str(args.text) || undefined })
    case 'add_recommendation': {
      if (args.action !== 'BUY' && args.action !== 'SELL') return ask('Buy or sell?')
      const price = typeof args.entry_price === 'number' && args.entry_price > 0 ? args.entry_price : null
      return write({ kind: 'add_recommendation', stock, action: args.action, entryPrice: price, thesis: str(args.thesis, 2000) })
    }
    case 'add_watchlist':
      return write({ kind: 'add_watchlist', stock })
    case 'add_coverage':
      return write({ kind: 'add_coverage', stock, sector: str(args.sector, 60) })
    case 'add_contact': {
      const person = str(args.name, 120)
      if (!person) return ask("What's the contact's name?")
      const designation = DESIGNATIONS.includes(args.designation as ContactDesignation) ? args.designation as ContactDesignation : 'Other'
      return write({ kind: 'add_contact', stock, name: person, designation, email: str(args.email, 200), phone: str(args.phone, 40) })
    }
    case 'run_forensics':
      return write({ kind: 'run_forensics', stock })
    default:
      return null
  }
}
