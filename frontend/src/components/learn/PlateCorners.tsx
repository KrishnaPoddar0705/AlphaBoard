/** A figure's top line: its number and name on the left, one live reading on the right. */
export default function PlateCorners({ fig, title, readout }: { fig: string; title: string; readout: string }) {
  return (
    <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 font-mono text-[11px] text-[#6F6A60]">
      <h2><span className="text-[#1C1B17]">{fig}</span> · {title}</h2>
      <span className="tabular-nums text-[#4A463D]">{readout}</span>
    </div>
  )
}
