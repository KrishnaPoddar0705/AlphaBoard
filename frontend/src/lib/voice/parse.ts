import type { Destination } from './registry'
import { matchStock, normalizeText, joinSpelledLetters, type VoiceStock } from './stockMatch'
import type { NoteStyle } from './noteBridge'

/**
 * The fast path: turns a transcript into an intent with no network call.
 *
 * Covers navigation, opening a stock, yes/no, back/forward and help. Anything it cannot
 * place confidently comes back as `{ kind: 'llm' }`, and the caller sends it to the
 * backend fallback (backend/app/voice.py). It never guesses at a write: "log ..." always
 * goes to the LLM, which extracts the fields, and the browser then asks to confirm.
 */
export type StockSurface = 'thinking' | 'coverage'

export type Intent =
  | { kind: 'navigate'; destination: Destination }
  | { kind: 'open_stock'; stock: VoiceStock; surface?: StockSurface }
  | { kind: 'open_ticker'; ticker: string }
  | { kind: 'new_note'; stock?: VoiceStock }
  | { kind: 'search_stock'; query: string }
  | { kind: 'back' }
  | { kind: 'forward' }
  | { kind: 'confirm' }
  | { kind: 'cancel' }
  | { kind: 'help' }
  | { kind: 'note_write'; text: string; style: NoteStyle }
  | { kind: 'dictate_start' }
  | { kind: 'dictate_stop' }
  | { kind: 'undo' }
  | { kind: 'ask_memory'; question: string }
  | { kind: 'search_memory'; query: string }
  | { kind: 'llm' }

export interface ParseContext {
  destinations: Destination[]
  stocks: VoiceStock[]
  /** A Thinking Board note is open, so "add a bullet ..." / "write ..." go into it. */
  noteOpen?: boolean
}

const LEADING_FILLER = [
  'hey alpha board', 'hey alphaboard', 'hey alpha', 'alpha board', 'alphaboard', 'alpha', 'ok', 'okay', 'hey',
  'please', 'can you', 'could you', 'would you', 'will you', 'i want to', 'i d like to', 'i would like to',
  'let s', 'lets', 'just',
]
const TRAILING_FILLER = ['please', 'for me', 'now', 'thanks', 'thank you']

const YES = new Set(['yes', 'yeah', 'yep', 'yup', 'confirm', 'confirmed', 'save', 'save it', 'do it', 'go ahead',
  'sure', 'correct', 'yes please', 'yes save', 'yes save it', 'that s right', 'looks good', 'ok', 'okay'])
const NO = new Set(['no', 'nope', 'cancel', 'cancel it', 'stop', 'never mind', 'nevermind', 'don t', 'do not',
  'discard', 'don t save', 'no thanks', 'abort', 'forget it'])
const HELP = new Set(['help', 'what can i say', 'what can you do', 'commands', 'show commands'])
const BACK = new Set(['back', 'go back', 'previous page', 'go to previous page', 'back please'])
const FORWARD = new Set(['forward', 'go forward', 'next page'])
const UNDO = new Set(['undo', 'undo that', 'scratch that', 'delete that', 'take that back', 'remove that'])
const DICTATE_START = /^(?:start|begin)\s+(?:dictating|dictation|taking notes|writing)$|^(?:dictate|dictation mode|take notes)$/
const DICTATE_STOP = /^(?:stop|end|finish|exit)\s+(?:dictating|dictation|taking notes|writing)$/

// On the ORIGINAL transcript, so the note gets the user's casing and punctuation.
const LEAD = /^\W*(?:(?:(?:hey|ok|okay|hi)\s+)?alpha(?:\s*board)?|ok(?:ay)?|please|can you|could you|would you|just)[\s,]+/i
const NOTE_WRITE = /^(add|write|type|insert|put down|jot down)\s+(?:(?:a|an|the)\s+)?(?:new\s+)?(bullet points?|bullets?|points?|headings?|header|title|tasks?|to-?dos?|paragraph|line|sentence)?(?:\s+(?:that\s+says|saying))?[\s:,\-\u2013]*([\s\S]+)$/i
const STYLE_OF: Record<string, NoteStyle> = { bullet: 'bullet', point: 'bullet', heading: 'heading', header: 'heading',
  title: 'heading', task: 'task', todo: 'task', 'to-do': 'task', paragraph: 'paragraph', line: 'paragraph', sentence: 'paragraph' }

/**
 * "add a bullet: margins expanding" / "write guidance was cut" while a note is open.
 * A bare "add ..." without a block word may mean coverage or a watchlist, so it is left
 * for the LLM, as is anything aimed at a section ("under what changed ...").
 */
export function parseNoteWrite(transcript: string): { text: string; style: NoteStyle } | null {
  let s = transcript.trim()
  for (let i = 0; i < 4 && LEAD.test(s); i++) s = s.replace(LEAD, '')
  const m = s.match(NOTE_WRITE)
  if (!m) return null
  const verb = m[1].toLowerCase()
  const block = m[2]?.toLowerCase().replace(/s$/, '').replace(/ point$/, '')
  const text = m[3].trim()
  if (!text || /^(?:under|in the|to the|into the)\b/i.test(text)) return null
  if (!block && verb !== 'write' && verb !== 'type' && verb !== 'jot down' && verb !== 'put down') return null
  return { text, style: block ? STYLE_OF[block] ?? 'paragraph' : 'paragraph' }
}

// "ask the brain what management said about margins", on the original transcript.
const ASK = /^ask\s+(?:(?:the\s+)?(?:brain|memory|institutional memory|library|research library)\s*)?(?:about\s+|whether\s+|if\s+)?[:,]?\s*([\s\S]{3,})$/i
const MEMORY_SEARCH = /^search\s+(?:the\s+)?(?:brain|memory|institutional memory|library|research library|reports)\s+(?:for\s+)?([\s\S]{2,})$/i

/** A question for Institutional Memory, with the user's own wording. */
export function parseMemoryAsk(transcript: string): Intent | null {
  let s = transcript.trim()
  for (let i = 0; i < 4 && LEAD.test(s); i++) s = s.replace(LEAD, '')
  const search = s.match(MEMORY_SEARCH)
  if (search) return { kind: 'search_memory', query: search[1].trim().replace(/[?.!]+$/, '') }
  const ask = s.match(ASK)
  return ask ? { kind: 'ask_memory', question: ask[1].trim() } : null
}

/** While dictating: control phrases, or text for the note. */
export type DictationStep =
  | { kind: 'stop' } | { kind: 'undo' }
  | { kind: 'text'; text: string; mode: 'continue' | 'paragraph' | 'bullet' }

export function parseDictation(transcript: string): DictationStep {
  const said = normalizeText(transcript)
  if (DICTATE_STOP.test(said) || said === 'stop' || said === 'done dictating') return { kind: 'stop' }
  if (UNDO.has(said)) return { kind: 'undo' }
  const m = transcript.trim().match(/^(new|next)\s+(paragraph|line|bullet(?: point)?|point)\b[\s,.:]*([\s\S]*)$/i)
  if (m) return { kind: 'text', text: m[3].trim(), mode: /bullet|point/i.test(m[2]) ? 'bullet' : 'paragraph' }
  return { kind: 'text', text: transcript.trim(), mode: 'continue' }
}

const NAV_VERB = /^(?:go to|goto|go|open up|open|show me|show|take me to|take me|navigate to|switch to|bring up|pull up|view|launch|jump to|head to|visit|load)\s+(.+)$/
const SEARCH_VERB = /^(?:search for|search|find|look up|lookup)\s+(.+)$/
// Any of these first words means the user is describing something to save.
const WRITE_VERB = /^(?:log|record|note|add|create an entry|new entry|capture|jot)\b/
const NEW_NOTE = /^(?:new|create|start|make)\s+(?:a\s+)?(?:new\s+)?(?:thinking board|board|note|thinking note)(?:\s+note)?(?:\s+(?:for|on)\s+(.+))?$/

function stripFiller(t: string): string {
  let s = t
  for (let changed = true; changed;) {
    changed = false
    for (const f of LEADING_FILLER) {
      if (s === f) return ''
      if (s.startsWith(f + ' ')) { s = s.slice(f.length + 1); changed = true }
    }
    for (const f of TRAILING_FILLER) {
      if (s.endsWith(' ' + f)) { s = s.slice(0, -(f.length + 1)); changed = true }
    }
  }
  return s
}

/** "the coverage page" -> "coverage"; "my watchlist" is kept as said, then retried without "my". */
function cleanTarget(t: string): string {
  return t.replace(/^(?:to\s+)?(?:the|a|an)\s+/, '').replace(/\s+(?:page|view|tab|screen|section|panel)$/, '').trim()
}

export function findDestination(target: string, destinations: Destination[]): Destination | undefined {
  const candidates = new Set([target, target.replace(/^my\s+/, ''), target.replace(/s$/, '')])
  for (const c of candidates) {
    const hit = destinations.find((d) => d.aliases.includes(c) || normalizeText(d.label) === c)
    if (hit) return hit
  }
  return undefined
}

/** A spoken ticker for a stock outside coverage: "stock a a p l" -> "AAPL". */
function tickerLike(t: string): string | null {
  const s = joinSpelledLetters(t).replace(/ /g, '')
  return /^[a-z][a-z0-9]{0,11}$/.test(s) ? s.toUpperCase() : null
}

// A stock match below this is a guess; fall through to the LLM rather than act on it.
const STOCK_MIN = 50
// For an utterance with no verb ("infosys"), demand a near-exact match.
const BARE_STOCK_MIN = 80

function resolveTarget(target: string, ctx: ParseContext): Intent | null {
  const dest = findDestination(target, ctx.destinations)
  if (dest) return { kind: 'navigate', destination: dest }

  // "TCS on the thinking board", "TCS notes", "TCS thinking board"
  const onBoard = target.match(/^(.+?)\s+(?:(?:on|in)\s+(?:the\s+)?)?(?:thinking board|thinking|notes?|board)$/)
  if (onBoard) {
    const m = matchStock(onBoard[1], ctx.stocks)
    if (m && m.score >= STOCK_MIN) return { kind: 'open_stock', stock: m.stock, surface: 'thinking' }
  }
  const onCoverage = target.match(/^(.+?)\s+(?:(?:on|in)\s+(?:the\s+)?)?coverage$/)
  if (onCoverage) {
    const m = matchStock(onCoverage[1], ctx.stocks)
    if (m && m.score >= STOCK_MIN) return { kind: 'open_stock', stock: m.stock, surface: 'coverage' }
  }

  // "stock TCS", "ticker AAPL", "TCS stock"
  const explicit = target.match(/^(?:stock|ticker|company|share)\s+(.+)$/) ?? target.match(/^(.+?)\s+(?:stock|shares?)$/)
  const query = explicit ? explicit[1] : target
  const m = matchStock(query, ctx.stocks)
  if (m && m.score >= STOCK_MIN) return { kind: 'open_stock', stock: m.stock }
  if (explicit) {
    const ticker = tickerLike(explicit[1])
    if (ticker) return { kind: 'open_ticker', ticker }
  }
  return null
}

export function parseCommand(transcript: string, ctx: ParseContext): Intent {
  const said = normalizeText(transcript)
  // Before filler is stripped: "ok" on its own is a yes, not filler.
  if (YES.has(said)) return { kind: 'confirm' }
  if (NO.has(said)) return { kind: 'cancel' }
  const t = stripFiller(said)
  if (!t) return { kind: 'llm' }

  if (YES.has(t)) return { kind: 'confirm' }
  if (NO.has(t)) return { kind: 'cancel' }
  if (HELP.has(t)) return { kind: 'help' }
  if (BACK.has(t)) return { kind: 'back' }
  if (FORWARD.has(t)) return { kind: 'forward' }
  if (DICTATE_START.test(t)) return { kind: 'dictate_start' }
  if (DICTATE_STOP.test(t)) return { kind: 'dictate_stop' }
  if (ctx.noteOpen && UNDO.has(t)) return { kind: 'undo' }
  if (ctx.noteOpen) {
    const w = parseNoteWrite(transcript)
    if (w) return { kind: 'note_write', ...w }
  }
  const memory = parseMemoryAsk(transcript)
  if (memory) return memory

  const newNote = t.match(NEW_NOTE)
  if (newNote) {
    if (!newNote[1]) return { kind: 'new_note' }
    const m = matchStock(newNote[1], ctx.stocks)
    return m && m.score >= STOCK_MIN ? { kind: 'new_note', stock: m.stock } : { kind: 'llm' }
  }

  const nav = t.match(NAV_VERB)
  if (nav) {
    const target = cleanTarget(nav[1])
    return resolveTarget(target, ctx) ?? { kind: 'llm' }
  }

  const search = t.match(SEARCH_VERB)
  if (search) {
    const q = cleanTarget(search[1])
    const m = matchStock(q, ctx.stocks)
    if (m && m.score >= BARE_STOCK_MIN) return { kind: 'open_stock', stock: m.stock }
    return { kind: 'search_stock', query: q }
  }

  // A bare "log" is the activity view; "log a call with ..." is a write for the LLM.
  if (WRITE_VERB.test(t)) {
    const dest = findDestination(cleanTarget(t), ctx.destinations)
    return dest ? { kind: 'navigate', destination: dest } : { kind: 'llm' }
  }

  // No verb: "recommendations", "matrix", "infosys".
  const bare = cleanTarget(t)
  const dest = findDestination(bare, ctx.destinations)
  if (dest) return { kind: 'navigate', destination: dest }
  const m = matchStock(bare, ctx.stocks)
  if (m && m.score >= BARE_STOCK_MIN) return { kind: 'open_stock', stock: m.stock }
  return { kind: 'llm' }
}
