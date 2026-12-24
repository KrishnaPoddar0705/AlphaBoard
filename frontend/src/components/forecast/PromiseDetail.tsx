import { quarterLabel, type PromiseRow } from '@/lib/forecast'
import { Quote } from './ui'

const FIRM = { commitment: 'a firm commitment', guidance: 'guidance', aspiration: 'an aspiration' } as const
/** How the deadline was read, in words. Longer values from the server already are. */
const HOW: Record<string, string> = { stated: 'date as stated', relative: 'counted from the call date', 'read by AI': 'deadline read by AI' }
const CHANGE = { pushed: 'Date pushed', cut: 'Target cut', replaced: 'Plan replaced' } as const

/** What was said, what happened, and how that became a verdict. */
export default function PromiseDetail({ p }: { p: PromiseRow }) {
  const { proof } = p.verdict
  const changes = p.changes.filter((c) => c.quote !== proof?.quote)     // already shown as the proof
  return (
    <div className="space-y-4">
      <p className="text-[13.5px] font-medium text-[#1C1B17]">{p.verdict.why}</p>
      <div className="grid gap-4 md:grid-cols-2">
        <Quote label={`Said on the ${quarterLabel(p.q)} call`} who={p.speaker} quote={p.quote} url={p.url} page={p.page} />
        {proof?.quote ? (
          <Quote label={`Company-reported: ${proof.title}`} quote={proof.quote} url={proof.url} page={proof.page} />
        ) : proof ? (
          <div>
            <p className="mb-1 font-mono text-[11px] text-[#8A8476]">Filed: {proof.title}</p>
            <p className="border-l-2 border-[#D7D0C2] pl-3 text-[13.5px] text-[#1C1B17]">{p.metric_label}: {p.verdict.actual_text}{proof.basis ? `, ${proof.basis.toLowerCase()} results` : ''}</p>
            {proof.url && <a href={proof.url} target="_blank" rel="noreferrer" className="mt-1 inline-block py-1 pl-3 font-mono text-[11px] text-[#2C4F7C] underline underline-offset-2">Open source</a>}
          </div>
        ) : (
          <p className="text-[13px] text-[#6F6A60]">Nothing in the later calls and reports settles this yet.</p>
        )}
      </div>
      {changes.length > 0 && (
        <div className="space-y-3">
          {changes.map((c) => (
            <Quote key={`${c.q}-${c.kind}`} label={`${CHANGE[c.kind]} on the ${quarterLabel(c.q)} call, from ${c.from} to ${c.to}`} quote={c.quote} url={c.url} page={c.page} />
          ))}
        </div>
      )}
      <p className="text-[12px] leading-snug text-[#6F6A60]">
        Covers {p.scope === 'company' ? 'the whole company' : p.scope}. {p.target ? `Target ${p.target}, ` : ''}due {p.due_label} ({HOW[p.due_how] ?? p.due_how}). Read as {FIRM[p.firmness]}.
        {p.verdict.credit != null && p.weight != null && ` Counts in the score at ${Math.round(p.verdict.credit * 100)}% credit with weight ${p.weight.toFixed(2)}.`}
      </p>
    </div>
  )
}
