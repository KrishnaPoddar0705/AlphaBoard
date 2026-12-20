import { afterEach, describe, expect, it } from 'vitest'
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { TaskList, TaskItem } from '@tiptap/extension-list'
import { appendDictation, cleanDictation, nodesFor, noteSections, registerNote, undoInNote, writeToNote } from './noteBridge'
import { parseDictation, parseNoteWrite } from './parse'

const STARTER = {
  type: 'doc',
  content: [
    { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Thesis' }] },
    { type: 'paragraph' },
    { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'What changed' }] },
    { type: 'paragraph', content: [{ type: 'text', text: 'Pricing held.' }] },
    { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'The numbers' }] },
    { type: 'paragraph' },
  ],
}

let editor: Editor | null = null
function open(content: object = STARTER) {
  editor = new Editor({ extensions: [StarterKit, TaskList, TaskItem], content })
  registerNote({ editor, boardId: 'b1', ticker: 'TCS.NS' })
  return editor
}
// The editor keeps an empty paragraph at the end; it is not part of what was written.
const texts = (e: Editor) => e.getJSON().content!.filter((n, i, all) => !(i === all.length - 1 && n.type === 'paragraph' && !n.content)).map((n) => `${n.type}:${JSON.stringify(n.content ?? []).match(/"text":"([^"]*)"/g)?.map((t) => t.slice(8, -1)).join('|') ?? ''}`)

afterEach(() => { registerNote(null); editor?.destroy(); editor = null })

describe('cleanDictation / nodesFor', () => {
  it('turns spoken punctuation into marks and capitalises', () => {
    expect(cleanDictation('margins held comma guidance cut full stop')).toBe('Margins held, guidance cut.')
    expect(cleanDictation('is capex rising question mark')).toBe('Is capex rising?')
    expect(cleanDictation('and more', false)).toBe('and more')
  })
  it('builds the right blocks', () => {
    expect(nodesFor('a\nb', 'bullet')[0].content).toHaveLength(2)
    expect(nodesFor('watch capex', 'task')[0]).toMatchObject({ type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: false } }] })
    expect(nodesFor('Risks', 'heading')[0]).toMatchObject({ type: 'heading', attrs: { level: 2 } })
    expect(nodesFor('   ', 'paragraph')).toEqual([])
  })
})

describe('writeToNote with a real editor', () => {
  it('needs an open note', () => {
    expect(writeToNote('x')).toEqual({ ok: false, reason: 'Open a Thinking Board note first.' })
  })

  it('fills an empty section in place of its starter paragraph', () => {
    const e = open()
    expect(writeToNote('margin expansion on pricing', 'paragraph', 'thesis')).toEqual({ ok: true, where: 'under Thesis' })
    expect(texts(e).slice(0, 3)).toEqual(['heading:Thesis', 'paragraph:Margin expansion on pricing', 'heading:What changed'])
  })

  it('appends to the end of a section that already has text', () => {
    const e = open()
    writeToNote('deal pipeline strong', 'bullet', 'what changed')
    expect(texts(e).slice(2, 5)).toEqual(['heading:What changed', 'paragraph:Pricing held.', 'bulletList:Deal pipeline strong'])
  })

  it('writes at the end when no section is named, and undo takes it back', () => {
    const e = open()
    writeToNote('follow up on capex', 'task')
    expect(texts(e).at(-1)).toBe('taskList:Follow up on capex')
    expect(undoInNote()).toBe(true)
    expect(texts(e).at(-1)).toBe('heading:The numbers')
  })

  it('lists section headings for the LLM', () => {
    open()
    expect(noteSections()).toEqual(['Thesis', 'What changed', 'The numbers'])
  })
})

describe('dictation', () => {
  it('continues the last paragraph, then starts new blocks on request', () => {
    const e = open({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Margins held.' }] }] })
    appendDictation('guidance was cut', 'continue')
    expect(texts(e)).toEqual(['paragraph:Margins held. Guidance was cut'])
    appendDictation('and capex rose', 'continue')
    expect(texts(e)).toEqual(['paragraph:Margins held. Guidance was cut and capex rose'])
    appendDictation('watch working capital', 'bullet')
    expect(texts(e).at(-1)).toBe('bulletList:Watch working capital')
    // The next phrase continues the bullet, not the empty paragraph after it.
    appendDictation('and inventory', 'continue')
    expect(texts(e).at(-1)).toBe('bulletList:Watch working capital and inventory')
  })

  it('reads control phrases', () => {
    expect(parseDictation('stop dictating')).toEqual({ kind: 'stop' })
    expect(parseDictation('scratch that')).toEqual({ kind: 'undo' })
    expect(parseDictation('new bullet capex is up')).toEqual({ kind: 'text', text: 'capex is up', mode: 'bullet' })
    expect(parseDictation('new paragraph')).toEqual({ kind: 'text', text: '', mode: 'paragraph' })
    expect(parseDictation('margins look fine')).toEqual({ kind: 'text', text: 'margins look fine', mode: 'continue' })
  })
})

describe('parseNoteWrite (fast path, note open)', () => {
  it.each([
    ['Add a bullet: margins expanding on pricing', 'bullet', 'margins expanding on pricing'],
    ['add bullet point capex is front-loaded', 'bullet', 'capex is front-loaded'],
    ['Write Guidance was cut to 8%.', 'paragraph', 'Guidance was cut to 8%.'],
    ['Alpha, add a heading Risks', 'heading', 'Risks'],
    ['add a task follow up with IR on capex', 'task', 'follow up with IR on capex'],
    ['please add a to-do: check receivables', 'task', 'check receivables'],
  ])('%s', (said, style, text) => {
    expect(parseNoteWrite(said)).toEqual({ style, text })
  })
  it('leaves ambiguous or section-aimed writes to the LLM', () => {
    expect(parseNoteWrite('add HDFC Bank to my watchlist')).toBeNull()
    expect(parseNoteWrite('write under what changed: margins up')).toBeNull()
    expect(parseNoteWrite('open TCS')).toBeNull()
  })
})

describe('consecutive writes', () => {
  it('a second write follows the first, not the end of the note', () => {
    const e = open()
    writeToNote('pricing power intact', 'bullet', 'thesis')
    writeToNote('deal wins accelerating', 'bullet')
    expect(texts(e).slice(0, 3)).toEqual(['heading:Thesis', 'bulletList:Pricing power intact|Deal wins accelerating', 'heading:What changed'])
  })
})

  it('after the user clicks into the note, writes go after that block', () => {
    const e = open()
    let inPricing = 0
    e.state.doc.forEach((n, offset) => { if (n.textContent === 'Pricing held.') inPricing = offset + 3 })
    e.commands.setTextSelection(inPricing)
    e.emit('focus', { editor: e, event: new FocusEvent('focus'), transaction: e.state.tr })
    writeToNote('volume growth slowing')
    expect(texts(e).slice(2, 5)).toEqual(['heading:What changed', 'paragraph:Pricing held.', 'paragraph:Volume growth slowing'])
  })
