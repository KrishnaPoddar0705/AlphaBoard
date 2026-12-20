/**
 * What the voice agent sees: every interactive element on screen, numbered (e1, e2...)
 * with its role, accessible name, state and the region it sits in, plus the page's
 * visible text. Ids are written to the elements as data-vid, so the next actions can
 * find exactly the element the model chose. The voice UI itself is left out.
 *
 * Modal dialogs need no special case: Radix marks everything outside an open modal
 * aria-hidden, and hidden elements are skipped.
 */
const VOICE_UI = '[data-voice-ui]'
const INTERACTIVE = [
  'a[href]', 'button', 'input:not([type=hidden])', 'textarea', 'select', 'summary', '[contenteditable="true"]', '[contenteditable=""]',
  '[role=button]', '[role=link]', '[role=tab]', '[role=menuitem]', '[role=menuitemcheckbox]', '[role=menuitemradio]',
  '[role=option]', '[role=combobox]', '[role=checkbox]', '[role=radio]', '[role=switch]', '[role=treeitem]', '[role=slider]',
].join(',')
// Other elements a click handler was attached to (a clickable row or card).
const CLICK_CANDIDATES = 'div,li,tr,td,span,label,img,svg,p,h1,h2,h3,h4,section,article'
const MAX_ELEMENTS = 260
const MAX_TEXT = 7000

export interface SnapshotElement { id: string; el: HTMLElement; name: string; line: string }
export interface Snapshot { elements: string; text: string; byId: Map<string, SnapshotElement> }

const clean = (s: string | null | undefined, max = 80) => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, max)

export function isVisible(el: Element): boolean {
  if (!(el instanceof HTMLElement) && !(el instanceof SVGElement)) return false
  if (el.closest(VOICE_UI) || el.closest('[aria-hidden="true"],[inert]')) return false
  const anyEl = el as HTMLElement & { checkVisibility?: (o?: object) => boolean }
  if (anyEl.checkVisibility && !anyEl.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false
  const r = el.getBoundingClientRect()
  return r.width > 1 && r.height > 1
}

function hasReactClick(el: Element): boolean {
  for (const key in el) {
    if (key.startsWith('__reactProps$')) {
      const props = (el as unknown as Record<string, { onClick?: unknown; onMouseDown?: unknown }>)[key]
      return Boolean(props && (props.onClick || props.onMouseDown))
    }
  }
  return false
}

function labelledBy(el: Element): string {
  const ids = el.getAttribute('aria-labelledby')
  if (!ids) return ''
  return clean(ids.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? '').join(' '))
}

/** The accessible name, roughly as a screen reader would read it. */
export function nameOf(el: HTMLElement): string {
  const direct = clean(el.getAttribute('aria-label')) || labelledBy(el)
  if (direct) return direct
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
    const forLabel = el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`) : null
    const wrap = el.closest('label')
    const fromLabel = clean(forLabel?.textContent) || clean(wrap?.textContent?.replace(el instanceof HTMLSelectElement ? el.textContent ?? '' : '', ''))
    if (fromLabel) return fromLabel
    if ('placeholder' in el && el.placeholder) return clean(el.placeholder)
  }
  const title = clean(el.getAttribute('title')) || clean(el.getAttribute('alt'))
  const text = clean(el.innerText || el.textContent)
  if (text) return text
  if (title) return title
  const img = el.querySelector('img[alt]')
  if (img) return clean(img.getAttribute('alt'))
  const icon = el.querySelector('svg[class*="lucide-"]')?.getAttribute('class')?.match(/lucide-([a-z0-9-]+)/)
  return icon ? `icon ${icon[1]}` : ''
}

function roleOf(el: HTMLElement): string {
  const explicit = el.getAttribute('role')
  if (explicit) return explicit
  if (el.isContentEditable) return 'editor'
  switch (el.tagName) {
    case 'A': return 'link'
    case 'BUTTON': case 'SUMMARY': return 'button'
    case 'SELECT': return 'select'
    case 'TEXTAREA': return 'textbox(multi-line)'
    case 'INPUT': {
      const t = (el as HTMLInputElement).type
      return ['text', 'search', 'email', 'tel', 'url', 'password'].includes(t) ? 'textbox' : t === 'submit' || t === 'button' ? 'button' : t
    }
    default: return 'clickable'
  }
}

function details(el: HTMLElement): string {
  const out: string[] = []
  if (el instanceof HTMLSelectElement) {
    const opts = Array.from(el.options).slice(0, 30).map((o) => `${clean(o.label || o.text, 30)}${o.selected ? '*' : ''}`)
    out.push(`options: ${opts.join(' | ')}`)
  } else if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) {
    out.push(el.checked ? 'checked' : 'unchecked')
  } else if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    out.push(el.value ? `value "${clean(el.value, 60)}"` : 'empty')
    if (el.required) out.push('required')
  } else if (el.isContentEditable) {
    out.push(`${clean(el.innerText, 1).length ? 'has text' : 'empty'}`)
  }
  const aria = (k: string) => el.getAttribute(k)
  if (aria('aria-checked') === 'true') out.push('checked')
  if (aria('aria-selected') === 'true' || aria('aria-current') && aria('aria-current') !== 'false') out.push('selected')
  if (aria('aria-expanded') === 'true') out.push('expanded')
  if (aria('aria-expanded') === 'false') out.push('collapsed')
  if ((el as HTMLButtonElement).disabled || aria('aria-disabled') === 'true') out.push('disabled')
  if (el instanceof HTMLAnchorElement) out.push(`→ ${clean(el.getAttribute('href'), 70)}`)
  const r = el.getBoundingClientRect()
  if (r.bottom < 0 || r.top > window.innerHeight || r.right < 0 || r.left > window.innerWidth) out.push('off-screen')
  return out.length ? ` (${out.join(', ')})` : ''
}

/** The region an element sits in: a dialog, menu, card, nav or form, by its label or first line. */
function contextOf(el: HTMLElement, name: string): string {
  const box = el.parentElement?.closest<HTMLElement>(
    '[role=dialog],[role=alertdialog],[role=menu],[role=listbox],[data-card],nav,aside,form,[role=region],[role=toolbar],header,li,tr',
  )
  if (!box) return ''
  // A list's first line is just its first option: only a real label says which list.
  const listy = ['listbox', 'menu'].includes(box.getAttribute('role') ?? '')
  if (listy) {
    const l = clean(box.getAttribute('aria-label'), 40) || labelledBy(box).slice(0, 40)
    return l && l !== name ? ` in "${l}"` : ''
  }
  const label = clean(box.getAttribute('aria-label'), 40) || labelledBy(box).slice(0, 40)
    || clean(box.querySelector('h1,h2,h3,h4,[data-title]')?.textContent, 40)
    || clean((box.innerText || '').split('\n').find((l) => l.trim()), 40)
  return label && label !== name ? ` in "${label}"` : ''
}

/** Removes the previous numbering; returns the new one. */
export function takeSnapshot(): Snapshot {
  document.querySelectorAll('[data-vid]').forEach((n) => n.removeAttribute('data-vid'))
  const seen = new Set<Element>()
  const list: HTMLElement[] = []
  document.querySelectorAll<HTMLElement>(INTERACTIVE).forEach((el) => { if (!seen.has(el)) { seen.add(el); list.push(el) } })
  document.querySelectorAll<HTMLElement>(CLICK_CANDIDATES).forEach((el) => {
    if (!seen.has(el) && hasReactClick(el) && !el.closest(INTERACTIVE)) { seen.add(el); list.push(el) }
  })
  const visible = list.filter(isVisible)
  // Document order; when there are too many, the ones on screen first.
  visible.sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
  const onScreen = (el: HTMLElement) => { const r = el.getBoundingClientRect(); return r.bottom > 0 && r.top < window.innerHeight }
  const chosen = visible.length > MAX_ELEMENTS
    ? [...visible.filter(onScreen), ...visible.filter((e) => !onScreen(e))].slice(0, MAX_ELEMENTS)
      .sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
    : visible

  const byId = new Map<string, SnapshotElement>()
  const lines: string[] = []
  chosen.forEach((el, i) => {
    const id = `e${i + 1}`
    const name = nameOf(el)
    const role = roleOf(el)
    if (!name && role === 'clickable') return
    el.setAttribute('data-vid', id)
    const line = `[${id}] ${role} "${name}"${details(el)}${contextOf(el, name)}`
    byId.set(id, { id, el, name, line })
    lines.push(line)
  })
  return { elements: lines.join('\n'), text: pageText(), byId }
}

/** The visible text: an open dialog's first (it is what the user is looking at), then the page. */
export function pageText(): string {
  const dialog = Array.from(document.querySelectorAll<HTMLElement>('[role=dialog],[role=alertdialog]')).filter(isVisible).pop()
  const voice = Array.from(document.querySelectorAll<HTMLElement>(VOICE_UI)).map((n) => n.innerText).filter(Boolean)
  let text = (dialog ? `[Dialog open]\n${dialog.innerText}\n\n[Behind the dialog]\n` : '') + document.body.innerText
  for (const v of voice) text = text.split(v).join('')
  return text.replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim().slice(0, MAX_TEXT)
}

export function elementById(id: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-vid="${CSS.escape(id)}"]`)
}
