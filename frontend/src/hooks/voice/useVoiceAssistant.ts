import { useCallback, useEffect, useRef, useState } from 'react'
import { parseCommand, parseDictation } from '@/lib/voice/parse'
import { activeNote, appendDictation, noteSections, undoInNote } from '@/lib/voice/noteBridge'
import { pendingQuestion } from '@/lib/voice/writes'
import { answerDecision, gate } from '@/lib/voice/gate'
import { interpret } from '@/lib/voice/interpret'
import { heardOwnVoice, speak, stopSpeaking, wakeWordRequired } from '@/lib/voice/speak'
import { useSpeechRecognition } from './useSpeechRecognition'
import { useVoiceActions, type Outcome, type Pending } from './useVoiceActions'

export type VoiceStatus = 'idle' | 'listening' | 'thinking' | 'confirm' | 'question' | 'done' | 'error'

// How long an answer to the assistant's question is accepted without a command word.
const FOLLOW_UP_MS = 45_000

interface FollowUp { command: string; question: string; at: number }

/**
 * The assistant's flow. The mic stays on from `startSession()` until `endSession()`;
 * every phrase heard passes the gate (lib/voice/gate.ts), so conversation in the room is
 * dropped and only commands addressed to the app run:
 * heard -> gate -> fast path (parse.ts) or LLM (told the mic is always on) -> act, or
 * ask to confirm a write. While a write is pending, a spoken yes/no answers it; the
 * on-screen Confirm/Cancel buttons do the same. Typed commands skip the gate.
 */
export function useVoiceAssistant() {
  const actions = useVoiceActions()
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

  /** `spoken`: heard by the always-on mic, so it must pass the gate. */
  const handle = useCallback(async (text: string, spoken: boolean) => {
    if (spoken && heardOwnVoice()) return
    if (dictatingRef.current && !pendingRef.current) return dictate(text)
    const stocks = await actions.loadStocks()
    const intent = parseCommand(text, { destinations: actions.destinations, stocks, noteOpen: Boolean(activeNote()) })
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

    // The command so far, with each answer, so a second question keeps the whole context.
    commandRef.current = follow ? `${follow.command}\n(asked "${follow.question}", answered "${text}")` : text
    setStatus('thinking')
    busyRef.current = true
    abortRef.current?.abort()
    const ctrl = new AbortController()
    abortRef.current = ctrl
    try {
      const sectors = Array.from(new Set(stocks.map((x) => x.sector).filter((x): x is string => !!x)))
      const result = await interpret(text, {
        destinations: actions.destinations, stocks, screen: actions.screen,
        // An answer to the assistant's own question is addressed to it, even overheard.
        ambient: spoken && !follow,
        noteSections: noteSections(), sectors, canBrief: actions.canBrief,
        followUp: follow ? { command: follow.command, question: follow.question } : undefined,
      }, ctrl.signal)
      if (ctrl.signal.aborted) return
      if (result.kind === 'ignore') { setStatus('done'); setTranscript(''); return }
      if (result.kind === 'clarify') return finish({ message: result.message, error: true }, spoken)
      if (result.kind === 'log_entry') {
        const pending: Pending = { kind: 'log_entry', draft: await actions.prepareLog(result.draft) }
        if (ctrl.signal.aborted) return
        return finish({ message: pendingQuestion(pending), pending })
      }
      if (result.kind === 'write') {
        const o = await actions.prepareWrite(result.request, stocks)
        if (ctrl.signal.aborted) return
        return finish(o, spoken && !o.pending && !o.error)
      }
      if (result.intent.kind === 'dictate_start') {
        if (!activeNote()) return finish({ message: 'Open a Thinking Board note first.', error: true })
        setDictatingBoth(true)
        setStatus('done')
        setMessage('Dictating into the note. Say "new bullet", "new paragraph", "scratch that", or "stop dictating".')
        speak('Dictating')
        return
      }
      if (result.intent.kind === 'dictate_stop') { setDictatingBoth(false); return finish({ message: 'Stopped dictating' }) }
      finish(await actions.runIntent(result.intent))
    } catch (err) {
      if (ctrl.signal.aborted) return
      finish({ message: err instanceof Error ? err.message : 'Something went wrong.', error: true }, spoken)
    } finally {
      if (abortRef.current === ctrl) {
        busyRef.current = false
        const next = queueRef.current.shift()
        if (next) setTimeout(() => { void handleRef.current(next, true) }, 0)
      }
    }
  }, [actions, cancel, confirm, dictate, finish])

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
    busyRef.current = false
    queueRef.current = []
    followRef.current = null
    setDictatingBoth(false)
    setPendingBoth(null)
    setStatus('idle')
    setTranscript('')
    setMessage('')
  }, [speech])

  // The mic stops if the component goes away (sign-out, leaving the app layout).
  const endRef = useRef(speech.endSession)
  useEffect(() => { endRef.current = speech.endSession }, [speech.endSession])
  useEffect(() => () => endRef.current(), [])

  return {
    status, transcript: speech.interim || transcript, message, pending, saving, dictating,
    listening: speech.listening, active: speech.session, startSession, submitText, confirm, cancel, reset,
  }
}
