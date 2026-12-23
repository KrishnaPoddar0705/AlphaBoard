import { Fragment, useMemo, useState, useSyncExternalStore } from 'react'
import { ChevronDown } from 'lucide-react'
import { inFilter, quarterLabel, STATUS, type Filter, type PromiseRow } from '@/lib/forecast'
import { Section, StatusChip } from './ui'
import PromiseDetail from './PromiseDetail'

const FILTERS: { key: Filter; label: string }[] = [
  { key: 'all', label: 'All' }, { key: 'kept', label: 'Kept' }, { key: 'broken', label: 'Broken' },
  { key: 'live', label: 'Still open' }, { key: 'no_proof', label: 'No proof' },
]
const WINDOW = 12

const media = (query: string) => (typeof window.matchMedia === 'function' ? window.matchMedia(query) : null)
/** Whether a width query matches, kept current as the window is resized. */
function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (changed) => {
      const m = media(query)
      m?.addEventListener('change', changed)
      return () => m?.removeEventListener('change', changed)
    },
    () => media(query)?.matches ?? true,
  )
}

/**
 * Every checkable promise, newest first, with its status after each quarter's results.
 * A row opens to the original words beside the proof. Phones get the same rows without the grid.
 */
export default function PromiseLedger({ promises, latest }: { promises: PromiseRow[]; latest: number }) {
  const [filter, setFilter] = useState<Filter>('all')
  const [open, setOpen] = useState<string | null>(null)
  const rows = useMemo(
    () => promises.filter((p) => inFilter(p.verdict.status, filter)).sort((a, b) => b.q - a.q || a.due - b.due),
    [promises, filter],
  )
  const first = Math.max(Math.min(...promises.map((p) => p.q), latest), latest - WINDOW + 1)
  const quarters = Array.from({ length: latest - first + 1 }, (_, i) => first + i)
  // A colSpan that counts hidden columns makes the browser add empty ones and squeeze the text.
  const wide = useMedia('(min-width: 1024px)')
  const medium = useMedia('(min-width: 640px)')
  const shown = wide ? quarters.length + 2 : medium ? 2 : 1

  return (
    <Section title="Promise ledger" note="Each promise is checked from the quarter after it was made until its deadline. Open a row to read the original words next to the proof.">
      <div className="mb-3 flex flex-wrap gap-1.5" role="group" aria-label="Filter promises">
        {FILTERS.map((f) => (
          <button key={f.key} type="button" aria-pressed={filter === f.key} onClick={() => setFilter(f.key)}
            className={`min-h-9 rounded-full border px-3 font-mono text-[12px] ${filter === f.key ? 'border-[#1C1B17] bg-[#1C1B17] text-[#F7F2E6]' : 'border-[#D7D0C2] text-[#4A463D] hover:border-[#1C1B17]'}`}>
            {f.label} {promises.filter((p) => inFilter(p.verdict.status, f.key)).length}
          </button>
        ))}
      </div>

      {rows.length === 0 && <p className="py-6 text-center text-sm text-[#6F6A60]">No promises of this kind.</p>}
      {rows.length > 0 && (
        <table className="w-full table-fixed border-collapse text-left">
          <colgroup>
            <col />
            {quarters.map((q) => <col key={q} className="hidden w-[38px] lg:table-column" />)}
            <col className="hidden w-[150px] sm:table-column" />
          </colgroup>
          <thead className="hidden lg:table-header-group">
            <tr className="border-b border-[#D7D0C2] font-mono text-[10.5px] text-[#6F6A60]">
              <th scope="col" className="py-1.5 font-normal">Promise</th>
              {quarters.map((q) => <th key={q} scope="col" className="px-0 py-1.5 text-center font-normal leading-tight">{quarterLabel(q).split(' ').map((w) => <span key={w} className="block">{w}</span>)}</th>)}
              <th scope="col" className="py-1.5 pl-3 font-normal">Now</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => {
              const on = open === p.id
              const marks = new Map(p.timeline.map((t) => [t.q, t.status]))
              return (
                <Fragment key={p.id}>
                  <tr className={`border-b border-[#EFE9DA] align-top ${on ? 'bg-[#F7F2E6]' : 'hover:bg-[#FBF7EC]'}`}>
                    <td className="py-0">
                      <button type="button" aria-expanded={on} onClick={() => setOpen(on ? null : p.id)} className="flex w-full items-start gap-2 py-2.5 pr-2 text-left">
                        <ChevronDown aria-hidden className={`mt-0.5 h-4 w-4 flex-none text-[#8A8476] transition-transform ${on ? '' : '-rotate-90'}`} />
                        <span className="min-w-0">
                          <span className="block text-[13.5px] leading-snug text-[#1C1B17]">{p.summary}</span>
                          <span className="mt-0.5 block text-[12px] text-[#6F6A60]">
                            Said {quarterLabel(p.q)}, due {p.due_label}{p.mentions.length > 1 ? `, repeated ${p.mentions.length - 1}×` : ''}
                          </span>
                          <span className="mt-1.5 block sm:hidden"><StatusChip status={p.verdict.status} /></span>
                        </span>
                      </button>
                    </td>
                    {quarters.map((q) => {
                      const s = marks.get(q)
                      const label = q === p.q ? 'Promise made' : s ? STATUS[s].label : ''
                      return (
                        <td key={q} className="hidden px-0.5 py-2.5 text-center lg:table-cell" title={label ? `${quarterLabel(q)}: ${label}` : undefined}>
                          {q === p.q ? <span className="font-mono text-[12px] text-[#1C1B17]" aria-label={label}>●</span>
                            : s ? <span aria-label={label} className="flex h-6 items-center justify-center rounded-sm font-mono text-[12px]" style={{ background: STATUS[s].bg, color: STATUS[s].ink }}>{STATUS[s].mark}</span> : null}
                        </td>
                      )
                    })}
                    <td className="hidden py-2.5 pl-3 sm:table-cell"><StatusChip status={p.verdict.status} /></td>
                  </tr>
                  {on && (
                    <tr className="border-b border-[#D7D0C2] bg-[#F7F2E6]">
                      <td colSpan={shown} className="px-1 pb-4 pt-1 sm:px-6"><PromiseDetail p={p} /></td>
                    </tr>
                  )}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      )}
      <p className="mt-3 hidden flex-wrap gap-x-4 gap-y-1 text-[12px] text-[#6F6A60] lg:flex">
        <span>● Promise made</span>
        {Object.entries(STATUS).map(([k, s]) => <span key={k}><span aria-hidden style={{ color: s.ink }}>{s.mark}</span> {s.label}</span>)}
      </p>
    </Section>
  )
}
