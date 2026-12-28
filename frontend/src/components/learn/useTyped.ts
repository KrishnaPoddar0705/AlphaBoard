import { useEffect, useState } from 'react'
import { useReducedMotion } from 'framer-motion'

/** `text` as typed so far: all of it is on screen within `seconds`, at a readable pace when there is time. */
export function useTyped(text: string, seconds: number): string {
  const still = useReducedMotion()
  const [at, setAt] = useState({ text, n: 0 })
  useEffect(() => {
    if (still) return
    const t0 = performance.now()
    const perSecond = Math.max(32, text.length / Math.max(seconds, 0.2))
    const t = window.setInterval(() => {
      const n = Math.min(text.length, Math.floor(((performance.now() - t0) / 1000) * perSecond))
      setAt({ text, n })
      if (n >= text.length) window.clearInterval(t)
    }, 33)
    return () => window.clearInterval(t)
  }, [text, seconds, still])
  if (still) return text
  return at.text === text ? text.slice(0, at.n) : ''
}
