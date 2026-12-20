import { Link } from 'react-router-dom'
import { Check, ExternalLink, ListTree } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import type { CheckResult, ForensicReport } from '@/lib/commandCenter/forensics'
import type { FlagReview } from '@/lib/commandCenter/forensicsReview'
import { Sparkline, StatusChip, TrendMark } from './forensicsUi'
import { STATUS_COLOR, fmtDate } from './forensicsFormat'

interface Props {
  report: ForensicReport
  check: CheckResult
  ticker: string
  review: FlagReview | undefined
  saving: boolean
  /** False while the reviews table is missing: the card reads, but cannot acknowledge. */
  canReview: boolean
  /** The unsent comment, kept by the deck so moving between cards does not lose it. */
  comment: string
  onComment: (text: string) => void
  onAcknowledge: (comment: string) => void
  onShowWorking: () => void
}

/**
 * One red flag as a flashcard: what was found, why it matters and what to check, then
 * the analyst's comment and the Acknowledge button that logs it on the stock's timeline.
 */
export default function FlagCard({ report, check, ticker, review, saving, canReview, comment, onComment, onAcknowledge, onShowWorking }: Props) {
  const n = report.narrative.flags[check.id]
  const category = report.categories.find((c) => c.key === check.category)?.label ?? check.category
  const color = STATUS_COLOR[check.status]

  return (
    <article
      className="flex min-h-[340px] flex-col gap-3 rounded-md border-2 bg-[#FFFDF7] p-4 shadow-[0_2px_0_#1C1B17] sm:p-5"
      style={{ borderColor: color }}
    >
      <header className="flex flex-wrap items-center gap-2">
        <StatusChip status={check.status} />
        <span className="font-mono text-[10px] uppercase tracking-[0.08em] text-[#6F6A60]">{category}</span>
        <span className="ml-auto font-mono text-[10px] text-[#8B857A]">
          {check.id}{check.confidence ? ` · ${check.confidence} confidence` : ''}{check.proxy ? ' · proxy' : ''}
        </span>
      </header>

      <div>
        <h4 className="font-mono text-lg font-semibold leading-tight text-[#1C1B17]">{check.name}</h4>
        <p className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1 font-mono text-[12px]">
          <span className="text-2xl font-semibold tabular-nums" style={{ color }}>{check.value ?? '—'}</span>
          {check.previous && <span className="text-[#8B857A]">prev {check.previous}</span>}
          {check.benchmark && <span className="text-[#6F6A60]">benchmark {check.benchmark}</span>}
          <TrendMark trend={check.trend} />
        </p>
      </div>

      <p className="text-[13.5px] leading-relaxed text-[#1C1B17]">{n?.why || check.explanation}</p>
      {n?.investigate && (
        <p className="rounded border-l-2 border-[#D06030] bg-[#FBF2E6] px-3 py-2 text-[12.5px] leading-snug text-[#3F3C35]">
          <b className="mr-1 font-mono text-[10px] uppercase tracking-[0.06em] text-[#D06030]">Investigate</b>{n.investigate}
        </p>
      )}

      <div className="flex flex-wrap items-end justify-between gap-3">
        {check.series ? <Sparkline series={check.series} color={color} /> : <span />}
        <button type="button" onClick={onShowWorking}
          className="inline-flex items-center gap-1 font-mono text-[11px] text-[#6F6A60] underline decoration-[#D7D0C2] underline-offset-2 hover:text-[#1C1B17]">
          <ListTree className="h-3 w-3" /> Formula, inputs and source
        </button>
      </div>

      <footer className="mt-auto border-t border-dashed border-[#D7D0C2] pt-3">
        {review ? (
          <div className="rounded border border-[#2F8F5B] bg-[#EEF6EF] px-3 py-2">
            <p className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-[#2F8F5B]">
              <Check className="h-3.5 w-3.5" /> Acknowledged {fmtDate(review.reviewed_at, true)}
              {review.event_id && (
                <Link to={`/command-center/stock/${encodeURIComponent(ticker)}?event=${review.event_id}`}
                  className="inline-flex items-center gap-1 text-[#1C1B17] underline decoration-[#9CC8AA] underline-offset-2">
                  In the log <ExternalLink className="h-2.5 w-2.5" />
                </Link>
              )}
            </p>
            {review.comment && <p className="mt-1 whitespace-pre-wrap text-[12.5px] leading-snug text-[#1C1B17]">{review.comment}</p>}
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            <label htmlFor={`fx-comment-${check.id}`} className="font-mono text-[10px] uppercase tracking-[0.08em] text-[#6F6A60]">
              Your comment
            </label>
            <Textarea
              id={`fx-comment-${check.id}`}
              value={comment}
              onChange={(e) => onComment(e.target.value)}
              placeholder="What explains it, what you checked, what you will ask management…"
              rows={3}
              className="resize-y bg-[#FBF7ED] text-[13px]"
              disabled={!canReview || saving}
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-mono text-[10px] text-[#8B857A]">
                {canReview ? 'Acknowledging adds this flag and your comment to the stock’s log.' : 'Apply migration_command_center_forensics_review.sql to acknowledge flags.'}
              </p>
              <Button size="sm" onClick={() => onAcknowledge(comment)} disabled={!canReview || saving}>
                <Check className="h-3.5 w-3.5" /> {saving ? 'Logging…' : 'Acknowledge & log'}
              </Button>
            </div>
          </div>
        )}
      </footer>
    </article>
  )
}
