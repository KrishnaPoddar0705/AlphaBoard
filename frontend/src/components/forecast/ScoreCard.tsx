import type { Report, Score, Status } from '@/lib/forecast'
import { STATUS } from '@/lib/forecast'
import { Section } from './ui'

const ORDER: Status[] = ['delivered', 'partly', 'missed', 'walked_back']

/** How often management's checkable promises came true, and what was left out of that. */
export default function ScoreCard({ score, counts, calls }: { score: Score; counts: Report['counts']; calls: number }) {
  const c = score.counts, n = (s: Status) => c[s] ?? 0
  const live = n('on_track') + n('off_track') + n('open')
  return (
    <Section title="Promise score" note="How often management's checkable promises came true. Recent and firmer promises count for more. A short record is pulled towards 50.">
      <div className="grid gap-4 md:grid-cols-[auto_minmax(0,1fr)] md:items-center md:gap-8">
        <div>
          {score.score != null ? (
            <p className="font-mono text-5xl font-semibold tabular-nums text-[#1C1B17]">{score.score}<span className="text-lg font-normal text-[#8A8476]"> / 100</span></p>
          ) : (
            <p className="max-w-[16rem] font-mono text-lg font-semibold text-[#1C1B17]">Not enough evidence for a score</p>
          )}
          <p className="mt-1 text-[12.5px] text-[#6F6A60]">
            {score.resolved} settled promise{score.resolved === 1 ? '' : 's'}{score.score == null ? `, ${score.needed} needed` : ''}
          </p>
        </div>
        <div className="min-w-0">
          {score.resolved > 0 && (
            <div className="flex h-7 gap-0.5 overflow-hidden rounded" role="img" aria-label={ORDER.map((s) => `${STATUS[s].label} ${n(s)}`).join(', ')}>
              {ORDER.filter((s) => n(s) > 0).map((s) => (
                <span key={s} className="flex min-w-6 items-center justify-center font-mono text-[12px]" style={{ flexGrow: n(s), background: STATUS[s].bg, color: STATUS[s].ink }}>{n(s)}</span>
              ))}
            </div>
          )}
          <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] text-[#4A463D]">
            {ORDER.map((s) => <li key={s}><span aria-hidden style={{ color: STATUS[s].ink }}>{STATUS[s].mark}</span> {STATUS[s].label} {n(s)}</li>)}
          </ul>
          <p className="mt-2 text-[12.5px] leading-snug text-[#6F6A60]">
            Not scored: {live} still open, {n('no_proof')} past their deadline with no proof either way, and {counts.untestable} of {counts.claims} statements
            too vague to test. From {calls} earnings calls.
          </p>
        </div>
      </div>
    </Section>
  )
}
