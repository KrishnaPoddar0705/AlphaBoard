/**
 * The ghost cursor's state: where it is, what it is doing, and the box it is aiming at.
 * A tiny external store (useSyncExternalStore in components/voice/VoiceCursor.tsx), so
 * the agent can drive it from plain async code and await each move.
 */
export interface GhostRect { x: number; y: number; w: number; h: number }

export interface GhostState {
  visible: boolean
  x: number
  y: number
  /** Length of the current move; the cursor eases over it. */
  ms: number
  label: string
  /** Bumped on every click, to replay the press ripple. */
  presses: number
  /** The element being worked on, outlined. */
  target: GhostRect | null
}

let state: GhostState = { visible: false, x: 0, y: 0, ms: 0, label: '', presses: 0, target: null }
const subscribers = new Set<() => void>()
let hideTimer: ReturnType<typeof setTimeout> | null = null

function set(patch: Partial<GhostState>) {
  state = { ...state, ...patch }
  subscribers.forEach((fn) => fn())
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()))
const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

export const ghost = {
  get: () => state,
  subscribe(fn: () => void) {
    subscribers.add(fn)
    return () => { subscribers.delete(fn) }
  },

  /** Glides to (x, y), resolving when it arrives. Appears from the mic button the first time. */
  async moveTo(x: number, y: number, label = state.label) {
    if (hideTimer) { clearTimeout(hideTimer); hideTimer = null }
    if (!state.visible) {
      set({ visible: true, x: window.innerWidth - 48, y: window.innerHeight - 48, ms: 0, label })
      await frame(); await frame()
    }
    const ms = reducedMotion() ? 0 : Math.round(Math.min(850, Math.max(260, 220 + Math.hypot(x - state.x, y - state.y) * 0.45)))
    set({ x, y, ms, label })
    await sleep(ms + 40)
  },

  /** The press: a ripple at the tip, long enough to be seen before the page reacts. */
  async press() {
    set({ presses: state.presses + 1 })
    await sleep(reducedMotion() ? 0 : 160)
  },

  say(label: string) { set({ label }) },
  aim(target: GhostRect | null) { set({ target }) },

  /** Fades out after a short pause, unless it is used again. */
  rest(delay = 1400) {
    if (hideTimer) clearTimeout(hideTimer)
    set({ target: null })
    hideTimer = setTimeout(() => { set({ visible: false, label: '' }); hideTimer = null }, delay)
  },
}
