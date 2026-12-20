import { useState } from 'react'
import { ArrowRight, Loader2 } from 'lucide-react'

const EXAMPLES = ['Tata Steel', 'Hindustan Unilever', 'Asian Paints', 'Maruti Suzuki', 'Pidilite', 'Apple']

/** The page's one input. Before a map exists it is the whole page; after, a slim bar. */
export default function LearnSearch({ onSubmit, busy, compact }: { onSubmit: (q: string) => void; busy: boolean; compact: boolean }) {
  const [q, setQ] = useState('')
  const submit = (v: string) => { const t = v.trim(); if (t && !busy) onSubmit(t) }
  return (
    <div className={compact ? '' : 'mx-auto w-full max-w-2xl py-6 sm:py-12'}>
      {!compact && (
        <div className="mb-5 text-center">
          <p className="font-mono text-[10.5px] uppercase tracking-[0.14em] text-[#8A8476]">Industry → company → cost → raw material</p>
          <h2 className="mt-1 font-mono text-2xl font-semibold text-[#1C1B17] sm:text-3xl">Take a company apart.</h2>
        </div>
      )}
      <form onSubmit={(e) => { e.preventDefault(); submit(q) }}
        className="flex items-center gap-2 rounded-md border border-[#1C1B17] bg-[#FFFDF6] px-3 py-2 shadow-[0_2px_0_#1C1B17]">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Company or ticker — e.g. Tata Steel, HINDUNILVR, AAPL"
          aria-label="Company or ticker" className="min-w-0 flex-1 bg-transparent font-mono text-sm text-[#1C1B17] outline-none placeholder:text-[#A39D8E]" />
        <button type="submit" disabled={busy || !q.trim()} aria-label="Build the map"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-sm bg-[#1C1B17] text-[#F7F3E7] disabled:opacity-40">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowRight className="h-4 w-4" />}
        </button>
      </form>
      {!compact && (
        <div className="mt-3 flex flex-wrap justify-center gap-1.5">
          {EXAMPLES.map((e) => (
            <button key={e} type="button" onClick={() => { setQ(e); submit(e) }} disabled={busy}
              className="rounded-sm border border-[#D7D0C2] px-2 py-1 font-mono text-[11px] text-[#4A463D] hover:border-[#1C1B17]">{e}</button>
          ))}
        </div>
      )}
    </div>
  )
}
