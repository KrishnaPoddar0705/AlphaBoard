import { useMemo, useState } from 'react'
import { useUser } from '@clerk/clerk-react'
import { useQuery } from '@tanstack/react-query'
import { Link, Navigate, useParams } from 'react-router-dom'
import { Search } from 'lucide-react'
import LearnProgress from '@/components/learn/LearnProgress'
import LearnReport from '@/components/learn/LearnReport'
import { useReplay } from '@/components/learn/useReplay'
import { loadPublicIndex, loadPublicMap, type LearnListing } from '@/lib/learn'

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
      {q.isPending && <Waiting />}
      {map && (replay ? <LearnProgress steps={replay} symbol={map.symbol} /> : <LearnReport map={map} />)}
      {map && !replay && <p className="text-[12px] leading-snug text-[#6F6A60]">Research, not investment advice. Cost buckets are filed figures; the split within them is an AI estimate.</p>}
    </div>
  )
}

function Companies() {
  const q = useQuery({ queryKey: ['learn-public'], queryFn: loadPublicIndex, retry: 1, staleTime: 300_000 })
  const [text, setText] = useState('')
  const groups = useMemo(() => {
    const want = text.trim().toLowerCase()
    const by = new Map<string, LearnListing[]>()
    for (const c of q.data ?? []) {
      if (want && !`${c.name ?? ''} ${c.symbol} ${c.sector ?? ''}`.toLowerCase().includes(want)) continue
      const k = c.sector || 'Other'
      by.set(k, [...(by.get(k) ?? []), c])
    }
    return [...by].sort(([a], [b]) => a.localeCompare(b))
      .map(([k, rows]) => [k, rows.sort((a, b) => (a.name ?? a.symbol).localeCompare(b.name ?? b.symbol))] as const)
  }, [q.data, text])

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 pb-16">
      <header>
        <p className="font-mono text-[10.5px] uppercase tracking-[0.14em] text-[#8A8476]">Industry → company → cost → raw material</p>
        <h1 className="mt-1 font-mono text-xl font-semibold tracking-tight text-[#1C1B17]">Take a company apart.</h1>
      </header>
      <label className="flex min-h-11 items-center gap-2 rounded-full border border-[#D7D0C2] bg-[#FFFDF7] px-4 focus-within:border-[#1C1B17]">
        <Search className="h-4 w-4 flex-none text-[#8B857A]" />
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Company, ticker or sector" aria-label="Filter companies"
          className="min-w-0 flex-1 bg-transparent font-mono text-base text-[#1C1B17] placeholder:text-[#8B857A] focus:outline-none sm:text-sm" />
      </label>
      {q.isError && <Note>{(q.error as Error).message}</Note>}
      {q.isPending && <Waiting />}
      {q.data && !groups.length && <p className="font-mono text-xs text-[#6F6A60]">{text ? `Nothing matches “${text.trim()}”.` : 'No companies are available yet.'}</p>}
      {groups.map(([sector, rows]) => (
        <section key={sector}>
          <h2 className="border-b border-[#D7D0C2] pb-1 font-mono text-[11px] text-[#6F6A60]">{sector} · {rows.length}</h2>
          <ul className="grid gap-x-6 sm:grid-cols-2 lg:grid-cols-3">
            {rows.map((c) => (
              <li key={c.symbol}>
                <Link to={`/learn/${encodeURIComponent(c.symbol)}`} className="flex min-h-11 items-center justify-between gap-3 border-b border-[#EFE9DA] text-sm text-[#1C1B17] hover:bg-[#F4EFE3]">
                  <span className="truncate">{c.name ?? c.symbol}</span>
                  <span className="flex-none font-mono text-[10.5px] text-[#8A8476]">{c.symbol.replace(/\.(NS|BO)$/, '')}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}
