import { RotateCw } from 'lucide-react'
import { fmtCr, fmtPct, type LearnMap } from '@/lib/learn'

/** Who the company is, in one line, with the two filed numbers everything else scales by. */
export default function LearnHeader({ map, onRebuild, busy }: { map: LearnMap; onRebuild?: () => void; busy: boolean }) {
  const built = new Date(map.generated_at)
  return (
    <header className="grid gap-3 border-b border-[#D7D0C2] pb-3 md:grid-cols-[minmax(0,1fr)_auto]">
      <div className="min-w-0">
        <p className="font-mono text-[10.5px] uppercase tracking-[0.12em] text-[#8A8476]">
          {map.symbol}{map.sector ? ` · ${map.sector}` : ''}{map.industry_tag && map.industry_tag !== map.sector ? ` · ${map.industry_tag}` : ''}
        </p>
        <h2 className="font-mono text-xl font-semibold text-[#1C1B17]">{map.name}</h2>
        <p className="mt-0.5 text-sm text-[#4A463D]">{map.one_liner}</p>
        {map.industry.how_it_works && <p className="mt-1 text-[13px] text-[#8A8476]">{map.industry.how_it_works}</p>}
        <p className="mt-1 font-mono text-[10.5px] text-[#8A8476]">Data as of {built.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</p>
      </div>
      <div className="flex items-end gap-4 font-mono">
        <Figure k="Revenue · TTM" v={fmtCr(map.pnl.revenue)} hide={map.pnl.revenue == null} />
        <Figure k={map.pnl.opm_estimated ? 'Op. margin · est.' : 'Op. margin'} v={fmtPct(map.pnl.opm)} />
        {onRebuild && <button type="button" onClick={onRebuild} disabled={busy} title={`Built ${built.toLocaleDateString()} · rebuild`}
          className="flex items-center gap-1 rounded-sm border border-[#D7D0C2] px-2 py-1 text-[10.5px] text-[#4A463D] hover:border-[#1C1B17] disabled:opacity-40">
          <RotateCw className="h-3 w-3" /> Rebuild
        </button>}
      </div>
    </header>
  )
}

function Figure({ k, v, hide }: { k: string; v: string; hide?: boolean }) {
  if (hide) return null
  return (
    <div>
      <p className="text-[9.5px] uppercase tracking-[0.1em] text-[#8A8476]">{k}</p>
      <p className="text-lg tabular-nums text-[#1C1B17]">{v}</p>
    </div>
  )
}
