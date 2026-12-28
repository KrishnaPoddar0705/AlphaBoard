import type { WhatIf } from '@/lib/learnWhatIf'

/** "If this happens, that follows": each worked out from the cost split, not written by the AI. */
export default function WhatIfCards({ cards, onTry }: { cards: WhatIf[]; onTry: (w: WhatIf) => void }) {
  if (!cards.length) return null
  return (
    <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="What would change the numbers">
      {cards.map((c) => (
        <li key={c.id} className="flex flex-col gap-2 rounded-md border border-[#D7D0C2] bg-[#FFFDF6] p-3.5">
          <h3 className="text-[15px] font-semibold leading-snug text-[#1C1B17]">
            If {c.cause}, {c.metric} <span style={{ color: c.good ? '#2F7D51' : '#C23E16' }}>{c.effect}</span>.
          </h3>
          <p className="text-[12.5px] leading-snug text-[#6F6A60]">{c.note}</p>
          {c.playable && (
            <button type="button" onClick={() => onTry(c)}
              className="mt-auto min-h-8 self-start font-mono text-[11px] text-[#4A463D] underline underline-offset-4 hover:text-[#1C1B17]">
              Try it in Fig 3
            </button>
          )}
        </li>
      ))}
    </ul>
  )
}
