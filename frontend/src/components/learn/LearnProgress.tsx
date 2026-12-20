import type { Step } from '@/lib/learn'

const MARK = { pending: '○', running: '◐', done: '●', failed: '✕', skipped: '–' } as const

/** The build checklist, ticked off as the backend works (15–40 s). */
export default function LearnProgress({ steps, symbol }: { steps: Step[]; symbol: string }) {
  return (
    <div className="mx-auto w-full max-w-md rounded-md border border-[#D7D0C2] bg-[#FFFDF6] p-4 font-mono text-xs" aria-live="polite">
      <p className="mb-2 text-[10px] uppercase tracking-[0.12em] text-[#8A8476]">Building the map · {symbol}</p>
      <ol className="space-y-1.5">
        {steps.map((s) => (
          <li key={s.key} className="flex items-center gap-2" style={{ color: s.status === 'pending' ? '#A39D8E' : '#1C1B17' }}>
            <span className={s.status === 'running' ? 'animate-pulse text-[#D9481C]' : ''}>{MARK[s.status]}</span>
            <span>{s.label}</span>
            {s.status === 'skipped' && <span className="text-[#8A8476]">· not filed, will estimate</span>}
          </li>
        ))}
      </ol>
    </div>
  )
}
