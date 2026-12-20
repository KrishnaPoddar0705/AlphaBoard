import type { Editor, JSONContent } from '@tiptap/react'

/**
 * Lets the voice assistant write into the Thinking Board note that is open.
 *
 * NoteWorkspace registers its Tiptap editor here while a note is on screen. Voice writes
 * go through the editor itself, exactly like typing: the note's own autosave stores them,
 * and Cmd+Z (or "undo that") takes them back. Nothing here talks to the database.
 */
export type NoteStyle = 'paragraph' | 'bullet' | 'heading' | 'task'

export interface ActiveNote {
  editor: Editor
  boardId: string
  ticker: string | null
}

interface QueuedWrite { boardId: string; text: string; style: NoteStyle; section?: string }

let active: ActiveNote | null = null
let queued: QueuedWrite | null = null
// Editors the user has clicked into, or voice has written into: their cursor is a real
// place to write. A note just opened has its cursor at the very top, which is not.
// (Tapping the mic takes focus away from the note, so focus itself can't be the test.)
const placed = new WeakSet<Editor>()

export function registerNote(note: ActiveNote | null) {
  active = note
  if (note && !placed.has(note.editor)) note.editor.on('focus', () => placed.add(note.editor))
  if (note && queued?.boardId === note.boardId) {
    const q = queued
    queued = null
    // Let the editor finish mounting before writing into it.
    setTimeout(() => writeToNote(q.text, q.style, q.section), 0)
  }
}

export function activeNote(): ActiveNote | null {
  return active && !active.editor.isDestroyed ? active : null
}

/** For a note that is being created: written as soon as its editor opens. */
export function queueWrite(boardId: string, text: string, style: NoteStyle = 'paragraph', section?: string) {
  queued = { boardId, text, style, section }
}

const SPOKEN_PUNCTUATION: Array<[RegExp, string]> = [
  [/\s*\b(?:full stop|period)\b/gi, '.'],
  [/\s*\bcomma\b/gi, ','],
  [/\s*\bquestion mark\b/gi, '?'],
  [/\s*\bexclamation (?:mark|point)\b/gi, '!'],
  [/\s*\bcolon\b/gi, ':'],
  [/\s*\bsemicolon\b/gi, ';'],
]

/** "margins held comma guidance cut full stop" -> "Margins held, guidance cut." */
export function cleanDictation(text: string, capitalize = true): string {
  let s = text.trim()
  for (const [re, mark] of SPOKEN_PUNCTUATION) s = s.replace(re, mark)
  s = s.replace(/\s+([.,?!:;])/g, '$1').replace(/\s{2,}/g, ' ').trim()
  return capitalize && s ? s[0].toUpperCase() + s.slice(1) : s
}

/** The block(s) a write adds, as Tiptap JSON. Pure, so it is unit-tested directly. */
export function nodesFor(text: string, style: NoteStyle): JSONContent[] {
  const lines = text.split(/\n+/).map((l) => cleanDictation(l)).filter(Boolean)
  if (!lines.length) return []
  const para = (t: string): JSONContent => ({ type: 'paragraph', content: [{ type: 'text', text: t }] })
  switch (style) {
    case 'heading':
      return [{ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: lines.join(' ') }] }]
    case 'bullet':
      return [{ type: 'bulletList', content: lines.map((l) => ({ type: 'listItem', content: [para(l)] })) }]
    case 'task':
      return [{ type: 'taskList', content: lines.map((l) => ({ type: 'taskItem', attrs: { checked: false }, content: [para(l)] })) }]
    default:
      return lines.map(para)
  }
}

type Range = number | { from: number; to: number }
const LISTS: Partial<Record<NoteStyle, string>> = { bullet: 'bulletList', task: 'taskList' }

/**
 * Where a write lands: under the named section ("What changed"); else after the block the
 * cursor is in, once the user has clicked into the note or voice has written there (a
 * bullet joins the list it follows); else at the end. A section holding only its empty
 * starter paragraph has that paragraph replaced rather than written after.
 * `items`: insert list items into the existing list rather than a new list.
 */
function target(editor: Editor, style: NoteStyle, section?: string): { at: Range; where: string; items?: boolean } {
  const doc = editor.state.doc
  if (section) {
    const want = section.toLowerCase().trim()
    let start = -1
    let level = 0
    let title = ''
    let end = doc.content.size
    const body: Array<{ offset: number; size: number; empty: boolean }> = []
    doc.forEach((node, offset) => {
      if (node.type.name === 'heading') {
        const lv = Number(node.attrs.level) || 1
        if (start === -1 && node.textContent.toLowerCase().includes(want)) {
          start = offset + node.nodeSize; level = lv; title = node.textContent
          return
        }
        if (start !== -1 && end === doc.content.size && lv <= level && offset >= start) end = offset
        return
      }
      if (start !== -1 && end === doc.content.size && offset >= start) {
        body.push({ offset, size: node.nodeSize, empty: node.type.name === 'paragraph' && node.content.size === 0 })
      }
    })
    if (start !== -1) {
      if (body.length && body.every((b) => b.empty)) {
        const last = body[body.length - 1]
        return { at: { from: body[0].offset, to: last.offset + last.size }, where: `under ${title}` }
      }
      return { at: end, where: `under ${title}` }
    }
  }
  if (placed.has(editor) || editor.isFocused) {
    const $pos = doc.resolve(Math.min(editor.state.selection.to, doc.content.size))
    if ($pos.depth >= 1) {
      const top = $pos.node(1)
      const after = $pos.after(1)
      if (LISTS[style] && top.type.name === LISTS[style]) return { at: after - 1, where: 'in the list', items: true }
      return { at: after, where: 'after the cursor' }
    }
  }
  return { at: doc.content.size, where: 'at the end' }
}

/** Scrolls the written block into the middle of the screen; the editor's own scroll only nudges it to the edge. */
function flash(editor: Editor) {
  try {
    const { node } = editor.view.domAtPos(editor.state.selection.from)
    const el = (node.nodeType === 1 ? node : node.parentElement) as HTMLElement | null
    el?.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
  } catch { /* the editor's own scroll already ran */ }
}

export type WriteResult = { ok: true; where: string } | { ok: false; reason: string }

export function writeToNote(text: string, style: NoteStyle = 'paragraph', section?: string): WriteResult {
  const note = activeNote()
  if (!note) return { ok: false, reason: 'Open a Thinking Board note first.' }
  const nodes = nodesFor(text, style)
  if (!nodes.length) return { ok: false, reason: 'Nothing to write.' }
  const { at, where, items } = target(note.editor, style, section)
  const content = items ? nodes[0].content ?? [] : nodes
  // The cursor moves to the end of what was written and the note scrolls to it, so the
  // write is visible (it may land far below the screen) and the next one follows it.
  const ok = note.editor.chain().insertContentAt(at, content, { updateSelection: true }).focus(undefined, { scrollIntoView: true }).run()
  if (ok) { placed.add(note.editor); flash(note.editor) }
  return ok ? { ok: true, where } : { ok: false, reason: "Couldn't write into the note." }
}

/** The position at the end of the text of the last textblock that ends at or before `pos`. */
function endOfTextBefore(editor: Editor, pos: number): number | null {
  let best: number | null = null
  editor.state.doc.nodesBetween(0, pos, (node, at) => {
    if (node.isTextblock && at + node.nodeSize <= pos) best = at + node.nodeSize - 1
    return true
  })
  return best
}

const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/**
 * The voice agent's way into a note: the same placement as writeToNote (under a section,
 * after the cursor, joining a list), but typed word by word so it can be watched.
 * `onCaret` gets the caret's screen position as each line starts, for the ghost cursor.
 */
export async function typeIntoNote(
  text: string, style: NoteStyle = 'paragraph', section?: string,
  opts: { signal?: AbortSignal; onCaret?: (x: number, y: number) => void } = {},
): Promise<WriteResult> {
  const note = activeNote()
  if (!note) return { ok: false, reason: 'Open a Thinking Board note first.' }
  const { editor } = note
  const lines = (style === 'heading' ? [text.replace(/\n+/g, ' ')] : text.split(/\n+/)).map((l) => cleanDictation(l)).filter(Boolean)
  if (!lines.length) return { ok: false, reason: 'Nothing to write.' }
  // Long text is typed a few words per tick, so even a page takes a few seconds.
  const totalWords = lines.reduce((n, l) => n + l.split(/\s+/).length, 0)
  const perTick = Math.max(1, Math.ceil(totalWords / 160))
  let where = ''
  for (let i = 0; i < lines.length; i++) {
    if (opts.signal?.aborted) return { ok: false, reason: 'Stopped.' }
    const words = lines[i].split(/(?=\s)/)
    const first = writeToNote(words[0], style, i === 0 ? section : undefined)
    if (!first.ok) return first
    if (i === 0) where = first.where
    if (style === 'heading' && words.length === 1) continue
    const end = endOfTextBefore(editor, editor.state.selection.from)
    if (end === null) continue
    editor.commands.setTextSelection(end)
    try {
      const c = editor.view.coordsAtPos(end)
      opts.onCaret?.(c.left, c.top)
    } catch { /* not laid out yet */ }
    for (let w = 1; w < words.length; w += perTick) {
      if (opts.signal?.aborted) return { ok: false, reason: 'Stopped.' }
      editor.chain().insertContent({ type: 'text', text: words.slice(w, w + perTick).join('') }).scrollIntoView().run()
      await pause(26)
    }
  }
  placed.add(editor)
  return { ok: true, where }
}

/**
 * Dictation: each phrase continues the last paragraph or bullet; "new paragraph" and
 * "new bullet" start a fresh block first.
 */
export function appendDictation(text: string, mode: 'continue' | 'paragraph' | 'bullet'): WriteResult {
  const note = activeNote()
  if (!note) return { ok: false, reason: 'Open a Thinking Board note first.' }
  const { editor } = note
  // The last block with text; the editor keeps an empty paragraph after it.
  const doc = editor.state.doc
  let last: { offset: number; size: number; type: string; text: string } | null = null
  doc.forEach((node, offset) => {
    if (node.textContent.trim()) last = { offset, size: node.nodeSize, type: node.type.name, text: node.textContent }
  })
  const tail = last as { offset: number; size: number; type: string; text: string } | null
  // Closing tokens between the last character and the end of the block.
  const depth: Record<string, number> = { paragraph: 1, bulletList: 3, taskList: 3, orderedList: 3 }
  if (mode !== 'continue' || !tail || !(tail.type in depth)) {
    if (!text.trim()) {
      // "New bullet" / "new paragraph" on its own: an empty block the next phrase fills.
      const empty: JSONContent = mode === 'bullet'
        ? { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph' }] }] }
        : { type: 'paragraph' }
      const ok = editor.chain().insertContentAt(doc.content.size, empty).focus('end').run()
      return ok ? { ok: true, where: 'at the end' } : { ok: false, reason: "Couldn't write into the note." }
    }
    return writeToNote(text, mode === 'bullet' ? 'bullet' : 'paragraph')
  }
  const before = tail.text.trim()
  const piece = cleanDictation(text, /[.?!:]$/.test(before))
  if (!piece) return { ok: false, reason: 'Nothing to write.' }
  const at = tail.offset + tail.size - depth[tail.type]
  const ok = editor.chain().insertContentAt(at, ' ' + piece, { updateSelection: true }).focus(undefined, { scrollIntoView: true }).run()
  return ok ? { ok: true, where: 'at the end' } : { ok: false, reason: "Couldn't write into the note." }
}

export function undoInNote(): boolean {
  const note = activeNote()
  return note ? note.editor.chain().focus().undo().run() : false
}

/** The open note's section headings, for "write under What changed ...". */
export function noteSections(): string[] | null {
  const note = activeNote()
  if (!note) return null
  const out: string[] = []
  note.editor.state.doc.forEach((node) => {
    if (node.type.name === 'heading' && node.textContent.trim()) out.push(node.textContent.trim())
  })
  return out
}
