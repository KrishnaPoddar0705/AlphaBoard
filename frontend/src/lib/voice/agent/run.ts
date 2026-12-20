import { api } from '@/lib/api'
import { supabase } from '@/lib/supabase'
import { noteSections } from '@/lib/voice/noteBridge'
import type { VoiceStock } from '@/lib/voice/stockMatch'
import { localDate } from '@/lib/voice/validate'
import { ghost } from './ghost'
import { perform, StepError, type AgentAction } from './perform'
import { pageText, takeSnapshot, type Snapshot } from './snapshot'

/**
 * The voice agent's loop: look at the screen, ask the backend (POST
 * /api/voice/agent/step, backend/app/voice_agent.py) for the next few actions, do them
 * with the ghost cursor, and look again -- until the model says done, asks the user
 * something, or the user says stop. Every click and keystroke is a real UI event as the
 * signed-in user, so a multi-step command ("open the ICICI note, pull the cash flow,
 * add it and publish to the log") runs through the same screens a person would use.
 */
const MAX_STEPS = 30
// Loops: the same step twice gets a warning, a third time ends the run. So does going
// back and forth between two steps (A, B, A, B) twice.
const WARN_REPEATS = 2
const GIVE_UP_REPEATS = 3
const MAX_NEW_LINES = 6

export interface AgentHooks {
  stocks: VoiceStock[]
  screen: () => string
  navigate: (path: string) => void
  /** A yes/no from the user before a destructive click. */
  confirm: (question: string) => Promise<boolean>
  /** A question for the user; null when they dropped it. */
  ask: (question: string) => Promise<string | null>
  onStatus: (status: string) => void
}

export type AgentOutcome =
  | { kind: 'done'; message: string }
  | { kind: 'ignored' }
  | { kind: 'stopped' }
  | { kind: 'failed'; message: string }

interface Step { status: string; actions: string; result: string }

async function token(): Promise<string | null> {
  const { data: { session } } = await supabase.auth.getSession()
  return session?.access_token ?? null
}

function failure(err: unknown, fallback: string): string {
  const e = err as { response?: { status?: number; data?: { detail?: string } } }
  if (e.response?.status === 401) return 'Your session expired. Reload the page.'
  if (e.response?.status === 429 || e.response?.status === 503) return e.response.data?.detail || fallback
  return e.response ? fallback : 'Could not reach the AlphaBoard voice service.'
}

/** For the always-on mic: was this phrase said to the app? False on any failure. */
export async function addressedToApp(transcript: string, screen: string, signal?: AbortSignal): Promise<boolean> {
  const t = await token()
  if (!t) return false
  try {
    const res = await api.post<{ addressed: boolean }>('/api/voice/agent/triage', { transcript: transcript.slice(0, 2000), screen },
      { headers: { Authorization: `Bearer ${t}` }, signal, timeout: 10_000 })
    return res.data.addressed === true
  } catch {
    return false
  }
}

/** How an action reads in the step history: names and where they sit, not this snapshot's ids. */
function describe(a: AgentAction, snap: Snapshot): string {
  const el = a.id ? snap.byId.get(a.id) : undefined
  const where = el?.line.match(/ in "([^"]+)"$/)?.[1]
  const name = a.id ? `"${el?.name.slice(0, 50) ?? a.id}"${where ? ` in "${where.slice(0, 40)}"` : ''}` : ''
  switch (a.type) {
    case 'click': return `click ${name}`
    case 'type': return `type "${(a.text ?? '').slice(0, 80)}" into ${name}${a.submit ? ' + Enter' : ''}`
    case 'select': return `select "${a.value}" in ${name}`
    case 'key': return `press ${a.key}`
    case 'scroll': return `scroll ${a.direction}${name ? ` in ${name}` : ''}`
    case 'navigate': return `navigate ${a.path}`
    case 'note_write': return `write in note${a.section ? ` under ${a.section}` : ''}: "${(a.text ?? '').slice(0, 80)}"`
    case 'wait': return `wait${a.gone ? ` until "${a.gone}" gone` : a.until ? ` until "${a.until}"` : ''}`
    default: return a.type
  }
}

const linesOf = (text: string) => new Set(text.split('\n').map((l) => l.trim()).filter((l) => l.length >= 3 && l.length <= 160))

/** What a step put on screen: a toast, a "Published" stamp, a dialog's title. The model's proof it worked. */
function newOnScreen(before: Set<string>): string {
  const fresh = [...linesOf(pageText())].filter((l) => !before.has(l)).slice(0, MAX_NEW_LINES)
  return fresh.length ? `new on screen: ${fresh.map((l) => `"${l.slice(0, 100)}"`).join(' | ')}` : 'nothing new appeared on screen'
}

const dialogsOpen = () => document.querySelectorAll('[role=dialog],[role=alertdialog],[role=menu],[role=listbox]').length

export async function runAgent(goal: string, hooks: AgentHooks, signal: AbortSignal): Promise<AgentOutcome> {
  const history: Step[] = []
  const repeats = new Map<string, number>()
  const signatures: string[] = []
  let cycles = 0
  try {
    for (let n = 0; n < MAX_STEPS; n++) {
      if (signal.aborted) return { kind: 'stopped' }
      const t = await token()
      if (!t) return { kind: 'failed', message: 'Not signed in yet. Reload and try again.' }
      const snap = takeSnapshot()
      const body = {
        goal: goal.slice(0, 2000), today: localDate(), url: location.pathname + location.search,
        screen: hooks.screen(), elements: snap.elements.slice(0, 40_000), text: snap.text,
        note_open: noteSections() !== null, note_sections: (noteSections() ?? []).slice(0, 40),
        stocks: hooks.stocks.slice(0, 300).map((s) => ({ ticker: s.ticker, name: s.name ?? '' })),
        history: history.slice(-14),
      }
      let reply: { status: string; actions: AgentAction[]; latency_ms?: number }
      try {
        const res = await api.post('/api/voice/agent/step', body, { headers: { Authorization: `Bearer ${t}` }, signal, timeout: 30_000 })
        reply = res.data
      } catch (err) {
        if (signal.aborted) return { kind: 'stopped' }
        return { kind: 'failed', message: failure(err, 'The voice agent failed. Try again.') }
      }
      if (import.meta.env.DEV) console.info(`[voice-agent] step ${n + 1} (${reply.latency_ms} ms)`, reply.status, reply.actions)
      if (signal.aborted) return { kind: 'stopped' }
      if (reply.status) hooks.onStatus(reply.status)

      const did: string[] = []
      let result = ''
      const shownBefore = linesOf(snap.text)
      for (let i = 0; i < reply.actions.length; i++) {
        const a = reply.actions[i]
        if (a.type === 'ignore') return n === 0 ? { kind: 'ignored' } : { kind: 'done', message: 'Done.' }
        if (a.type === 'done') return { kind: 'done', message: a.text || 'Done.' }
        if (a.type === 'ask') {
          ghost.rest()
          const answer = await hooks.ask(a.text || 'What should I do?')
          if (answer === null || signal.aborted) return { kind: 'stopped' }
          did.push(`asked "${a.text}"`)
          result = `the user answered: ${answer}`
          break
        }
        const before = { url: location.href, dialogs: dialogsOpen() }
        try {
          const note = await perform(a, { signal, navigate: hooks.navigate, confirm: hooks.confirm })
          did.push(describe(a, snap))
          if (note) result += `${result ? '; ' : ''}${note}`
          if (note.startsWith('the user said no')) break
        } catch (err) {
          if (signal.aborted) return { kind: 'stopped' }
          did.push(describe(a, snap))
          result = `failed: ${err instanceof StepError ? err.message : (err as Error)?.message || 'error'}`
          break
        }
        // The screen changed under the rest of the batch: look again first.
        if (i < reply.actions.length - 1 && (location.href !== before.url || dialogsOpen() !== before.dialogs)) {
          result += `${result ? '; ' : ''}screen changed, ${reply.actions.length - i - 1} later action(s) not run`
          break
        }
      }
      if (did.length && !result.startsWith('failed')) result += `${result ? '; ' : ''}${newOnScreen(shownBefore)}`
      const signature = did.join('; ')
      const times = (repeats.get(signature) ?? 0) + 1
      repeats.set(signature, times)
      signatures.push(signature)
      const k = signatures.length
      const backAndForth = k >= 4 && signatures[k - 1] === signatures[k - 3] && signatures[k - 2] === signatures[k - 4]
        && signatures[k - 1] !== signatures[k - 2]
      if (backAndForth) cycles++
      if (times >= GIVE_UP_REPEATS || cycles >= 2) {
        return { kind: 'failed', message: `I was going round in circles ("${reply.status || 'the same step'}"), so I stopped. Check the screen: it may already be done.` }
      }
      if (times >= WARN_REPEATS || backAndForth) {
        result += `${result ? '; ' : ''}LOOP: you ${backAndForth ? 'are going back and forth between the same two steps' : 'have done exactly this before'}. Do not repeat it. If the screen already shows the goal done, answer done now; otherwise try something different or answer done saying what is left`
      }
      history.push({ status: reply.status.slice(0, 200), actions: signature.slice(0, 3000), result: result.slice(0, 1500) })
    }
    return { kind: 'failed', message: `I stopped after ${MAX_STEPS} steps. Tell me what is left.` }
  } finally {
    ghost.rest()
  }
}
