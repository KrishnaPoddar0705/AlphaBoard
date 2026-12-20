import { useEffect, useRef, useState } from 'react'

const R = 46, CX = 60, CY = 58
const polar = (f: number, r = R): [number, number] => {
  const a = Math.PI * (1 - f)
  return [CX + r * Math.cos(a), CY - r * Math.sin(a)]
}

/**
 * A dial gauge in the anatomy style: tick ring, a needle that eases to the value
 * (exponential follow, still under reduced motion) and a ghost needle at the base.
 */
export default function Dial({ label, value, base, min, max, unit, signed }: {
  label: string; value: number; base: number; min: number; max: number; unit: string; signed?: boolean
}) {
  const shown = useFollow(value)
  const f = (v: number) => Math.min(Math.max((v - min) / (max - min || 1), 0), 1)
  const [nx, ny] = polar(f(shown), R - 8)
  const [bx, by] = polar(f(base), R - 8)
  const ticks = Array.from({ length: 21 }, (_, i) => {
    const [x0, y0] = polar(i / 20, R)
    const [x1, y1] = polar(i / 20, R - (i % 5 === 0 ? 6 : 3))
    return <line key={i} x1={x0} y1={y0} x2={x1} y2={y1} stroke={i % 5 === 0 ? '#1C1B17' : '#B3AC9B'} strokeWidth={i % 5 === 0 ? 1 : 0.7} />
  })
  const worse = value < base - 1e-6
  return (
    <figure className="rounded-md border border-[#D7D0C2] bg-[#FFFDF6] p-2">
      <svg viewBox="0 0 120 70" className="w-full" aria-label={`${label}: ${value.toFixed(1)}${unit}`}>
        <path d={`M${polar(0)[0]} ${polar(0)[1]}A${R} ${R} 0 0 1 ${polar(1)[0]} ${polar(1)[1]}`} fill="none" stroke="#D6CFBE" strokeWidth={0.8} />
        {ticks}
        <line x1={CX} y1={CY} x2={bx} y2={by} stroke="#B3AC9B" strokeWidth={1} strokeDasharray="2 2" />
        <line x1={CX} y1={CY} x2={nx} y2={ny} stroke={worse ? '#D9481C' : '#1C1B17'} strokeWidth={1.6} strokeLinecap="round" />
        <circle cx={CX} cy={CY} r={3.2} fill="#FFFDF6" stroke="#1C1B17" />
        <circle cx={CX} cy={CY} r={0.9} fill="#1C1B17" />
      </svg>
      <figcaption className="-mt-1 text-center font-mono">
        <span className="block text-lg tabular-nums" style={{ color: worse ? '#D9481C' : '#1C1B17' }}>
          {signed && value > 0 ? '+' : ''}{value.toFixed(1)}{unit}
        </span>
        <span className="text-[9.5px] uppercase tracking-[0.1em] text-[#8A8476]">{label}</span>
      </figcaption>
    </figure>
  )
}

function useFollow(target: number) {
  const [v, setV] = useState(target)
  const cur = useRef(target)
  useEffect(() => {
    // Reduced motion: the needle jumps in one frame instead of easing.
    const rate = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 1 : 0.18
    let raf = 0
    const step = () => {
      cur.current += (target - cur.current) * rate
      if (Math.abs(target - cur.current) < 0.01) cur.current = target
      setV(cur.current)
      if (cur.current !== target) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [target])
  return v
}
