import { useUser } from '@clerk/clerk-react'
import { useQuery } from '@tanstack/react-query'
import { Link, Navigate, useParams } from 'react-router-dom'
import BuildNew from '@/components/learn/BuildNew'
import CategoryMenu from '@/components/learn/CategoryMenu'
import CompanyDrift from '@/components/learn/CompanyDrift'
import CompanyFinder from '@/components/learn/CompanyFinder'
import LearnProgress from '@/components/learn/LearnProgress'
import LearnReport from '@/components/learn/LearnReport'
import '@/components/learn/learn.css'
import { useReplay } from '@/components/learn/useReplay'
import { loadPublicIndex, loadPublicMap } from '@/lib/learn'

/** /learn and /learn/:symbol, open to anyone: every stored map, with no sign-in and no build. */
export default function PublicLearn() {
  const symbol = useParams().symbol?.toUpperCase()
  const { isLoaded, isSignedIn } = useUser()
  if (symbol && isSignedIn) return <Navigate to={`/command-center?view=learn&s=${encodeURIComponent(symbol)}`} replace />
  return (
    <div className="mx-auto w-full max-w-[1600px] px-3 py-4 sm:px-5 sm:py-6">
      {symbol ? isLoaded && <Company key={symbol} symbol={symbol} /> : <Companies />}
    </div>
  )
}

const Note = ({ children }: { children: string }) => (
  <p className="rounded-md border border-[#D9481C] bg-[#FFF4EC] px-3 py-2 font-mono text-xs text-[#A3370F]">{children}</p>
)
const Waiting = () => <div className="h-64 animate-pulse rounded-md bg-[#EFE9DA]" aria-label="Loading" />

function Company({ symbol }: { symbol: string }) {
  const q = useQuery({ queryKey: ['learn-public', symbol], queryFn: () => loadPublicMap(symbol), retry: false, staleTime: 300_000 })
  const map = q.data ?? null
  const replay = useReplay(map)
  return (
    <div className="iso flex flex-col gap-4 pb-16" data-theme="paper">
      <Link to="/learn" className="inline-flex min-h-11 items-center self-start font-mono text-xs text-[#4A463D] underline-offset-4 hover:underline">← All companies</Link>
      {q.isError && <Note>{(q.error as Error).message}</Note>}
      {q.isError && <div className="max-w-xl overflow-hidden rounded-xl border border-[#D7D0C2] bg-[#FFFDF7]"><BuildNew query={symbol} /></div>}
      {q.isPending && <Waiting />}
      {map && (replay !== null ? <LearnProgress map={map} share={replay} /> : <LearnReport map={map} />)}
      {map && replay === null && <p className="text-[12px] leading-snug text-[#6F6A60]">Research, not investment advice. Cost buckets are filed figures; the split within them is an AI estimate.</p>}
    </div>
  )
}

const href = (symbol: string) => `/learn/${encodeURIComponent(symbol)}`

/** The way in: one search bar, companies drifting past under it, and every sector behind a small menu. */
function Companies() {
  const q = useQuery({ queryKey: ['learn-public'], queryFn: loadPublicIndex, retry: 1, staleTime: 300_000 })
  const companies = q.data ?? []
  return (
    <div className="flex min-h-[calc(100dvh-9rem)] flex-col items-center gap-6 pb-10 pt-[12vh]">
      <h1 className="sr-only">Learn: any BSE 500 company's supply chain, costs and what moves its profit</h1>
      <CompanyFinder companies={companies} to={href} />
      {q.isError && <Note>{(q.error as Error).message}</Note>}
      {/* Room is kept for the pills, so the bar does not move when they arrive. */}
      <div className="min-h-[92px] w-full max-w-4xl">{companies.length > 0 && <CompanyDrift companies={companies} to={href} />}</div>
      {companies.length > 0 && <CategoryMenu companies={companies} to={href} />}
    </div>
  )
}
