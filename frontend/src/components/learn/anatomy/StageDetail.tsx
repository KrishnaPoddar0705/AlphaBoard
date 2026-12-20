import type { LearnMap, Stage } from '@/lib/learn'

const MARGIN_BARS = { thin: 1, moderate: 2, fat: 3 } as const

/** Beside the close-up: the stage the tour is on, where the company sits, what it sells. */
export default function StageDetail({ map, stage, index }: { map: LearnMap; stage?: Stage; index: number }) {
  if (!stage) return null
  const company = stage.kind === 'company'
  return (
    <aside className="flex flex-col gap-3 text-[#1C1B17]">
      <div key={stage.id} className="lr-fade rounded-md border border-[#D7D0C2] bg-[#FFFDF6] p-3"
        style={company ? { borderColor: '#D9481C' } : undefined}>
        <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-[#8A8476]">Stage {index + 1}{company ? ' · you are here' : ''}</p>
        <h3 className="mt-0.5 font-mono text-base font-semibold">{stage.label}</h3>
        <p className="mt-1 text-[13px] leading-snug text-[#4A463D]">{stage.does}</p>
        <div className="mt-2.5 flex items-center gap-2 font-mono text-[10.5px] text-[#8A8476]">
          <span>MARGIN</span>
          <span className="flex gap-0.5">
            {[1, 2, 3].map((n) => (
              <span key={n} className="h-2.5 w-5 border border-[#1C1B17]"
                style={{ background: n <= MARGIN_BARS[stage.margin] ? (company ? '#D9481C' : '#1C1B17') : 'transparent' }} />
            ))}
          </span>
          <span className="uppercase text-[#1C1B17]">{stage.margin}</span>
        </div>
        {stage.players.length > 0 && (
          <div className="mt-2.5 flex flex-wrap gap-1">
            {stage.players.map((p) => (
              <span key={p} className="rounded-sm border border-[#D7D0C2] bg-[#F7F3E7] px-1.5 py-0.5 font-mono text-[10.5px]">{p}</span>
            ))}
          </div>
        )}
      </div>

      <div className="grid content-start grid-cols-2 gap-2 font-mono text-[11px] leading-snug">
        <div className="rounded-md border border-[#D7D0C2] p-2">
          <p className="text-[10px] uppercase tracking-[0.1em] text-[#2F8F5B]">Edge</p>
          <p className="mt-0.5 text-[#4A463D]">{map.position.edge || '–'}</p>
        </div>
        <div className="rounded-md border border-[#D7D0C2] p-2">
          <p className="text-[10px] uppercase tracking-[0.1em] text-[#D9481C]">Threat</p>
          <p className="mt-0.5 text-[#4A463D]">{map.position.risk || '–'}</p>
        </div>
      </div>

      {map.offerings.length > 0 && (
        <div>
          <p className="mb-1 font-mono text-[10px] uppercase tracking-[0.12em] text-[#8A8476]">What it sells · est. share of revenue</p>
          <ul className="space-y-1">
            {map.offerings.map((o) => (
              <li key={o.name} className="font-mono text-[11px]">
                <div className="flex justify-between gap-2"><span className="truncate">{o.name}</span><span className="tabular-nums text-[#8A8476]">{o.share.toFixed(0)}%</span></div>
                <div className="mt-0.5 h-1.5 bg-[#ECE6D7]"><div className="h-full bg-[#1C1B17]" style={{ width: `${Math.min(o.share, 100)}%` }} /></div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </aside>
  )
}
