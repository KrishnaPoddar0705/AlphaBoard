import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { parseCommand, parseDictation } from '@/lib/voice/parse'
import { activeNote, appendDictation, undoInNote } from '@/lib/voice/noteBridge'
import { normalizeText } from '@/lib/voice/stockMatch'
import { answerDecision, gate, isCommandLed } from '@/lib/voice/gate'
import { addressedToApp, runAgent } from '@/lib/voice/agent/run'
import { heardOwnVoice, prefetchSpeech, speak, stopSpeaking, wakeWordRequired } from '@/lib/voice/speak'
import { useSpeechRecognition } from './useSpeechRecognition'
import { useVoiceActions, type Outcome, type Pending } from './useVoiceActions'

export type VoiceStatus = 'idle' | 'listening' | 'thinking' | 'confirm' | 'question' | 'done' | 'error'

// How long an answer to the assistant's question is accepted without a command word.
const FOLLOW_UP_MS = 45_000

interface FollowUp { command: string; question: string; at: number }

/** The agent is waiting on the user: a question, or a yes/no before a destructive click. */
interface Waiting { kind: 'ask' | 'confirm'; resolve: (answer: string | null) => void }

const DROP_ANSWER = /^(?:never ?mind|cancel|stop|forget it|skip it|leave it)$/
// With a note open these stay instant (no agent): they switch the assistant's own mode.
const DICTATE_START = /^(?:alpha\s+)?(?:start|begin)\s+(?:dictating|dictation|taking notes)$|^(?:alpha\s+)?take notes$/
const NOTE_UNDO = /^(?:alpha\s+)?(?:undo|undo that|scratch that|take that back)$/

/**
 * The assistant's flow. The mic stays on from `startSession()` until `endSession()`;
 * every phrase heard passes the gate (lib/voice/gate.ts), so conversation in the room is
 * dropped and only commands addressed to the app run:
 * heard -> gate -> fast path (parse.ts), or the voice agent (lib/voice/agent/run.ts),
 * which works the UI itself with a ghost cursor, step by step, until the whole command
 * is done. Overheard phrases not led by a command word are first checked with a cheap
 * "was this said to the app?" call. While a write is pending, a spoken yes/no answers it; the
 * on-screen Confirm/Cancel buttons do the same. Typed commands skip the gate.
 */
export function useVoiceAssistant() {
  const actions = useVoiceActions()
  const navigate = useNavigate()
  const [status, setStatus] = useState<VoiceStatus>('idle')
  const [transcript, setTranscript] = useState('')
  const [message, setMessage] = useState('')
  const [pending, setPending] = useState<Pending | null>(null)
  const [saving, setSaving] = useState(false)
  const [dictating, setDictating] = useState(false)
  const dictatingRef = useRef(false)
  const pendingRef = useRef<Pending | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const busyRef = useRef(false)
  // Phrases heard while the AI is answering: handled next, in order (the last few only).
  const queueRef = useRef<string[]>([])
  const handleRef = useRef<(text: string, spoken: boolean) => Promise<void>>(async () => {})
  // The question the assistant asked, and the command it was about; the next reply answers it.
  const followRef = useRef<FollowUp | null>(null)
  const commandRef = useRef('')
  // The voice agent: its progress lines, whether it is running, and what it waits on.
  const [steps, setSteps] = useState<string[]>([])
  const [agentRunning, setAgentRunning] = useState(false)
  const agentRef = useRef<AbortController | null>(null)
  const waitRef = useRef<Waiting | null>(null)
  // The agent outlives renders; it reads the page label through this.
  const screenRef = useRef(actions.screen)
  useEffect(() => { screenRef.current = actions.screen }, [actions.screen])

  const setPendingBoth = (p: Pending | null) => { pendingRef.current = p; setPending(p) }
  const setDictatingBoth = (on: boolean) => { dictatingRef.current = on; setDictating(on) }

  /** Dictation: everything heard goes into the open note until "stop dictating". */
  const dictate = useCallback((text: string) => {
    const step = parseDictation(text)
    setTranscript(text)
    if (step.kind === 'stop') { setDictatingBoth(false); setStatus('done'); setMessage('Stopped dictating'); speak('Stopped dictating'); return }
    if (step.kind === 'undo') { setMessage(undoInNote() ? 'Undone' : 'Nothing to undo.'); return }
    const r = appendDictation(step.text, step.mode)
    if (!r.ok) { setDictatingBoth(false); setStatus('error'); setMessage(r.reason); return }
    setStatus('done')
    setMessage('Dictating. Say "stop dictating" when you are done.')
  }, [])

  const finish = useCallback((o: Outcome, quiet = false) => {
    setMessage(o.message)
    if (o.pending) {
      setPendingBoth(o.pending)
      setStatus('confirm')
      speak(`${o.message} Say yes or no.`)
      return
    }
    // A question ("Which stock?", "Buy or sell?") waits for the answer: spoken even in a
    // quiet room, and the next thing said is read as the reply, not as a new command.
    if (o.error && o.message.trim().endsWith('?')) {
      followRef.current = { command: commandRef.current, question: o.message, at: Date.now() }
      setStatus('question')
      speak(o.message)
      return
    }
    followRef.current = null
    setStatus(o.error ? 'error' : 'done')
    // Only short confirmations are spoken; help and "didn't get that" stay on screen.
    if (!quiet && o.message.length <= 60) speak(o.message)
  }, [])

  const confirm = useCallback(async () => {
    const p = pendingRef.current
    if (!p) return
    setSaving(true)
    setStatus('thinking')
    const o = await actions.runPending(p)
    setSaving(false)
    setPendingBoth(null)
    finish(o)
  }, [actions, finish])

  const cancel = useCallback(() => {
    if (!pendingRef.current) return
    setPendingBoth(null)
    finish({ message: 'Cancelled' })
  }, [finish])

  /** Stops the agent mid-run ("stop", Esc, the panel's Stop button). */
  const stopAgent = useCallback(() => {
    agentRef.current?.abort()
    waitRef.current?.resolve(null)
  }, [])

  /** Puts a question to the user and resolves with the next thing they say or type. */
  const waitFor = useCallback((kind: Waiting['kind'], question: string) => new Promise<string | null>((resolve) => {
    waitRef.current = { kind, resolve: (a) => { waitRef.current = null; resolve(a) } }
    setStatus('question')
    setMessage(question)
    speak(question)
  }), [])

  /** `spoken`: heard by the always-on mic, so it must pass the gate. */
  const handle = useCallback(async (text: string, spoken: boolean) => {
    if (spoken && heardOwnVoice()) return
    if (dictatingRef.current && !pendingRef.current) return dictate(text)
    const stocks = await actions.loadStocks()
    const intent = parseCommand(text, { destinations: actions.destinations, stocks, noteOpen: Boolean(activeNote()) })
    // The agent asked something: this is the answer, whatever it sounds like.
    const waiting = waitRef.current
    if (waiting) {
      setTranscript(text)
      if (waiting.kind === 'confirm') {
        if (intent.kind === 'confirm') waiting.resolve('yes')
        else if (intent.kind === 'cancel') waiting.resolve(null)
        else return
      } else waiting.resolve(DROP_ANSWER.test(normalizeText(text)) ? null : text)
      setStatus('thinking')
      return
    }
    if (agentRef.current && intent.kind === 'cancel') { setTranscript(text); stopAgent(); return }
    const follow = followRef.current && !pendingRef.current && Date.now() - followRef.current.at < FOLLOW_UP_MS
      ? followRef.current : null
    let decision = spoken
      ? gate(text, intent, { requireWake: wakeWordRequired(), pending: Boolean(pendingRef.current) })
      : intent.kind === 'llm' ? 'llm' : 'act'
    if (follow) {
      // An answer needs no command word. Only a clear new command ("open TCS") replaces the question.
      const answer = answerDecision(text, intent)
      if (answer === 'drop') {
        followRef.current = null
        setTranscript(text)
        return finish({ message: 'OK, dropped it.' })
      }
      decision = answer === 'act' ? 'act' : 'llm'
    }
    if (import.meta.env.DEV) console.info('[voice] heard', JSON.stringify(text), { decision, intent: intent.kind, noteOpen: Boolean(activeNote()), followUp: Boolean(follow) })
    if (decision === 'ignore') return

    // One AI call at a time; what is said meanwhile waits its turn rather than being lost.
    if (busyRef.current && spoken) {
      queueRef.current = [...queueRef.current, text].slice(-3)
      return
    }
    setTranscript(text)

    if (pendingRef.current) {
      if (intent.kind === 'confirm') return void confirm()
      if (intent.kind === 'cancel') return cancel()
      setStatus('confirm')
      setMessage('Say yes to save, or no to cancel.')
      return
    }

    followRef.current = null
    if (decision === 'act') { commandRef.current = text; return finish(await actions.runIntent(intent)) }

    if (activeNote()) {
      const said = normalizeText(text)
      if (DICTATE_START.test(said)) {
        setDictatingBoth(true)
        setStatus('done')
        setMessage('Dictating into the note. Say "new bullet", "new paragraph", "scratch that", or "stop dictating".')
        speak('Dictating')
        return
      }
      if (NOTE_UNDO.test(said)) return finish(undoInNote() ? { message: 'Undone' } : { message: 'Nothing to undo here.', error: true })
    }

    // The command so far, with each answer, so a second question keeps the whole context.
    const goal = follow ? `${follow.command}\n(asked "${follow.question}", answered "${text}")` : text
    commandRef.current = goal
    setStatus('thinking')
    busyRef.current = true
    abortRef.current?.abort()
    const ctrl = new AbortController()
    abortRef.current = ctrl
    try {
      // Overheard and not led by a command word: first, a cheap "was that said to the app?".
      if (spoken && !follow && !isCommandLed(text) && !(await addressedToApp(text, screenRef.current, ctrl.signal))) {
        if (!ctrl.signal.aborted) { setStatus('done'); setTranscript('') }
        return
      }
      if (ctrl.signal.aborted) return
      agentRef.current = ctrl
      setAgentRunning(true)
      setSteps([])
      setMessage('On it')
      speak('On it.')
      const outcome = await runAgent(goal, {
        stocks,
        screen: () => screenRef.current,
        navigate: (path) => navigate(path),
        confirm: async (q) => (await waitFor('confirm', q)) !== null,
        ask: (q) => waitFor('ask', q),
        onStatus: (line) => { setSteps((prev) => [...prev, line].slice(-12)); setMessage(line); setStatus('thinking') },
      }, ctrl.signal)
      if (outcome.kind === 'ignored') { setStatus('done'); setTranscript(''); setMessage(''); return }
      if (outcome.kind === 'stopped') return finish({ message: 'Stopped' })
      if (outcome.kind === 'failed') return finish({ message: outcome.message, error: true })
      followRef.current = null
      setStatus('done')
      setMessage(outcome.message)
      speak(outcome.message.slice(0, 300))
    } catch (err) {
      if (ctrl.signal.aborted) return
      finish({ message: err instanceof Error ? err.message : 'Something went wrong.', error: true }, spoken)
    } finally {
      if (agentRef.current === ctrl) { agentRef.current = null; setAgentRunning(false) }
      if (abortRef.current === ctrl) {
        busyRef.current = false
        const next = queueRef.current.shift()
        if (next) setTimeout(() => { void handleRef.current(next, true) }, 0)
      }
    }
  }, [actions, cancel, confirm, dictate, finish, navigate, stopAgent, waitFor])

  useEffect(() => { handleRef.current = handle }, [handle])
  const onFinal = useCallback((text: string) => { void handle(text, true) }, [handle])
  const onError = useCallback((msg: string) => {
    // A pending write survives a mic problem; the buttons still work.
    setStatus(pendingRef.current ? 'confirm' : 'error')
    setMessage(msg)
  }, [])

  const speech = useSpeechRecognition({ onFinal, onError })

  /** Mic on until endSession(): the panel's close button, the mic button or Esc. */
  const startSession = useCallback(() => {
    stopSpeaking()
    actions.prefetch()
    for (const phrase of ['On it.', 'Stopped', 'Done.']) prefetchSpeech(phrase)
    setTranscript('')
    setMessage('')
    setStatus('listening')
    speech.startSession()
  }, [actions, speech])

  /** Typed input, for browsers without speech recognition and for quiet rooms. */
  const submitText = useCallback((text: string) => { if (text.trim()) void handle(text.trim(), false) }, [handle])

  const reset = useCallback(() => {
    speech.endSession()
    stopSpeaking()
    abortRef.current?.abort()
    stopAgent()
    busyRef.current = false
    queueRef.current = []
    followRef.current = null
    setDictatingBoth(false)
    setPendingBoth(null)
    setStatus('idle')
    setTranscript('')
    setMessage('')
  }, [speech, stopAgent])

  // The mic stops if the component goes away (sign-out, leaving the app layout).
  const endRef = useRef(speech.endSession)
  useEffect(() => { endRef.current = speech.endSession }, [speech.endSession])
  useEffect(() => () => endRef.current(), [])

  return {
    status, transcript: speech.interim || transcript, message, pending, saving, dictating,
    listening: speech.listening, active: speech.session, startSession, submitText, confirm, cancel, reset,
    steps, agentRunning, stopAgent,
  }
}
