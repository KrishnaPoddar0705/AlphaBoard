import { normalizeText } from './stockMatch'
import type { Intent } from './parse'

/**
 * Decides what happens to something heard while the mic is always on. The AI decides
 * whether it was meant for the app; this only keeps obvious non-commands from costing a
 * call, and keeps instant commands instant.
 *
 * - Verb-led ("open TCS", "go to recommendations") or "Alpha ..." that the fast path
 *   resolves: run at once, no AI.
 * - Everything else with two or more words: to the AI, which is told the mic is always
 *   on and answers `ignore` for conversation. A bare stock or page name said in passing
 *   is never acted on by the fast path; the AI judges it in context.
 * - Dropped here: silence, one-word fillers ("hmm", "okay"), a lone yes/no with nothing
 *   waiting for it, and -- with `requireWake` on -- anything not starting with "Alpha".
 * - While a save waits for confirmation, a plain yes/no is accepted.
 */
export type GateDecision = 'act' | 'llm' | 'ignore'

export const WAKE = /^(?:(?:hey|ok|okay|hi)\s+)?(?:alpha\s*board|alpha)\b\s*/

const POLITE = '(?:(?:please|can you|could you|would you|will you|let s|lets|i want to|i d like to|i would like to|just)\\s+)*'
const VERBS = [
  'go', 'goto', 'open', 'show', 'take me', 'navigate', 'switch', 'bring up', 'pull up', 'view', 'launch', 'jump',
  'head', 'visit', 'load', 'search', 'find', 'look up', 'lookup', 'log', 'record', 'note down', 'add', 'create',
  'start', 'make', 'new', 'capture', 'jot', 'go back', 'back', 'forward', 'help', 'what can i say', 'what can you do',
  'write', 'type', 'insert', 'put down', 'dictate', 'begin', 'stop dictating', 'end dictation', 'undo', 'scratch that',
  'delete that', 'run', 'generate', 'buy', 'sell', 'save', 'ask', 'take notes',
  'pull', 'publish', 'fill', 'put', 'click', 'select', 'choose', 'upload',
]
const COMMAND_START = new RegExp(`^${POLITE}(?:${VERBS.join('|')})\\b`)

export function isWoken(transcript: string): boolean {
  return WAKE.test(normalizeText(transcript))
}

/** Starts with "Alpha" or a command verb: plainly said to the app, no need to check. */
export function isCommandLed(transcript: string): boolean {
  const said = normalizeText(transcript)
  return WAKE.test(said) || COMMAND_START.test(said)
}

export function gate(transcript: string, intent: Intent, opts: { requireWake: boolean; pending: boolean }): GateDecision {
  const said = normalizeText(transcript)
  if (!said) return 'ignore'
  const woken = WAKE.test(said)

  if (opts.pending && (intent.kind === 'confirm' || intent.kind === 'cancel')) return 'act'
  if (opts.requireWake && !woken) return 'ignore'

  const rest = woken ? said.replace(WAKE, '') : said
  if (!rest) return 'ignore'
  // A lone yes/no with nothing waiting is someone else's conversation.
  if (intent.kind === 'confirm' || intent.kind === 'cancel') return 'ignore'
  if (woken || COMMAND_START.test(rest)) return intent.kind === 'llm' ? 'llm' : 'act'
  // Not led by a command: the AI decides. One word on its own is a filler, not a command.
  return rest.split(' ').length >= 2 ? 'llm' : 'ignore'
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
