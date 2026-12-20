import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { EVENT_TYPES, THESIS_IMPACTS } from '@/lib/commandCenter/constants'
import { formatDay } from '@/lib/commandCenter/format'
import { pendingRows, type Pending } from '@/lib/voice/writes'

interface Props {
  pending: Pending
  saving: boolean
  onConfirm: () => void
  onCancel: () => void
}

const label = 'font-mono text-[10px] uppercase tracking-wider text-[#6F6A60]'
const shortTicker = (t: string) => t.replace(/\.(NS|BO)$/i, '')

/** What a voice command is about to save, with Confirm / Cancel. Nothing is written before Confirm. */
export default function VoiceConfirmCard({ pending, saving, onConfirm, onCancel }: Props) {
  return (
    <div className="rounded-lg border border-[#D7D0C2] bg-[#F7F2E6] p-3">
      {pending.kind === 'log_entry' ? <EntryPreview pending={pending} /> : (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5">
          {pendingRows(pending).map(([k, v]) => (
            <Row key={k} k={k} v={v} />
          ))}
        </dl>
      )}
      <div className="mt-3 flex justify-end gap-2">
        <Button variant="outline" size="sm" onClick={onCancel} disabled={saving}>Cancel</Button>
        <Button size="sm" onClick={onConfirm} disabled={saving}>
          {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          Confirm
        </Button>
      </div>
    </div>
  )
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <>
      <dt className={label}>{k}</dt>
      <dd className="whitespace-pre-wrap break-words font-mono text-[12px] text-[#1C1B17]">{v}</dd>
    </>
  )
}

function EntryPreview({ pending }: { pending: Extract<Pending, { kind: 'log_entry' }> }) {
  const d = pending.draft
  const type = EVENT_TYPES.find((t) => t.id === d.typeId)
  const impact = THESIS_IMPACTS.find((i) => i.value === d.thesisImpact)
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5">
      <dt className={label}>Stock</dt>
      <dd className="font-mono text-[12px] font-semibold text-[#1C1B17]">
        {shortTicker(d.stock.ticker)}{d.stock.name ? <span className="font-normal text-[#6F6A60]"> · {d.stock.name}</span> : null}
      </dd>
      <dt className={label}>Type</dt>
      <dd className="font-mono text-[12px] text-[#1C1B17]">{type?.label ?? d.typeId}</dd>
      <dt className={label}>Title</dt>
      <dd className="font-mono text-[12px] text-[#1C1B17]">{d.title}</dd>
      <dt className={label}>{d.isScheduled ? 'On' : 'Date'}</dt>
      <dd className="font-mono text-[12px] text-[#1C1B17]">{formatDay(d.date)}{d.isScheduled ? ' (upcoming)' : ''}</dd>
      {impact && (
        <>
          <dt className={label}>Impact</dt>
          <dd className="font-mono text-[12px]" style={{ color: impact.color }}>{impact.label}</dd>
        </>
      )}
      {d.periodLabel && <Row k="Period" v={d.periodLabel} />}
      {d.brokerName && <Row k="Broker" v={d.brokerName} />}
      {(d.contacts?.length || d.unmatchedContacts?.length) ? (
        <Row k="Met" v={[...(d.contacts ?? []).map((c) => c.name),
          ...(d.unmatchedContacts ?? []).map((n) => `${n} (not a saved contact, not tagged)`)].join(', ')} />
      ) : null}
      {d.openQuestions && <Row k="Follow-ups" v={d.openQuestions} />}
      {d.kta && (
        <>
          <dt className={label}>Notes</dt>
          <dd className="whitespace-pre-wrap font-mono text-[12px] text-[#1C1B17]">{d.kta}</dd>
        </>
      )}
    </dl>
  )
}
