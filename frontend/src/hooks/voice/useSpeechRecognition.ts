import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * The browser's own speech-to-text (Web Speech API), with interim results.
 *
 * No library: Chrome, Edge and Safari ship SpeechRecognition (Chrome and Edge as
 * webkitSpeechRecognition, sending audio to their vendor's service). Firefox does not,
 * and `supported` is false there -- the caller hides the mic and says why.
 *
 * A finished phrase is delivered the moment the engine marks it final, not on the later
 * `end` event, which saves a few hundred ms per command.
 */

// lib.dom has the result types but not the recognizer itself.
interface RecognitionEvent {
  resultIndex: number
  results: SpeechRecognitionResultList
}
interface RecognitionErrorEvent {
  error: string
}
interface Recognizer {
  lang: string
  continuous: boolean
  interimResults: boolean
  maxAlternatives: number
  onresult: ((e: RecognitionEvent) => void) | null
  onerror: ((e: RecognitionErrorEvent) => void) | null
  onend: (() => void) | null
  start(): void
  stop(): void
  abort(): void
}
type RecognizerCtor = new () => Recognizer

function recognizerCtor(): RecognizerCtor | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as { SpeechRecognition?: RecognizerCtor; webkitSpeechRecognition?: RecognizerCtor }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null
}

export const speechSupported = () => recognizerCtor() !== null

const ERRORS: Record<string, string> = {
  'not-allowed': 'Microphone access is blocked. Allow it in the browser settings.',
  'service-not-allowed': 'Speech recognition is turned off in this browser.',
  'no-speech': "I didn't hear anything.",
  'audio-capture': 'No microphone found.',
  network: "Couldn't reach the browser's speech service.",
}

function speechLang(): string {
  const lang = typeof navigator !== 'undefined' ? navigator.language : ''
  return lang.toLowerCase().startsWith('en') ? lang : 'en-US'
}

// Errors that a restart cannot fix: stop the session and say why.
const FATAL = new Set(['not-allowed', 'service-not-allowed', 'audio-capture'])
// Below this the engine is guessing (Chrome reports 0..1; Safari reports 0 = unknown).
const MIN_CONFIDENCE = 0.35
const RESTART_MS = 250
const MAX_QUICK_RESTARTS = 5

interface Options {
  onFinal: (transcript: string) => void
  onError: (message: string) => void
}

/**
 * Two modes:
 * - `start()`: one utterance (ends on the first pause), as before.
 * - `startSession()`: always on. Listens continuously, hands over each finished phrase,
 *   and restarts itself whenever the browser ends recognition (silence, its ~1 minute
 *   cap, a network blip, the tab coming back into view), until `endSession()`.
 */
export function useSpeechRecognition({ onFinal, onError }: Options) {
  const [listening, setListening] = useState(false)
  const [session, setSession] = useState(false)
  const [interim, setInterim] = useState('')
  const recRef = useRef<Recognizer | null>(null)
  const deliveredRef = useRef(false)
  const sessionRef = useRef(false)
  const restartRef = useRef<{ timer: ReturnType<typeof setTimeout> | null; quick: number; last: number }>({ timer: null, quick: 0, last: 0 })
  // Latest callbacks without restarting the recognizer when the parent re-renders.
  const cbRef = useRef({ onFinal, onError })
  useEffect(() => { cbRef.current = { onFinal, onError } }, [onFinal, onError])

  const clearRestart = () => {
    if (restartRef.current.timer) clearTimeout(restartRef.current.timer)
    restartRef.current.timer = null
  }

  // The restart timer calls the latest `run` through this ref.
  const runRef = useRef<(continuous: boolean) => void>(() => {})

  const run = useCallback((continuous: boolean) => {
    const Ctor = recognizerCtor()
    if (!Ctor) { cbRef.current.onError('Voice commands need Chrome, Edge or Safari.'); return }
    recRef.current?.abort()
    const rec = new Ctor()
    rec.lang = speechLang()
    rec.continuous = continuous
    rec.interimResults = true
    rec.maxAlternatives = 1
    deliveredRef.current = false
    const handed = new Set<number>()

    rec.onresult = (e) => {
      if (continuous) {
        let pendingText = ''
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const r = e.results[i]
          if (!r.isFinal) { pendingText += r[0].transcript; continue }
          if (handed.has(i)) continue
          handed.add(i)
          restartRef.current.quick = 0
          const text = r[0].transcript.trim()
          const conf = r[0].confidence
          if (text && !(conf > 0 && conf < MIN_CONFIDENCE)) cbRef.current.onFinal(text)
        }
        setInterim(pendingText.trim())
        return
      }
      let text = ''
      let final = false
      for (let i = 0; i < e.results.length; i++) {
        text += e.results[i][0].transcript
        if (e.results[i].isFinal) final = true
      }
      setInterim(text)
      if (final && !deliveredRef.current && text.trim()) {
        deliveredRef.current = true
        rec.stop()
        cbRef.current.onFinal(text.trim())
      }
    }
    rec.onerror = (e) => {
      if (e.error === 'aborted') return
      if (continuous && !FATAL.has(e.error)) return   // silence or a blip: onend restarts
      deliveredRef.current = true
      if (continuous) { sessionRef.current = false; setSession(false) }
      cbRef.current.onError(ERRORS[e.error] ?? 'Speech recognition failed.')
    }
    rec.onend = () => {
      if (recRef.current === rec) recRef.current = null
      setInterim('')
      if (continuous && sessionRef.current) {
        // A background tab can't listen; the visibility handler restarts it.
        if (document.hidden) return
        // Back off if the browser keeps ending at once (e.g. offline), then keep trying.
        const r = restartRef.current
        const now = Date.now()
        r.quick = now - r.last < 2000 ? r.quick + 1 : 0
        r.last = now
        clearRestart()
        r.timer = setTimeout(() => { if (sessionRef.current) runRef.current(true) }, r.quick >= MAX_QUICK_RESTARTS ? 3000 : RESTART_MS)
        return
      }
      setListening(false)
      if (!continuous && !deliveredRef.current) cbRef.current.onError("I didn't catch that.")
    }

    recRef.current = rec
    setInterim('')
    try {
      rec.start()
      setListening(true)
    } catch {
      recRef.current = null
      if (continuous) { sessionRef.current = false; setSession(false) }
      setListening(false)
      cbRef.current.onError('Could not start the microphone.')
    }
  }, [])

  useEffect(() => { runRef.current = run }, [run])

  const start = useCallback(() => run(false), [run])

  const startSession = useCallback(() => {
    sessionRef.current = true
    setSession(true)
    restartRef.current.quick = 0
    run(true)
  }, [run])

  const endSession = useCallback(() => {
    sessionRef.current = false
    setSession(false)
    clearRestart()
    deliveredRef.current = true
    recRef.current?.abort()
    recRef.current = null
    setListening(false)
    setInterim('')
  }, [])

  // Browsers stop recognition in a background tab; pick up again when it is back.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible' && sessionRef.current && !recRef.current) run(true)
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [run])

  /** Ends listening and lets the engine deliver what it heard (push-to-talk release). */
  const stop = useCallback(() => { recRef.current?.stop() }, [])

  /** Ends listening and discards the audio. */
  const abort = useCallback(() => {
    if (sessionRef.current) return endSession()
    deliveredRef.current = true
    recRef.current?.abort()
    recRef.current = null
    setListening(false)
  }, [endSession])

  useEffect(() => () => {
    sessionRef.current = false
    clearRestart()
    recRef.current?.abort()
  }, [])

  return { listening, session, interim, start, stop, abort, startSession, endSession }
}
