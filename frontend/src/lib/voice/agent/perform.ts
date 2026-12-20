import { activeNote, typeIntoNote, type NoteStyle } from '@/lib/voice/noteBridge'
import { ghost } from './ghost'
import { elementById, nameOf, pageText } from './snapshot'

/**
 * Runs one agent action on the real page, the way a person would: the ghost cursor
 * glides to the element, then real pointer, mouse and keyboard events fire on it, so
 * React handlers, Radix menus, forms and links behave exactly as for a click. Typing
 * goes in a character (or a few) at a time through the input's native value setter, the
 * only way React's onChange sees a change made from outside.
 */
export interface AgentAction {
  type: 'click' | 'type' | 'select' | 'key' | 'scroll' | 'navigate' | 'note_write' | 'wait' | 'ask' | 'done' | 'ignore'
  id?: string
  text?: string
  value?: string
  clear?: boolean
  submit?: boolean
  key?: string
  path?: string
  section?: string
  style?: NoteStyle
  direction?: 'up' | 'down'
  ms?: number
  until?: string
  gone?: string
}

export interface PerformContext {
  signal: AbortSignal
  navigate: (path: string) => void
  /** Asks the user before a destructive click; false means "no". */
  confirm: (question: string) => Promise<boolean>
}

// Clicks that need a spoken yes first, whatever the model decided.
const DANGER = /\b(delete|remove|archive|discard|sign ?out|log ?out|revoke|leave (?:team|organi[sz]ation)|close position|reset)\b/i
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

class StepError extends Error {}

function abortable(signal: AbortSignal) {
  if (signal.aborted) throw new StepError('stopped')
}

function find(id?: string): HTMLElement {
  const el = id ? elementById(id) : null
  if (!el || !el.isConnected) throw new StepError(`element ${id ?? '?'} is no longer on screen`)
  return el
}

/** Waits until the page stops changing (React commits, data arriving), at most `max` ms. */
export function settle(quiet = 300, max = 2500): Promise<void> {
  return new Promise((resolve) => {
    let timer: ReturnType<typeof setTimeout>
    const finish = () => { obs.disconnect(); clearTimeout(timer); clearTimeout(cap); resolve() }
    const obs = new MutationObserver((records) => {
      if (records.every((r) => (r.target as Element).closest?.('[data-voice-ui]') ?? r.target.parentElement?.closest('[data-voice-ui]'))) return
      clearTimeout(timer)
      timer = setTimeout(finish, quiet)
    })
    obs.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true })
    timer = setTimeout(finish, quiet)
    const cap = setTimeout(finish, max)
  })
}

/** Scrolls the element into view if needed and returns its centre. */
async function reveal(el: HTMLElement) {
  let r = el.getBoundingClientRect()
  if (r.top < 0 || r.bottom > window.innerHeight || r.left < 0 || r.right > window.innerWidth) {
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' })
    await sleep(380)
    r = el.getBoundingClientRect()
  }
  ghost.aim({ x: r.left, y: r.top, w: r.width, h: r.height })
  return { x: r.left + Math.min(r.width / 2, 40), y: r.top + r.height / 2 }
}

/** The full event sequence of a left click, on the element itself. */
export function fireClick(el: HTMLElement, x: number, y: number) {
  const base = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, view: window }
  const ptr = { ...base, pointerId: 1, pointerType: 'mouse', isPrimary: true }
  el.dispatchEvent(new PointerEvent('pointerover', ptr))
  el.dispatchEvent(new PointerEvent('pointerenter', { ...ptr, bubbles: false }))
  el.dispatchEvent(new MouseEvent('mouseover', base))
  el.dispatchEvent(new PointerEvent('pointermove', ptr))
  const down = el.dispatchEvent(new PointerEvent('pointerdown', { ...ptr, button: 0, buttons: 1 }))
  const mdown = el.dispatchEvent(new MouseEvent('mousedown', { ...base, button: 0, buttons: 1, detail: 1 }))
  // A real mousedown moves focus; a synthetic one does not, unless done here.
  if (down && mdown && typeof el.focus === 'function') el.focus({ preventScroll: true })
  el.dispatchEvent(new PointerEvent('pointerup', { ...ptr, button: 0, buttons: 0 }))
  el.dispatchEvent(new MouseEvent('mouseup', { ...base, button: 0, detail: 1 }))
  el.dispatchEvent(new MouseEvent('click', { ...base, button: 0, detail: 1 }))
}

/** Moves the cursor there and clicks. Used by the fast path for sidebar links too. */
export async function ghostClick(el: HTMLElement, label: string) {
  const at = await reveal(el)
  await ghost.moveTo(at.x, at.y, label)
  await ghost.press()
  fireClick(el, at.x, at.y)
  ghost.aim(null)
}

function keyEvent(el: Element, type: 'keydown' | 'keyup', key: string) {
  const code = key.length === 1 ? (/[a-z]/i.test(key) ? `Key${key.toUpperCase()}` : /\d/.test(key) ? `Digit${key}` : key === ' ' ? 'Space' : '') : key
  return el.dispatchEvent(new KeyboardEvent(type, { key, code, bubbles: true, cancelable: true, composed: true }))
}

export function pressKey(key: string) {
  const el = (document.activeElement as HTMLElement | null) ?? document.body
  const k = key === 'Space' ? ' ' : key
  const allowed = keyEvent(el, 'keydown', k)
  keyEvent(el, 'keyup', k)
  // A synthetic Enter does not submit a form by itself.
  if (k === 'Enter' && allowed && el instanceof HTMLInputElement && el.form) el.form.requestSubmit()
}

const nativeSetter = (el: HTMLElement) =>
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set as ((v: string) => void) | undefined

/** Splits text into the pieces typed per tick: one character, or a few for long text. */
function pieces(text: string, maxTicks: number): string[] {
  const size = Math.max(1, Math.ceil(text.length / maxTicks))
  const out: string[] = []
  for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size))
  return out
}

async function typeText(el: HTMLElement, text: string, clear: boolean, signal: AbortSignal) {
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    const set = nativeSetter(el)
    if (!set) throw new StepError('cannot type into this field')
    el.focus({ preventScroll: true })
    const fire = (data: string | null) => el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data }))
    if (clear && el.value) { set.call(el, ''); fire(null) }
    // Date, time, colour and range fields take a whole value, not keystrokes.
    if (el instanceof HTMLInputElement && ['date', 'time', 'datetime-local', 'month', 'week', 'color', 'range'].includes(el.type)) {
      set.call(el, text); fire(text)
    } else {
      for (const p of pieces(text, 90)) {
        abortable(signal)
        keyEvent(el, 'keydown', p.length === 1 ? p : 'Unidentified')
        set.call(el, el.value + p)
        fire(p)
        keyEvent(el, 'keyup', p.length === 1 ? p : 'Unidentified')
        await sleep(p.length === 1 ? 24 : 18)
      }
    }
    el.dispatchEvent(new Event('change', { bubbles: true }))
    return
  }
  if (el.isContentEditable) {
    el.focus({ preventScroll: true })
    if (clear) { document.execCommand('selectAll'); document.execCommand('delete') }
    for (const p of pieces(text, 90)) {
      abortable(signal)
      document.execCommand('insertText', false, p)
      await sleep(20)
    }
    return
  }
  throw new StepError('that element is not a text field')
}

function selectNative(el: HTMLSelectElement, want: string) {
  const w = want.trim().toLowerCase()
  const opts = Array.from(el.options)
  const hit = opts.find((o) => o.value.toLowerCase() === w || o.text.trim().toLowerCase() === w)
    ?? opts.find((o) => o.text.toLowerCase().includes(w) || o.value.toLowerCase().includes(w))
  if (!hit) throw new StepError(`no option "${want}"; options are ${opts.map((o) => o.text.trim()).slice(0, 20).join(', ')}`)
  nativeSetter(el)?.call(el, hit.value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
  el.dispatchEvent(new Event('change', { bubbles: true }))
}

/** The largest scrollable area on screen, for "scroll down" without a target. */
function mainScroller(): HTMLElement {
  let best: HTMLElement = document.scrollingElement as HTMLElement
  let area = 0
  document.querySelectorAll<HTMLElement>('div,main,section,aside').forEach((n) => {
    if (n.scrollHeight <= n.clientHeight + 20) return
    const oy = getComputedStyle(n).overflowY
    if (oy !== 'auto' && oy !== 'scroll') return
    const r = n.getBoundingClientRect()
    if (r.width * r.height > area) { area = r.width * r.height; best = n }
  })
  return best
}

/** Performs one action; returns a short note for the model ('' when plain success). */
export async function perform(a: AgentAction, ctx: PerformContext): Promise<string> {
  abortable(ctx.signal)
  switch (a.type) {
    case 'click': {
      const el = find(a.id)
      const name = nameOf(el)
      if (DANGER.test(name) && !(await ctx.confirm(`${name}? Say yes or no.`))) return 'the user said no; not clicked'
      await ghostClick(el, `Clicking ${name.slice(0, 40) || 'here'}`)
      await settle()
      return ''
    }
    case 'type': {
      const el = find(a.id)
      const at = await reveal(el)
      await ghost.moveTo(at.x, at.y, `Typing in ${nameOf(el).slice(0, 30) || 'the field'}`)
      await ghost.press()
      fireClick(el, at.x, at.y)
      await typeText(el, a.text ?? '', a.clear !== false, ctx.signal)
      if (a.submit) pressKey('Enter')
      ghost.aim(null)
      await settle(250, 1500)
      return ''
    }
    case 'select': {
      const el = find(a.id)
      const at = await reveal(el)
      await ghost.moveTo(at.x, at.y, `Choosing ${a.value}`)
      await ghost.press()
      if (el instanceof HTMLSelectElement) { el.focus({ preventScroll: true }); selectNative(el, a.value ?? '') }
      else { fireClick(el, at.x, at.y); ghost.aim(null); await settle(); return 'this is not a native select: it was clicked open; click the option next' }
      ghost.aim(null)
      await settle(250, 1500)
      return ''
    }
    case 'key':
      ghost.say(`Pressing ${a.key}`)
      pressKey(a.key ?? 'Enter')
      await settle()
      return ''
    case 'scroll': {
      const target = a.id ? find(a.id) : mainScroller()
      const by = (a.direction === 'up' ? -1 : 1) * Math.round((target.clientHeight || window.innerHeight) * 0.75)
      target.scrollBy({ top: by, behavior: 'smooth' })
      await sleep(450)
      return ''
    }
    case 'navigate':
      ghost.say('Opening the page')
      ctx.navigate(a.path ?? '/')
      await settle(400, 3000)
      return ''
    case 'note_write': {
      const note = activeNote()
      if (!note) throw new StepError('no Thinking Board note is open')
      const r = note.editor.view.dom.getBoundingClientRect()
      await ghost.moveTo(r.left + 60, Math.min(r.top + 80, window.innerHeight - 80), 'Writing in the note')
      const res = await typeIntoNote(a.text ?? '', a.style ?? 'paragraph', a.section, {
        signal: ctx.signal,
        onCaret: (x, y) => { void ghost.moveTo(x + 4, y + 6, 'Writing in the note') },
      })
      if (!res.ok) throw new StepError(res.reason)
      await settle(250, 1200)
      return `written ${res.where}`
    }
    case 'wait': {
      const limit = Date.now() + Math.min(a.ms ?? 1500, 20_000)
      ghost.say(a.gone || a.until ? 'Waiting for the data' : 'Waiting')
      if (!a.until && !a.gone) { await sleep(Math.min(a.ms ?? 1500, 5000)); return '' }
      while (Date.now() < limit) {
        abortable(ctx.signal)
        const text = pageText().toLowerCase()
        if (a.until && text.includes(a.until.toLowerCase())) return ''
        if (a.gone && !text.includes(a.gone.toLowerCase())) { await settle(250, 1200); return '' }
        await sleep(300)
      }
      return 'timed out waiting'
    }
    default:
      return ''
  }
}

export { StepError }
