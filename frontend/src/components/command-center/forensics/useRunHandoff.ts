import { useEffect, useState } from 'react'

/**
 * The hand-off from a run's live checklist to its report.
 *
 * Without it the checklist vanished the instant the row turned 'ready' and the report
 * appeared in its place -- a jump. Only a run watched on this screen hands off:
 *
 *   live   -- the run is in flight; the checklist ticks.
 *   done   -- it finished: the checklist stays, every item settled, "Report ready" (HOLD_MS).
 *   out    -- the checklist fades away (ProgressExit calls `left` when its tween ends).
 *   report -- the report fades in (React Bits FadeContent) when `animate` is true.
 *
 * A report that was already finished when the stock was opened shows at once, and a
 * failed run drops back to the empty state.
 */
export type HandoffPhase = 'idle' | 'live' | 'done' | 'out' | 'report'

const HOLD_MS = 1100

export function useRunHandoff(running: boolean, reportReady: boolean, failed: boolean) {
  // Derived during render (React's "adjusting state when a prop changes" pattern), so
  // no effect sets state synchronously; only the hold timer and the exit tween do.
  const [watched, setWatched] = useState(running)
  const [stage, setStage] = useState<'done' | 'out' | 'report'>('done')
  const [animate, setAnimate] = useState(false)

  if (running && (!watched || stage !== 'done' || animate)) {
    setWatched(true)
    setStage('done')
    setAnimate(false)
  }
  if (!running && failed && watched) setWatched(false)

  const phase: HandoffPhase = running ? 'live'
    : failed ? 'idle'
    : !watched ? (reportReady ? 'report' : 'idle')
    : !reportReady ? 'live'   // ended; its report is still loading
    : stage

  useEffect(() => {
    if (phase !== 'done') return
    const t = window.setTimeout(() => setStage('out'), HOLD_MS)
    return () => window.clearTimeout(t)
  }, [phase])

  return {
    phase,
    animate: phase === 'report' && animate,
    left: () => {
      setAnimate(true)
      setStage('report')
    },
  }
}
