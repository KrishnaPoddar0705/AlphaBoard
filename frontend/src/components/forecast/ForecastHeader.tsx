import { CalendarClock, Lock, RotateCw } from 'lucide-react'
import { fmtDate, type NextResults } from '@/lib/forecast'

interface Props {
  name: string; symbol: string; next: NextResults; generatedAt: string
  seal: { sha256: string; sealed_at: string } | null
  /** Why nothing is sealed, when it is not. */
  sealNote?: string | null
  onRefresh?: () => void; busy?: boolean
}

/** Company, when it reports next, and whether the forecast below is locked in. */
export default function ForecastHeader({ name, symbol, next, generatedAt, seal, sealNote, onRefresh, busy }: Props) {
  return (
    <header className="flex flex-col gap-3 border-b border-[#D7D0C2] pb-4 lg:flex-row lg:items-end lg:justify-between">
      <div className="min-w-0">
        <p className="font-mono text-[12px] text-[#8A8476]">{symbol}</p>
        <h2 className="font-mono text-2xl font-semibold text-[#1C1B17]">{name}</h2>
        <p className="mt-0.5 text-[12.5px] text-[#6F6A60]">
          Scanned {fmtDate(generatedAt)}
          {onRefresh && (
            <button type="button" onClick={onRefresh} disabled={busy} className="ml-2 inline-flex min-h-8 items-center gap-1 underline underline-offset-2 disabled:opacity-40">
              <RotateCw className="h-3 w-3" aria-hidden /> Scan again
            </button>
          )}
        </p>
      </div>
      <dl className="grid gap-2 sm:grid-cols-2 lg:min-w-[560px]">
        <div className="flex gap-2.5 rounded-md bg-[#EFE9DA] px-3 py-2">
          <CalendarClock className="mt-0.5 h-4 w-4 flex-none text-[#6F6A60]" aria-hidden />
          <div className="min-w-0">
            <dt className="text-[12px] text-[#6F6A60]">{next.label} results, {next.status}</dt>
            <dd className="font-mono text-[15px] font-semibold text-[#1C1B17]">{fmtDate(next.date)}</dd>
            <dd className="text-[11.5px] leading-snug text-[#6F6A60]">
              {next.url ? <a className="underline" href={next.url} target="_blank" rel="noreferrer">{next.source}</a> : next.source}
            </dd>
          </div>
        </div>
        <div className="flex gap-2.5 rounded-md bg-[#EFE9DA] px-3 py-2">
          <Lock className="mt-0.5 h-4 w-4 flex-none text-[#6F6A60]" aria-hidden />
          <div className="min-w-0">
            <dt className="text-[12px] text-[#6F6A60]">Forecast</dt>
            <dd className="font-mono text-[15px] font-semibold text-[#1C1B17]">{seal ? `Sealed ${fmtDate(seal.sealed_at)}` : 'Not sealed'}</dd>
            <dd className="text-[11.5px] leading-snug text-[#6F6A60]">
              {seal ? <span title={seal.sha256} className="font-mono">SHA-256 {seal.sha256.slice(0, 16)}…</span> : sealNote ?? 'It can still change.'}
            </dd>
          </div>
        </div>
      </dl>
    </header>
  )
}
