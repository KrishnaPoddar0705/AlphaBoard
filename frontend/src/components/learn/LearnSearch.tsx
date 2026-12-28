import { useQuery } from '@tanstack/react-query'
import StockSearchBar from '@/components/command-center/shared/StockSearchBar'
import { loadPublicIndex } from '@/lib/learn'
import CategoryMenu from './CategoryMenu'
import CompanyDrift from './CompanyDrift'
import './learn.css'

const href = (symbol: string) => `/command-center?view=learn&s=${encodeURIComponent(symbol)}`

/**
 * The page's one input: the same floating stock search as Forensics. A pick sends the
 * exchange symbol (TATASTEEL.NS) so the map is built for the right listing; Enter with no
 * listing found sends the words for the backend's own resolver. Before a map exists it is the
 * whole page, with the companies that are ready drifting past; after, a slim bar.
 */
export default function LearnSearch({ onSubmit, busy, compact, tall = true }: { onSubmit: (q: string) => void; busy: boolean; compact: boolean; tall?: boolean }) {
  const send = (q: string) => { if (!busy) onSubmit(q) }
  const ready = useQuery({ queryKey: ['learn-public'], queryFn: loadPublicIndex, retry: 1, staleTime: 300_000, enabled: !compact }).data ?? []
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
      {ready.length > 0 && (
        <div className="flex flex-col gap-3">
          <CompanyDrift companies={ready} to={href} />
          <CategoryMenu companies={ready} to={href} />
        </div>
      )}
    </StockSearchBar>
  )
}
