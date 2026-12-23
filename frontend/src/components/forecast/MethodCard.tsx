import type { Report } from '@/lib/forecast'
import { Section } from './ui'

const DETAILS = 'group border-t border-[#EFE9DA] first:border-t-0'
const SUMMARY = 'flex min-h-11 cursor-pointer items-center font-mono text-[13px] text-[#1C1B17]'

/** What was left out, what was read, and how the numbers are made. */
export default function MethodCard({ r }: { r: Report }) {
  const missing = r.documents.filter((d) => !d.read)
  return (
    <Section title="Sources and method">
      <details className={DETAILS}>
        <summary className={SUMMARY}>Too vague to test ({r.untestable.length})</summary>
        <ul className="space-y-3 pb-4">
          {r.untestable.slice(0, 40).map((u, i) => (
            <li key={i} className="text-[13px] leading-snug text-[#1C1B17]">
              “{u.quote}”
              <span className="block text-[12px] text-[#6F6A60]">{u.label}, {u.untestable_why}{u.url && <> · <a href={u.url} target="_blank" rel="noreferrer" className="underline">source</a></>}</span>
            </li>
          ))}
          {r.untestable.length > 40 && <li className="text-[12px] text-[#6F6A60]">The newest 40 are shown.</li>}
        </ul>
      </details>
      <details className={DETAILS}>
        <summary className={SUMMARY}>Documents read ({r.documents.length - missing.length} of {r.documents.length})</summary>
        <ul className="grid gap-x-6 gap-y-1 pb-4 text-[13px] sm:grid-cols-2">
          {r.documents.map((d) => (
            <li key={d.id}>{d.url ? <a href={d.url} target="_blank" rel="noreferrer" className="underline underline-offset-2">{d.title}</a> : d.title}
              {!d.read && <span className="text-[#A3370F]"> not read: {d.error ?? 'no text'}</span>}</li>
          ))}
        </ul>
      </details>
      <details className={DETAILS}>
        <summary className={SUMMARY}>How this works, and its limits</summary>
        <div className="max-w-3xl space-y-2 pb-4 text-[13px] leading-relaxed text-[#4A463D]">
          <p>AI finds statements in the calls and quotes them. A second AI check removes anything that is not a real promise. Every quote must appear in the source, and analysts' questions are never counted. Code then does every comparison, score and forecast.</p>
          <p>Each settled promise earns 0 to 1. Its weight depends on how firm it was (commitment 1.0, guidance 0.8, aspiration 0.4) and halves every four quarters. A date that was pushed or a target that was cut counts as not kept, unless the original was met anyway.</p>
          <p>The forecast blends the recent trend with management's live guidance. The better the promise score, the more the guidance counts. The settings are the same for every company.</p>
          <p>Past figures come from Screener as they stand today, so later restatements are included. AI can misread a passage, so open the source before relying on a row. This is research, not investment advice.</p>
        </div>
      </details>
    </Section>
  )
}
