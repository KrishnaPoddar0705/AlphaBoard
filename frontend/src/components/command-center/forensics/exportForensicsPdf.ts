import './forensics.css'

/**
 * Prints the open report through the browser's print-to-PDF, the same way the Thinking
 * Board exports a note (thinking/exportPdf.ts): the report is cloned into a top-level
 * container that is the only thing on paper, so the app's scrolling panels cannot clip it.
 */
const ROOT_ID = 'fx-print'

export function exportForensicsPdf(sheet: HTMLElement, meta: { ticker: string; company: string | null }) {
  document.getElementById(ROOT_ID)?.remove()
  const root = document.createElement('div')
  root.id = ROOT_ID
  const clone = sheet.cloneNode(true) as HTMLElement
  clone.querySelectorAll('.fx-no-print').forEach((n) => n.remove())
  clone.querySelectorAll<HTMLElement>('.overflow-x-auto, .overflow-y-auto, .truncate').forEach((n) => {
    n.style.overflow = 'visible'
    n.style.whiteSpace = 'normal'
  })
  root.append(clone)
  document.body.appendChild(root)

  const previousTitle = document.title
  const date = new Date().toISOString().slice(0, 10)
  document.title = `${meta.ticker.replace(/\.(NS|BO)$/, '')} forensic report ${date}`.replace(/[\\/:*?"<>|]+/g, ' ')
  const cleanup = () => {
    root.remove()
    document.title = previousTitle
    window.removeEventListener('afterprint', cleanup)
  }
  window.addEventListener('afterprint', cleanup)
  window.print()
}
