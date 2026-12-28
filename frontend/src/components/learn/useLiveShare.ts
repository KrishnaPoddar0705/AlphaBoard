import { useEffect, useRef, useState } from 'react'
import { liveShare, stepEnd } from '@/lib/learnScript'
import type { Step } from '@/lib/learn'

/** Seconds a step usually needs; the screen eases towards the step's end and waits there. */
const PACE_S = 9

/** How far to draw the loading screen for a build that is really running: null when there is none. */
export function useLiveShare(steps: Step[] | null): number | null {
  const from = steps ? liveShare(steps) : 0
  const to = stepEnd(from)
  const [share, setShare] = useState(0)
  const best = useRef(0)
  useEffect(() => {
    if (!steps) { best.current = 0; return }
    const t0 = performance.now()
    const t = window.setInterval(() => {
      const eased = from + (to - from) * 0.95 * (1 - Math.exp(-(performance.now() - t0) / 1000 / PACE_S))
      best.current = Math.max(best.current, eased)
      setShare(best.current)
    }, 200)
    return () => window.clearInterval(t)
    // Restart only when the build moves on, not on every poll that returns the same step.
  }, [!steps, from, to]) // eslint-disable-line react-hooks/exhaustive-deps
  return steps ? share : null
}
