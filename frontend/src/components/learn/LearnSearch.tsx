import StockSearchBar from '@/components/command-center/shared/StockSearchBar'

const EXAMPLES = ['Tata Steel', 'Hindustan Unilever', 'Asian Paints', 'Maruti Suzuki', 'Pidilite', 'Apple']

/**
 * The page's one input: the same floating stock search as Forensics. A pick sends the
 * exchange symbol (TATASTEEL.NS) so the map is built for the right listing; Enter with no
 * listing found, and the suggested pills, send the words for the backend's own resolver.
 * Before a map exists it is the whole page; after, a slim bar.
 */
export default function LearnSearch({ onSubmit, busy, compact, tall = true }: { onSubmit: (q: string) => void; busy: boolean; compact: boolean; tall?: boolean }) {
  const send = (q: string) => { if (!busy) onSubmit(q) }
  return (
    <StockSearchBar
      onPick={(hit) => send(hit.symbol)}
      onFreeText={send}
      tall={tall}
      working={busy ? 'Taking it apart…' : null}
      placeholder={compact ? 'Another company or ticker' : 'Company or ticker, e.g. Tata Steel or AAPL'}
      ariaLabel="Company or ticker"
      hero={compact ? undefined : { eyebrow: 'Industry → company → cost → raw material', title: 'Take a company apart.' }}
    >
      <div className="flex flex-wrap justify-center gap-1.5">
        {EXAMPLES.map((e) => (
          <button key={e} type="button" onClick={() => send(e)} disabled={busy}
            className="rounded-full border border-[#D7D0C2] bg-[#FFFDF7] px-3 py-1 font-mono text-[11px] text-[#4A463D] transition-colors hover:border-[#1C1B17] disabled:opacity-40">
            {e}
          </button>
        ))}
      </div>
    </StockSearchBar>
  )
}
