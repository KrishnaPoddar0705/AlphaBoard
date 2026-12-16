import { useEffect, useMemo, useState } from 'react'
import type { CheckStatus, ForensicReport, RunProgress } from '@/lib/commandCenter/forensics'

/**
 * What a run watched on this screen looks like, from the click to the report -- one
 * continuous sequence, never dropping back to the empty "Run Forensics" state:
 *
 *   run            the checklist: data steps tick live; then the checks are revealed one
 *                  at a time, each with its own short progress bar (0.1-0.5 s), in the
 *                  order the cards show them. A check is only revealed once the engine
 *                  has its real result -- the pacing is presentation, the results are not.
 *   exit-run       the finished checklist fades out (ProgressExit).
 *   skeleton       an optimistic report skeleton -- the counts are already real -- while
 *                  the patterns, score and write-up finish and the report loads.
 *   exit-skeleton  the skeleton fades out.
 *   report         the report fades in (React Bits FadeContent).
 *
 * A stock opened with a finished report shows it at once; a failed run returns to the
 * empty state with its error.
 */
export type Stage = 'run' | 'exit-run' | 'skeleton' | 'exit-skeleton' | 'report'
type Shown = 'pending' | 'running' | CheckStatus

const SKELETON_MIN_MS = 650
const DONE_HOLD_MS = 450

/** 100-500 ms per check, fixed per check so a replay always paces the same way. */
export function checkMs(id: string, status?: Shown): number {
  if (status === 'NOT_APPLICABLE') return 100
  let h = 0
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return 100 + (h % 401)
}

const sig = (p: RunProgress | null) =>
  p ? p.steps.map((s) => `${s.status}:${s.detail ?? ''}`).join('|') + p.checks.map((c) => c.status[0]).join('') : ''

const isFinal = (s: string | undefined) => !!s && s !== 'pending' && s !== 'running'

interface Args {
  running: boolean
  failed: boolean
  live: RunProgress | null | undefined
  report: ForensicReport | null | undefined
}

export function useRunPresentation({ running, failed, live, report }: Args) {
  const [watched, setWatched] = useState(running)
  const [stage, setStage] = useState<Stage>('run')
  const [cursor, setCursor] = useState(0)
  const [snap, setSnap] = useState<RunProgress | null>(live ?? null)
  const [animate, setAnimate] = useState(false)

  // Derived during render ("adjusting state when a prop changes"), not in effects.
  // A run starting (or re-run from a report) restarts the sequence; the server can still
  // be writing the summary after the checks are all shown, so only the edge resets.
  const [wasRunning, setWasRunning] = useState(running)
  if (running !== wasRunning) {
    setWasRunning(running)
    if (running) { setWatched(true); setStage('run'); setCursor(0); setAnimate(false); setSnap(live ?? null) }
  }
  if (failed && watched) setWatched(false)
  // Polling stops at the end of a run, so keep the last snapshot; compare by content so a
  // re-fetched but unchanged snapshot is not a new state.
  if (live && watched && live !== snap && sig(live) !== sig(snap)) setSnap(live)

  const finalStatus = useMemo(() => {
    const m = new Map<string, string>()
    for (const c of snap?.checks ?? []) m.set(c.id, c.status)
    for (const c of report?.checks ?? []) m.set(c.id, c.status)   // the saved report is the last word
    return m
  }, [snap, report])

  // Card order: category by category, the checks within each in engine order.
  const order = useMemo(() => {
    if (!snap) return []
    return snap.categories.flatMap((cat) => snap.checks.filter((c) => c.category === cat.key))
  }, [snap])

  const replayDone = watched && (order.length > 0 ? cursor >= order.length : !!report)
  const next = order[cursor]
  const nextStatus = next ? finalStatus.get(next.id) : undefined

  // Reveal the next check once its result exists.
  useEffect(() => {
    if (!watched || stage !== 'run' || !next || !isFinal(nextStatus)) return
    const t = window.setTimeout(() => setCursor((c) => c + 1), checkMs(next.id, nextStatus as Shown))
    return () => window.clearTimeout(t)
  }, [watched, stage, next, nextStatus])

  // All checks shown: a beat on the full checklist, then out to the skeleton.
  useEffect(() => {
    if (!replayDone || stage !== 'run') return
    const t = window.setTimeout(() => setStage('exit-run'), DONE_HOLD_MS)
    return () => window.clearTimeout(t)
  }, [replayDone, stage])

  // The skeleton stays long enough to read as a step, then leaves once the report is here.
  const [skeletonAt, setSkeletonAt] = useState(0)
  useEffect(() => {
    if (stage !== 'skeleton' || !report) return
    const wait = Math.max(0, SKELETON_MIN_MS - (Date.now() - skeletonAt))
    const t = window.setTimeout(() => setStage('exit-skeleton'), wait)
    return () => window.clearTimeout(t)
  }, [stage, report, skeletonAt])

  // What the checklist shows: checks up to the cursor with their results, the one at the
  // cursor running, the rest pending; the closing steps wait for the reveal to finish.
  const display = useMemo<RunProgress | null>(() => {
    if (!snap) return null
    const shown = new Map<string, Shown>()
    order.forEach((c, i) => shown.set(c.id, i < cursor ? (finalStatus.get(c.id) as Shown) : i === cursor && isFinal(finalStatus.get(c.id)) ? 'running' : 'pending'))
    const ended = !running
    return {
      ...snap,
      steps: snap.steps.map((s) => {
        if (s.group === 'finish' && !replayDone) return { ...s, status: 'pending' }
        if (ended && (s.status === 'pending' || s.status === 'running')) return { ...s, status: 'done' }
        return s
      }),
      checks: snap.checks.map((c) => ({ ...c, status: shown.get(c.id) ?? c.status })),
    }
  }, [snap, order, cursor, finalStatus, running, replayDone])

  const counts = useMemo(() => {
    const out: Partial<Record<CheckStatus, number>> = {}
    for (const s of finalStatus.values()) if (isFinal(s)) out[s as CheckStatus] = (out[s as CheckStatus] ?? 0) + 1
    return out
  }, [finalStatus])

  return {
    watched,
    stage: watched ? stage : report ? 'report' as Stage : null,
    animate: animate && stage === 'report',
    display,
    active: next && isFinal(nextStatus) && stage === 'run' ? { id: next.id, ms: checkMs(next.id, nextStatus as Shown) } : null,
    counts,
    finishing: snap?.steps.filter((s) => s.group === 'finish') ?? [],
    left: () => {
      if (stage === 'exit-run') { setSkeletonAt(Date.now()); setStage('skeleton') }
      else if (stage === 'exit-skeleton') { setAnimate(true); setStage('report') }
    },
  }
}
