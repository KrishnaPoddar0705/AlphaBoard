import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * The teardown skill's auto tour: left alone, the canvas walks itself through `count`
 * items; any pick hands control to the visitor, and 25 s of quiet hands it back.
 * Under reduced motion it never advances on its own.
 */
export function useTour(count: number, everyMs = 3400, idleMs = 25000) {
  const [active, setActive] = useState(0)
  const [touring, setTouring] = useState(true)
  const idle = useRef<number | undefined>(undefined)

  useEffect(() => {
    if (!touring || count < 2) return
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    const t = window.setInterval(() => setActive((a) => (a + 1) % count), everyMs)
    return () => window.clearInterval(t)
  }, [touring, count, everyMs])

  useEffect(() => () => window.clearTimeout(idle.current), [])

  const pick = useCallback((i: number) => {
    setActive(i)
    setTouring(false)
    window.clearTimeout(idle.current)
    idle.current = window.setTimeout(() => setTouring(true), idleMs)
  }, [idleMs])

  return { active: Math.min(active, Math.max(count - 1, 0)), touring, pick }
}
