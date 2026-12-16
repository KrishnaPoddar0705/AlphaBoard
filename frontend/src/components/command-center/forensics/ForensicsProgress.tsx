import { useEffect, useRef } from 'react'
import { Check, Minus, X } from 'lucide-react'
import { ThinkingOrb } from 'thinking-orbs'
import type { OrbState } from 'thinking-orbs'
import type { CheckStatus, RunProgress, StepStatus } from '@/lib/commandCenter/forensics'
import { STATUS_LABEL } from '@/lib/commandCenter/forensics'
import { STATUS_COLOR } from './forensicsFormat'
import './forensics.css'

/**
 * A run in flight, as a checklist per stage: gather the data, each of the 13 check
 * categories, then conclude. Every item is a real step the engine reports through
 * report.progress -- a hollow ring until it starts, a thinking orb while it runs, then
 * ticked (or marked with the check's own status). Results are never simulated; the
 * checks are revealed one at a time (useRunPresentation) so each gets its moment, with a
 * short bar on the one being shown.
 */

type ItemState = 'pending' | 'running' | 'done' | 'failed' | 'skipped' | CheckStatus
interface Item { key: string; label: string; state: ItemState; detail?: string | null }

const DONE: ItemState[] = ['done', 'failed', 'skipped', 'GREEN', 'AMBER', 'RED', 'CRITICAL', 'NOT_TESTABLE', 'NOT_APPLICABLE']
const isDone = (s: ItemState) => DONE.includes(s)

const STEP_ORB: Record<string, OrbState> = {
  resolve: 'connecting', normalise: 'shaping', patterns: 'weaving', models: 'working', score: 'shaping', narrative: 'composing',
}

interface Props {
  progress: RunProgress | null | undefined
  name: string
  /** The check being revealed and how long its bar runs. */
  active?: { id: string; ms: number } | null
}

export default function ForensicsProgress({ progress, name, active = null }: Props) {
  if (!progress) return <Placeholder name={name} />

  const data = progress.steps.filter((s) => s.group === 'data').map(stepItem)
  const finish = progress.steps.filter((s) => s.group === 'finish').map(stepItem)
  const cats = progress.categories.map((c) => ({
    key: c.key, label: c.label,
    items: progress.checks.filter((k) => k.category === c.key).map<Item>((k) => ({ key: k.id, label: `${k.id} ${k.name}`, state: k.status })),
  })).filter((c) => c.items.length > 0)

  const all = [...data, ...cats.flatMap((c) => c.items), ...finish]
  const pct = Math.round((all.filter((i) => isDone(i.state)).length / all.length) * 100)
  const runningCat = cats.find((c) => c.items.some((i) => i.state === 'running'))
  const runningStep = [...data, ...finish].find((i) => i.state === 'running')
  const checksShown = cats.every((c) => c.items.every((i) => isDone(i.state)))
  const activeCheck = active ? progress.checks.find((c) => c.id === active.id) : null
  const current = activeCheck ? `${activeCheck.id} ${activeCheck.name}`
    : runningStep?.label ?? (runningCat ? `Checking ${runningCat.label}` : checksShown ? `All ${progress.checks.length} checks done, assembling the report` : null)
  const complete = checksShown && pct === 100
  const flags = progress.checks.filter((c) => c.status === 'RED' || c.status === 'CRITICAL').length
  const watch = progress.checks.filter((c) => c.status === 'AMBER').length

  return (
    <div className="mt-4 space-y-3">
      <div className="flex flex-col gap-4 rounded-2xl border border-[#E3DDCF] bg-[#FFFDF7] p-5 sm:flex-row sm:items-center">
        {complete ? (
          <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-[#2F8F5B] text-white">
            <Check className="h-7 w-7" strokeWidth={3} />
          </span>
        ) : (
          <ThinkingOrb state="solving" size={64} theme="light" />
        )}
        <div className="min-w-0 flex-1 font-mono">
          <p className="text-[13px] font-semibold text-[#1C1B17]">{complete ? `Forensics complete for ${name}` : `Running forensics on ${name}`}</p>
          <p className="truncate text-[11px] text-[#6F6A60]">{complete ? 'Report ready, opening it' : `${current ?? 'Finishing up'}`}…</p>
          <p className="mt-1 text-[11px] text-[#6F6A60]">
            <span style={{ color: STATUS_COLOR.RED }}>{flags} red</span> · <span style={{ color: STATUS_COLOR.AMBER }}>{watch} watch</span> found so far
          </p>
        </div>
        <div className="flex items-center gap-3 sm:w-64">
          <span className="font-mono text-[12px] font-semibold tabular-nums text-[#1C1B17]">{pct}%</span>
          <Meter pct={pct} segments={16} className="flex-1" />
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        <Card title="Gather the data" items={data} active={active} />
        {cats.map((c) => <Card key={c.key} title={c.label} items={c.items} active={active} />)}
        <Card title="Conclude" items={finish} active={active} />
      </div>
    </div>
  )
}

/** Before the first snapshot: the same header and card shapes, so nothing jumps when it lands. */
function Placeholder({ name }: { name: string }) {
  return (
    <div className="mt-4 space-y-3">
      <div className="flex flex-col gap-4 rounded-2xl border border-[#E3DDCF] bg-[#FFFDF7] p-5 sm:flex-row sm:items-center">
        <ThinkingOrb state="connecting" size={64} theme="light" />
        <div className="min-w-0 flex-1 font-mono">
          <p className="text-[13px] font-semibold text-[#1C1B17]">Running forensics on {name}</p>
          <p className="text-[11px] text-[#6F6A60]">Starting the engine…</p>
          <p className="mt-1 text-[11px] text-[#6F6A60]">0 red · 0 watch found so far</p>
        </div>
        <div className="flex items-center gap-3 sm:w-64">
          <span className="font-mono text-[12px] font-semibold tabular-nums text-[#1C1B17]">0%</span>
          <Meter pct={0} segments={16} className="flex-1" />
        </div>
      </div>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {[13, 10, 8, 10, 8, 7].map((n, i) => (
          <section key={i} className="rounded-2xl border border-[#E3DDCF] bg-[#FFFDF7] p-4">
            <div className="h-4 w-1/2 animate-pulse rounded bg-[#EFE9DA]" />
            <ul className="mt-4 space-y-2.5">
              {Array.from({ length: n }, (_, j) => (
                <li key={j} className="flex items-center gap-2.5">
                  <span className="h-5 w-5 shrink-0 rounded-full border-2 border-[#E3DDCF]" />
                  <span className="h-3 animate-pulse rounded bg-[#F1ECDF]" style={{ width: `${55 + ((j * 37) % 40)}%` }} />
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  )
}

function stepItem(s: RunProgress['steps'][number]): Item {
  return { key: s.key, label: s.label, state: s.status as StepStatus, detail: s.detail }
}

function Card({ title, items, active }: { title: string; items: Item[]; active: Props['active'] }) {
  const done = items.filter((i) => isDone(i.state)).length
  const pct = Math.round((done / items.length) * 100)
  const running = items.some((i) => i.state === 'running')
  const flagged = items.filter((i) => i.state === 'RED' || i.state === 'CRITICAL').length
  const holds = !!active && items.some((i) => i.key === active.id)
  const ref = useRef<HTMLElement>(null)
  // Follow the reveal: bring the card being checked into view when it takes over.
  useEffect(() => {
    if (holds) ref.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [holds])
  return (
    <section ref={ref} className={`flex flex-col overflow-hidden rounded-2xl border bg-[#FFFDF7] transition-colors ${running ? 'border-[#1C1B17]' : 'border-[#E3DDCF]'}`}>
      <div className="flex items-center gap-2 px-4 pt-4">
        <h3 className="min-w-0 flex-1 truncate text-[15px] font-semibold text-[#1C1B17]">{title}</h3>
        {flagged > 0 && <span className="font-mono text-[10px] font-semibold" style={{ color: STATUS_COLOR.RED }}>{flagged} red</span>}
      </div>
      <ul className="flex-1 space-y-1.5 px-4 py-3">
        {items.map((i) => <Row key={i.key} item={i} barMs={active?.id === i.key ? active.ms : null} />)}
      </ul>
      <div className="flex items-center justify-between gap-3 border-t border-[#EFE9DA] px-4 py-2.5">
        <span className="font-mono text-[11px] text-[#8B857A]">{pct}% completed</span>
        <Meter pct={pct} segments={Math.min(items.length, 10)} className="w-28" />
      </div>
    </section>
  )
}

function Row({ item, barMs }: { item: Item; barMs: number | null }) {
  const s = item.state
  const flag = s === 'RED' || s === 'CRITICAL' || s === 'AMBER'
  const struck = s === 'done' || s === 'GREEN'
  const muted = s === 'pending' || s === 'skipped' || s === 'NOT_TESTABLE' || s === 'NOT_APPLICABLE'
  return (
    <li className="flex items-start gap-2.5">
      <Mark state={s} orb={STEP_ORB[item.key] ?? 'solving'} />
      <div className="min-w-0 flex-1 pt-px">
        <p className={`text-[12.5px] leading-snug ${struck ? 'text-[#8B857A] line-through decoration-[#B8B1A2]' : muted ? 'text-[#A39D90]' : 'text-[#1C1B17]'} ${s === 'running' ? 'font-semibold' : ''}`}
          style={flag ? { color: STATUS_COLOR[s as CheckStatus], fontWeight: 600 } : undefined}>
          {item.label}
        </p>
        {flag && <p className="font-mono text-[10px]" style={{ color: STATUS_COLOR[s as CheckStatus] }}>{STATUS_LABEL[s as CheckStatus]}</p>}
        {item.detail && !flag && <p className={`truncate font-mono text-[10px] ${s === 'failed' ? 'text-[#B23B2A]' : 'text-[#8B857A]'}`}>{item.detail}</p>}
        {barMs !== null && (
          <span className="mt-1 block h-1 overflow-hidden rounded-full bg-[#2F8F5B]/15">
            <span key={item.key} className="fx-fill block h-full rounded-full bg-[#2F8F5B]" style={{ animationDuration: `${barMs}ms` }} />
          </span>
        )}
      </div>
    </li>
  )
}

function Mark({ state, orb }: { state: ItemState; orb: OrbState }) {
  const box = 'flex h-5 w-5 shrink-0 items-center justify-center rounded-full'
  if (state === 'running') return <span className={box}><ThinkingOrb state={orb} size={20} theme="light" /></span>
  if (state === 'pending') return <span className={`${box} border-2 border-[#D7D0C2]`} />
  if (state === 'skipped' || state === 'NOT_APPLICABLE') return <span className={`${box} border-2 border-dashed border-[#D7D0C2]`} />
  if (state === 'NOT_TESTABLE') return <span className={`${box} bg-[#E3DDCF] text-[#8B857A]`}><Minus className="h-3 w-3" strokeWidth={3} /></span>
  if (state === 'failed') return <span className={`${box} bg-[#B23B2A] text-white`}><X className="h-3 w-3" strokeWidth={3} /></span>
  if (state === 'RED' || state === 'CRITICAL' || state === 'AMBER') {
    return <span className={`${box} text-[11px] font-bold text-white`} style={{ background: STATUS_COLOR[state] }}>!</span>
  }
  return <span className={`${box} bg-[#2F8F5B] text-white`}><Check className="h-3 w-3" strokeWidth={3} /></span>
}

function Meter({ pct, segments, className = '' }: { pct: number; segments: number; className?: string }) {
  const lit = Math.round((pct / 100) * segments)
  return (
    <div className={`flex h-4 items-stretch gap-1 ${className}`} role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
      {Array.from({ length: segments }, (_, i) => (
        <span key={i} className={`flex-1 rounded-full ${i < lit ? 'bg-[#2F8F5B]' : 'bg-[#2F8F5B]/20'}`} />
      ))}
    </div>
  )
}
