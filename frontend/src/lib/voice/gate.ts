import { normalizeText } from './stockMatch'
import type { Intent } from './parse'

/**
 * Decides whether something heard while the mic is always on was said *to the app*.
 *
 * The browser cannot tell voices apart, so this goes by what was said:
 * - "Alpha ..." / "Hey Alpha ..." / "AlphaBoard ..." is always addressed to the app.
 * - Otherwise it must start with a command verb ("open TCS", "log a call with ...").
 *   A bare stock or page name ("...Infosys had a rough quarter...") is conversation.
 * - With `requireWake` on, only "Alpha ..." counts.
 * - While a save waits for confirmation, a plain yes/no is accepted too.
 *
 * Commands the fast path resolved run at once; verb-led ones it could not resolve go to
 * the LLM, which is told the mic is always on and may still answer `ignore`.
 */
export type GateDecision = 'act' | 'llm' | 'ignore'

export const WAKE = /^(?:(?:hey|ok|okay|hi)\s+)?(?:alpha\s*board|alpha)\b\s*/

const POLITE = '(?:(?:please|can you|could you|would you|will you|let s|lets|i want to|i d like to|i would like to|just)\\s+)*'
const VERBS = [
  'go', 'goto', 'open', 'show', 'take me', 'navigate', 'switch', 'bring up', 'pull up', 'view', 'launch', 'jump',
  'head', 'visit', 'load', 'search', 'find', 'look up', 'lookup', 'log', 'record', 'note down', 'add', 'create',
  'start', 'make', 'new', 'capture', 'jot', 'go back', 'back', 'forward', 'help', 'what can i say', 'what can you do',
  'write', 'type', 'insert', 'put down', 'dictate', 'begin', 'stop dictating', 'end dictation', 'undo', 'scratch that',
  'delete that', 'run', 'generate', 'buy', 'sell', 'save',
]
const COMMAND_START = new RegExp(`^${POLITE}(?:${VERBS.join('|')})\\b`)

export function isWoken(transcript: string): boolean {
  return WAKE.test(normalizeText(transcript))
}

// On Institutional Memory, a spoken question is a command: "what did management say about margins".
const QUESTION_START = new RegExp(`^${POLITE}(?:what|how|why|when|who|whom|which|where|is|are|was|were|does|did|do|has|have|can|could|should|would|will|summari[sz]e|compare|tell me|explain|list|give me|show me)\\b`)

export function gate(transcript: string, intent: Intent, opts: { requireWake: boolean; pending: boolean; questions?: boolean }): GateDecision {
  const said = normalizeText(transcript)
  if (!said) return 'ignore'
  const woken = WAKE.test(said)

  if (opts.pending && (intent.kind === 'confirm' || intent.kind === 'cancel')) return 'act'
  if (opts.requireWake && !woken) return 'ignore'

  const rest = woken ? said.replace(WAKE, '') : said
  if (!rest) return 'ignore'
  // A lone yes/no with nothing waiting is someone else's conversation.
  if (intent.kind === 'confirm' || intent.kind === 'cancel') return 'ignore'
  if (!woken && !COMMAND_START.test(rest) && !(opts.questions && QUESTION_START.test(rest))) return 'ignore'
  return intent.kind === 'llm' ? 'llm' : 'act'
}

/**
 * Right after the assistant asked a question, what was said is the answer: it needs no
 * command word and goes to the LLM with the question. "Never mind" drops the question;
 * only a clear new command the fast path knows ("open TCS") replaces it.
 */
export function answerDecision(transcript: string, intent: Intent): 'drop' | 'act' | 'answer' {
  if (intent.kind === 'cancel') return 'drop'
  return gate(transcript, intent, { requireWake: false, pending: false }) === 'act' ? 'act' : 'answer'
}
