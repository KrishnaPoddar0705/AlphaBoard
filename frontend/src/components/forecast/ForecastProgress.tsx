import type { ForecastJob } from '@/lib/forecast'

const MARK = { pending: '○', running: '◐', done: '●', failed: '✕', skipped: '–' } as const

export default function ForecastProgress({ steps, symbol }: { steps: NonNullable<ForecastJob['progress']>; symbol: string }) {
  return (
    <div className="mx-auto w-full max-w-md rounded-md border border-[#D7D0C2] bg-[#FFFDF6] p-4 font-mono text-[13px]" aria-live="polite">
      <p className="mb-3 text-[#1C1B17]">Scanning {symbol}</p>
      <ol className="space-y-2">
        {steps.map((s) => (
          <li key={s.key} className="flex items-baseline gap-2" style={{ color: s.status === 'pending' ? '#8A8476' : '#1C1B17' }}>
            <span aria-hidden className={s.status === 'running' ? 'animate-pulse text-[#D9481C] motion-reduce:animate-none' : ''}>{MARK[s.status]}</span>
            <span>{s.label}{s.detail && <span className="text-[#6F6A60]"> · {s.detail}</span>}</span>
          </li>
        ))}
      </ol>
      <p className="mt-3 text-[12px] leading-snug text-[#6F6A60]">A first scan takes a few minutes. You can leave this page and come back.</p>
    </div>
  )
}
