import { api } from '@/lib/api'
import { supabase } from '@/lib/supabase'

/**
 * The assistant's spoken replies. Whether it speaks at all is a preference, kept in
 * localStorage; storage may be unavailable (private mode), which just means "on".
 */
const KEY = 'alphaboard-voice-speak'

export function speechOutputEnabled(): boolean {
  try { return localStorage.getItem(KEY) !== '0' } catch { return true }
}

export function setSpeechOutputEnabled(on: boolean) {
  try { localStorage.setItem(KEY, on ? '1' : '0') } catch { /* ignore */ }
}

// The always-on mic would otherwise hear the app's own voice. Speech recognised while
// the app is talking (or fetching what it is about to say), or just after, is dropped.
const ECHO_MS = 700
let quietAt = 0

/**
 * Replies are spoken in one professional voice from the server (POST /api/voice/speak,
 * backend/app/voice_tts.py), the same on every machine. The first time a phrase is said
 * it takes a couple of seconds to arrive; after that it is cached here and on the server.
 * If the server fails, the browser's best local voice says it instead.
 */
// One voice for everyone: Gemini's Algieba, smooth and professional.
const VOICE = 'Algieba'

const CACHE_LIMIT = 60
const audioCache = new Map<string, Promise<string>>()
let player: HTMLAudioElement | null = null
let seq = 0

function fetchVoice(text: string, voice: string): Promise<string> {
  const key = `${voice}|${text}`
  const hit = audioCache.get(key)
  if (hit) return hit
  const p = (async () => {
    const { data: { session } } = await supabase.auth.getSession()
    if (!session?.access_token) throw new Error('signed out')
    const res = await api.post<Blob>('/api/voice/speak', { text: text.slice(0, 400) },
      { headers: { Authorization: `Bearer ${session.access_token}` }, responseType: 'blob', timeout: 9000 })
    return URL.createObjectURL(res.data)
  })()
  audioCache.set(key, p)
  p.catch(() => audioCache.delete(key))
  while (audioCache.size > CACHE_LIMIT) {
    const [oldest, url] = audioCache.entries().next().value as [string, Promise<string>]
    audioCache.delete(oldest)
    void url.then((u) => URL.revokeObjectURL(u)).catch(() => {})
  }
  return p
}

/** Starts fetching a phrase that is about to be said, so it plays without the wait. */
export function prefetchSpeech(text: string) {
  if (text && speechOutputEnabled()) void fetchVoice(text, VOICE).catch(() => {})
}

let localVoice: SpeechSynthesisVoice | null | undefined
const PREFERRED = [/Microsoft (Aria|Jenny|Sonia|Libby) Online \(Natural\)/, /Google UK English Female/, /Samantha/, /Serena/,
  /Karen/, /Daniel/, /Google US English/]

function bestLocalVoice(): SpeechSynthesisVoice | null {
  if (localVoice !== undefined) return localVoice
  const voices = window.speechSynthesis?.getVoices() ?? []
  if (!voices.length) return null
  for (const re of PREFERRED) {
    const v = voices.find((x) => re.test(x.name))
    if (v) return (localVoice = v)
  }
  return (localVoice = voices.find((x) => x.lang.startsWith('en') && !x.localService) ?? voices.find((x) => x.lang.startsWith('en')) ?? null)
}

function speakLocally(text: string, my: number, onEnd?: () => void) {
  const synth = window.speechSynthesis
  const done = () => { if (my === seq) quietAt = Date.now() + ECHO_MS }
  if (!synth) { done(); onEnd?.(); return }
  const u = new SpeechSynthesisUtterance(text)
  const v = bestLocalVoice()
  if (v) u.voice = v
  u.rate = 1
  u.pitch = 1
  u.onend = () => { done(); onEnd?.() }
  // Cancelled by a newer command: that command owns what happens next.
  u.onerror = (e) => { done(); if (onEnd && e.error !== 'interrupted' && e.error !== 'canceled') onEnd() }
  synth.speak(u)
}

/** True while the app is speaking (or about to), and for a moment after. */
export function heardOwnVoice(): boolean {
  const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined
  return Boolean(synth?.speaking) || Boolean(player && !player.paused) || Date.now() < quietAt
}

/** Speaks `text`, cancelling anything still being said. `onEnd` runs even when muted. */
export function speak(text: string, onEnd?: () => void) {
  if (typeof window === 'undefined' || !speechOutputEnabled() || !text) { onEnd?.(); return }
  stopSpeaking()
  const my = ++seq
  quietAt = Number.MAX_SAFE_INTEGER
  fetchVoice(text, VOICE).then((url) => {
    if (my !== seq) return
    const a = new Audio(url)
    player = a
    a.onended = () => { if (my === seq) { quietAt = Date.now() + ECHO_MS; onEnd?.() } }
    a.play().catch(() => { if (my === seq) speakLocally(text, my, onEnd) })
  }).catch(() => { if (my === seq) speakLocally(text, my, onEnd) })
}

export function stopSpeaking() {
  seq++
  if (player) { player.pause(); player = null }
  if (typeof window !== 'undefined') window.speechSynthesis?.cancel()
  if (quietAt === Number.MAX_SAFE_INTEGER) quietAt = Date.now() + ECHO_MS
}

const WAKE_KEY = 'alphaboard-voice-wake'

/** "Only respond after 'Alpha'": off by default. */
export function wakeWordRequired(): boolean {
  try { return localStorage.getItem(WAKE_KEY) === '1' } catch { return false }
}

export function setWakeWordRequired(on: boolean) {
  try { localStorage.setItem(WAKE_KEY, on ? '1' : '0') } catch { /* ignore */ }
}
