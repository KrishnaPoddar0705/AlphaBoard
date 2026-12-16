import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'
import { gsap } from 'gsap'

/**
 * Plays the finished checklist out -- fade, lift and soften -- then calls `onLeft`, which
 * swaps in the report (that one fades in through React Bits' FadeContent, the same GSAP
 * timing family, so the two read as one motion).
 */
export default function ProgressExit({ leaving, onLeft, children }: { leaving: boolean; onLeft: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const done = useRef(onLeft)
  useEffect(() => { done.current = onLeft })

  useLayoutEffect(() => {
    if (!leaving || !ref.current) return
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      done.current()
      return
    }
    const tween = gsap.to(ref.current, {
      autoAlpha: 0, y: -12, scale: 0.985, filter: 'blur(6px)', duration: 0.45, ease: 'power2.in',
      onComplete: () => done.current(),
    })
    return () => { tween.kill() }
  }, [leaving])

  return <div ref={ref}>{children}</div>
}
