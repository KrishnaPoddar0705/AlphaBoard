import { useEffect, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, CircleCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { ForensicReport } from '@/lib/commandCenter/forensics'
import { deckFor } from '@/lib/commandCenter/forensicsReview'
import { useAcknowledgeFlag, useFlagReviews } from '@/hooks/commandCenter/useForensicsReview'
import FlagCard from './FlagCard'
import { STATUS_COLOR, scoreColor } from './forensicsFormat'

interface Props {
  report: ForensicReport
  coverageId: string
  ticker: string
  /** The run's finished_at: which run these acknowledgements belong to. */
  runFinishedAt: string
  /** Opens the flag's row in the full report below. */
  onShowWorking: (checkId: string) => void
  onOpenFull: () => void
}

/**
 * The first thing a finished report shows: its red flags as a deck of flashcards, one at a
 * time. Each is read, commented on and acknowledged -- which logs it on the stock's
 * timeline -- before the analyst goes on to the full report.
 */
export default function FlagDeck({ report, coverageId, ticker, runFinishedAt, onShowWorking, onOpenFull }: Props) {
  const [withWatch, setWithWatch] = useState(false)
  const deck = useMemo(() => deckFor(report, withWatch), [report, withWatch])
  const reviews = useFlagReviews(coverageId, runFinishedAt)
  const ack = useAcknowledgeFlag()
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const byCheck = useMemo(() => new Map((reviews.data?.reviews ?? []).map((r) => [r.check_id, r])), [reviews.data])
  const done = deck.filter((c) => byCheck.has(c.id)).length
  const watchCount = report.counts.AMBER ?? 0

  // null until the analyst moves: the deck then opens on the first card still to review.
  const [picked, setPicked] = useState<number | null>(null)
  const firstOpen = deck.findIndex((c) => !byCheck.has(c.id))
  const index = Math.min(picked ?? Math.max(firstOpen, 0), Math.max(deck.length - 1, 0))
  const setIndex = (f: (i: number) => number) => setPicked((p) => f(p ?? index))

  const go = (i: number) => setPicked(Math.max(0, Math.min(deck.length - 1, i)))
  const check = deck[index]

  const acknowledge = (comment: string) => {
    if (!check) return
    ack.mutate({ coverageId, runFinishedAt, report, check, comment }, {
      onSuccess: () => {
        // On to the next card still open, if any.
        const next = deck.findIndex((c, i) => i > index && !byCheck.has(c.id))
        if (next >= 0) setPicked(next)
      },
    })
  }

  // Arrow keys move through the deck, except while typing a comment.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'TEXTAREA' || t.tagName === 'INPUT' || t.isContentEditable)) return
      if (e.key === 'ArrowRight') setIndex((i) => Math.min(deck.length - 1, i + 1))
      if (e.key === 'ArrowLeft') setIndex((i) => Math.max(0, i - 1))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const all = deck.length > 0 && done === deck.length

  return (
    <section className="fx-no-print flex flex-col gap-3" aria-label="Red flags to review">
      <header className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-[#D06030]">Review the red flags</p>
          <p className="font-mono text-[12px] text-[#3F3C35]">
            Risk <b style={{ color: scoreColor(report.score.overall) }}>{report.score.overall ?? '—'}/100 {report.score.band ?? ''}</b>
            {' '}· {report.score.coverage_pct}% coverage · <b>{done}</b> of {deck.length} acknowledged
          </p>
        </div>
        {watchCount > 0 && (
          <label className="flex cursor-pointer items-center gap-1.5 font-mono text-[11px] text-[#3F3C35]">
            <input type="checkbox" checked={withWatch} onChange={(e) => setWithWatch(e.target.checked)} className="accent-[#1C1B17]" />
            Include {watchCount} watch item{watchCount === 1 ? '' : 's'}
          </label>
        )}
      </header>

      {deck.length > 0 && (
        <div className="flex h-1.5 gap-0.5" aria-hidden>
          {deck.map((c, i) => (
            <button key={c.id} type="button" tabIndex={-1} onClick={() => go(i)} title={c.name}
              className={`h-full flex-1 rounded-sm transition-opacity ${i === index ? 'opacity-100' : 'opacity-50 hover:opacity-80'}`}
              style={{ background: byCheck.has(c.id) ? '#2F8F5B' : STATUS_COLOR[c.status] }} />
          ))}
        </div>
      )}

      {deck.length === 0 ? (
        <div className="rounded-md border border-dashed border-[#C9C1AF] px-4 py-8 text-center">
          <p className="font-mono text-[12px] text-[#3F3C35]">No check raised a red flag on the data available{watchCount ? ' -- tick "Include watch items" to review the amber ones' : ''}.</p>
          <Button variant="outline" size="sm" className="mt-3" onClick={onOpenFull}>Open the full report</Button>
        </div>
      ) : check ? (
        <FlagCard
          key={check.id}
          report={report}
          check={check}
          ticker={ticker}
          review={byCheck.get(check.id)}
          saving={ack.isPending && ack.variables?.check.id === check.id}
          canReview={!reviews.data?.missingTable}
          comment={drafts[check.id] ?? ''}
          onComment={(text) => setDrafts((d) => ({ ...d, [check.id]: text }))}
          onAcknowledge={acknowledge}
          onShowWorking={() => onShowWorking(check.id)}
        />
      ) : null}

      {deck.length > 0 && (
        <nav className="flex items-center justify-between gap-2">
          <Button variant="outline" size="sm" onClick={() => go(index - 1)} disabled={index === 0}>
            <ChevronLeft className="h-3.5 w-3.5" /> Previous
          </Button>
          <span className="font-mono text-[11px] tabular-nums text-[#6F6A60]">{index + 1} / {deck.length}</span>
          <Button variant="outline" size="sm" onClick={() => go(index + 1)} disabled={index >= deck.length - 1}>
            Next <ChevronRight className="h-3.5 w-3.5" />
          </Button>
        </nav>
      )}

      {all && (
        <p className="flex flex-wrap items-center gap-2 rounded border border-[#2F8F5B] bg-[#EEF6EF] px-3 py-2 font-mono text-[12px] text-[#1C1B17]">
          <CircleCheck className="h-4 w-4 text-[#2F8F5B]" /> Every flag on this run is acknowledged and in the stock's log.
          <button type="button" onClick={onOpenFull} className="ml-auto underline underline-offset-2">Read the full report</button>
        </p>
      )}
    </section>
  )
}
