import type { Input } from '@/lib/learn'

const W = 280, H = 84, PAD = 4

/**
 * Two years of weekly closes, then the 26-week projection as a 1σ/2σ fan. The stock is
 * drawn faint behind, rescaled to the same box, so co-movement is visible at a glance.
 */
export default function Spark({ input, stock }: { input: Input; stock: [number, number][] | null }) {
  const hist = input.history ?? []
  const proj = input.projection?.points ?? []
  if (hist.length < 2) return null
  const t0 = hist[0][0], t1 = proj.length ? proj[proj.length - 1].t : hist[hist.length - 1][0]
  const values = [...hist.map((h) => h[1]), ...proj.flatMap((p) => [p.lo2, p.hi2])]
  const lo = Math.min(...values), hi = Math.max(...values)
  const x = (t: number) => PAD + ((t - t0) / (t1 - t0 || 1)) * (W - PAD * 2)
  const y = (v: number) => H - PAD - ((v - lo) / (hi - lo || 1)) * (H - PAD * 2)
  const line = (pts: [number, number][]) => pts.map(([t, v], i) => `${i ? 'L' : 'M'}${x(t).toFixed(1)} ${y(v).toFixed(1)}`).join('')
  const band = (a: 'lo1' | 'lo2', b: 'hi1' | 'hi2') =>
    line(proj.map((p) => [p.t, p[b]])) + proj.slice().reverse().map((p) => `L${x(p.t).toFixed(1)} ${y(p[a]).toFixed(1)}`).join('') + 'Z'

  // The stock, rescaled into this box over the same window.
  const tNow = hist[hist.length - 1][0]
  const st = (stock ?? []).filter(([t]) => t >= t0 && t <= tNow)
  const sLo = Math.min(...st.map((s) => s[1])), sHi = Math.max(...st.map((s) => s[1]))
  const stockD = st.length > 2
    ? st.map(([t, v], i) => `${i ? 'L' : 'M'}${x(t).toFixed(1)} ${(H - PAD - ((v - sLo) / (sHi - sLo || 1)) * (H - PAD * 2)).toFixed(1)}`).join('')
    : ''
  const nowX = x(tNow)

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-[84px] w-full" aria-hidden="true">
      <line x1={nowX} x2={nowX} y1={PAD} y2={H - PAD} stroke="#D6CFBE" strokeDasharray="2 3" />
      {stockD && <path d={stockD} fill="none" stroke="#B3AC9B" strokeWidth={1} />}
      {proj.length > 1 && <path d={band('lo2', 'hi2')} fill="#D9481C" fillOpacity={0.08} />}
      {proj.length > 1 && <path d={band('lo1', 'hi1')} fill="#D9481C" fillOpacity={0.16} />}
      <path d={line(hist)} fill="none" stroke="#1C1B17" strokeWidth={1.3} />
      {proj.length > 1 && <path d={line(proj.map((p) => [p.t, p.mid]))} fill="none" stroke="#D9481C" strokeWidth={1.3} strokeDasharray="3 2" />}
      <circle cx={nowX} cy={y(hist[hist.length - 1][1])} r={2.4} fill="#FFFDF6" stroke="#1C1B17" />
    </svg>
  )
}
