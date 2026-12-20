/**
 * Short spoken confirmations through the browser's speechSynthesis. A preference, kept in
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
// the app is talking, or just after, is dropped (see heardOwnVoice).
const ECHO_MS = 700
let quietAt = 0

/** True while the app is speaking, and for a moment after. */
export function heardOwnVoice(): boolean {
  const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined
  return Boolean(synth?.speaking) || Date.now() < quietAt
}

/** Speaks `text`, cancelling anything still being said. `onEnd` runs even when muted. */
export function speak(text: string, onEnd?: () => void) {
  const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined
  if (!synth || !speechOutputEnabled() || !text) { onEnd?.(); return }
  synth.cancel()
  const u = new SpeechSynthesisUtterance(text)
  u.rate = 1.1
  quietAt = Number.MAX_SAFE_INTEGER
  const done = () => { quietAt = Date.now() + ECHO_MS }
  u.onend = () => { done(); onEnd?.() }
  // Cancelled by a newer command: that command owns what happens next.
  u.onerror = (e) => { done(); if (onEnd && e.error !== 'interrupted' && e.error !== 'canceled') onEnd() }
  synth.speak(u)
}

export function stopSpeaking() {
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
