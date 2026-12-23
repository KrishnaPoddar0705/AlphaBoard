import type { ReactNode } from 'react'
import { STATUS, type Status } from '@/lib/forecast'

/** Small pieces shared by the forecast report and the public teaser. */

export function Section({ n, title, note, children }: { n?: string; title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-md border border-[#D7D0C2] bg-[#FFFDF7] p-3 sm:p-5">
      <div className="mb-3">
        <h3 className="font-mono text-[15px] font-semibold text-[#1C1B17]">{n && <span className="mr-2 text-[#8A8476]">{n}</span>}{title}</h3>
        {note && <p className="mt-0.5 max-w-3xl text-[13px] leading-snug text-[#6F6A60]">{note}</p>}
      </div>
      {children}
    </section>
  )
}

export function StatusChip({ status }: { status: Status }) {
  const s = STATUS[status]
  return (
    <span className="inline-flex flex-none items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 font-mono text-[11px]" style={{ color: s.ink, background: s.bg }}>
      <span aria-hidden>{s.mark}</span>{s.label}
    </span>
  )
}

export function Quote({ label, quote, url, page, who }: { label: string; quote: string; url: string | null; page?: number | null; who?: string | null }) {
  return (
    <figure className="min-w-0">
      <figcaption className="mb-1 font-mono text-[11px] text-[#8A8476]">{label}{who ? ` · ${who}` : ''}</figcaption>
      <blockquote className="border-l-2 border-[#D7D0C2] pl-3 text-[13.5px] leading-snug text-[#1C1B17]">“{quote}”</blockquote>
      {url && (
        <a href={url} target="_blank" rel="noreferrer" className="mt-1 inline-block py-1 pl-3 font-mono text-[11px] text-[#2C4F7C] underline underline-offset-2">
          Open source{page ? `, page ${page}` : ''}
        </a>
      )}
    </figure>
  )
}

export function ErrorNote({ children }: { children: ReactNode }) {
  return <div role="alert" className="rounded-md border border-[#D9481C] bg-[#FFF4EC] px-3 py-2 font-mono text-xs text-[#A3370F]">{children}</div>
}
