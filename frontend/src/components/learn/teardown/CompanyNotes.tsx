import type { LearnMap } from '@/lib/learn'

/** What protects the company and what threatens it, and, where the flow leaves it out, what it sells. */
export default function CompanyNotes({ map, offerings }: { map: LearnMap; offerings: boolean }) {
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {offerings && map.offerings.length > 0 && (
        <div className="md:col-span-2">
          <h3 className="mb-2 text-[13px] font-semibold text-[#1C1B17]">What {map.name} sells, as an estimated share of revenue</h3>
          <ul className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
            {map.offerings.map((o) => (
              <li key={o.name} className="text-[12.5px]">
                <div className="flex justify-between gap-3"><span>{o.name}</span><span className="font-mono tabular-nums text-[#6F6A60]">{o.share.toFixed(0)}%</span></div>
                <div className="mt-1 h-1.5 bg-[#ECE6D7]"><div className="h-full bg-[#1C1B17]" style={{ width: `${Math.min(o.share, 100)}%` }} /></div>
              </li>
            ))}
          </ul>
        </div>
      )}
      <Note title="Its edge" text={map.position.edge} ink="#2F7D51" />
      <Note title="Its biggest threat" text={map.position.risk} ink="#C23E16" />
    </div>
  )
}

function Note({ title, text, ink }: { title: string; text: string; ink: string }) {
  if (!text) return null
  return (
    <div className="rounded-md border border-[#D7D0C2] p-3.5">
      <h3 className="text-[13px] font-semibold" style={{ color: ink }}>{title}</h3>
      <p className="mt-1 text-[13px] leading-snug text-[#4A463D]">{text}</p>
    </div>
  )
}
