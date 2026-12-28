import { useMemo } from 'react'
import { fmtPct, replaySeconds, type LearnMap, type Step } from '@/lib/learn'
import { ANY_CHAIN, CHAIN, CHAPTERS, chapterAt, liveBeat, script, stationsAt, type Beat } from '@/lib/learnScript'
import { isLender, unexplained } from '@/lib/learnWhatIf'
import './iso/iso.css'
import './learn.css'
import Bench from './anatomy/Bench'
import { buildBench, VIEW } from './anatomy/stations'
import CompanyLogo from './CompanyLogo'
import { useLiveShare } from './useLiveShare'
import { useTyped } from './useTyped'
import { useWidth } from './useWidth'

/**
 * The loading screen: the supply chain goes up on the bench station by station while what is
 * being read is typed beside it, in the order the page then shows it. A stored map plays back
 * its own facts; a first build has none yet, so it shows the general shape and the live step.
 */
export default function LearnProgress(props: { map: LearnMap; share: number } | { steps: Step[]; symbol: string }) {
  const map = 'map' in props ? props.map : null
  const steps = 'steps' in props ? props.steps : null
  const live = useLiveShare(steps)
  const share = 'share' in props ? props.share : live ?? 0
  const symbol = map?.symbol ?? ('symbol' in props ? props.symbol : '')

  const stages = map?.value_chain.length ? map.value_chain : ANY_CHAIN
  const art = useMemo(() => buildBench(stages), [stages])
  const beats = useMemo(() => (map ? script(map) : []), [map])
  const at = beats.reduce((n, b, i) => (share >= b.from ? i : n), 0)
  const beat = beats[at] ?? liveBeat(steps ?? [])
  const seconds = map ? (beat.to - beat.from) * replaySeconds(map) : 1.5
  const chapter = chapterAt(share)
  const built = stationsAt(share, stages.length)

  return (
    <section className="lr-plate flex flex-col gap-5" aria-label={`Preparing ${map?.name ?? symbol}`} aria-busy>
      <header className="flex items-center gap-3">
        <CompanyLogo symbol={symbol} name={map?.name ?? symbol} size={40} />
        <div className="min-w-0">
          <p className="truncate font-mono text-[12px] text-[#6F6A60]">{map?.name ?? symbol}</p>
          <h2 key={chapter} className="lr-fade text-lg font-semibold leading-tight text-[#1C1B17] sm:text-xl">{CHAPTERS[chapter].title}</h2>
        </div>
      </header>

      <div className="grid items-center gap-5 lg:grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)]">
        <div className="min-w-0">
          <Building art={art} stages={stages} built={built} label={`Building the supply chain: ${built} of ${stages.length} stages`} />
          {map && <Hundred map={map} open={share >= CHAIN.to} />}
        </div>
        <Notes beats={beats.slice(Math.max(0, at - 2), at)} beat={beat} seconds={seconds} />
      </div>

      <ol className="grid grid-cols-2 gap-x-4 gap-y-3 lg:grid-cols-4" aria-label="What you are about to see">
        {CHAPTERS.map((c, i) => {
          const end = CHAPTERS[i + 1]?.from ?? 1
          const done = Math.min(1, Math.max(0, (share - c.from) / (end - c.from)))
          return (
            <li key={c.title} style={{ opacity: i <= chapter ? 1 : 0.55 }} aria-current={i === chapter ? 'step' : undefined}>
              <div className="h-[3px] bg-[#DDD6C6]"><div className="h-full origin-left bg-[#1C1B17] transition-transform duration-200 ease-linear" style={{ transform: `scaleX(${done})`, background: i === chapter ? '#D9481C' : '#1C1B17' }} /></div>
              <p className="mt-2 text-[12.5px] font-semibold leading-snug text-[#1C1B17]">{c.title}</p>
              <p className="text-[12px] leading-snug text-[#6F6A60]">{c.sub}</p>
            </li>
          )
        })}
      </ol>
    </section>
  )
}

/** The bench under construction, with each stage's name appearing as it lands. */
function Building({ art, stages, built, label }: { art: ReturnType<typeof buildBench>; stages: LearnMap['value_chain']; built: number; label: string }) {
  const [ref, width] = useWidth<HTMLDivElement>()
  const companyAt = stages.findIndex((s) => s.kind === 'company')
  const named = (width * art.pitch) / VIEW.w >= 92
  const now = stages[built - 1]
  return (
    <div ref={ref}>
      <Bench art={art} companyAt={companyAt} label={label} built={built} leads={named} />
      {named ? (
        <ol className="flex min-h-9" style={{ marginLeft: `${((art.stations[0].anchor[0] - art.pitch / 2) / VIEW.w) * 100}%`, width: `${((art.pitch * stages.length) / VIEW.w) * 100}%` }} aria-hidden>
          {stages.map((s, i) => (
            <li key={s.id} className="flex-1 px-1 text-center font-mono text-[11px] font-semibold leading-tight" style={{ color: i === companyAt ? '#D9481C' : '#1C1B17' }}>
              {i < built && <span className="lr-fade block">{s.label}</span>}
            </li>
          ))}
        </ol>
      ) : (
        <p className="min-h-5 text-center font-mono text-[12px] font-semibold" style={{ color: built - 1 === companyAt ? '#D9481C' : '#1C1B17' }} aria-hidden>
          {now && <span key={now.id} className="lr-fade inline-block">{built}. {now.label}</span>}
        </p>
      )}
    </div>
  )
}

/** ₹100 of sales splitting into where it goes: the first look at Fig 2. Its room is kept from the start. */
function Hundred({ map, open }: { map: LearnMap; open: boolean }) {
  const parts = map.buckets.filter((b) => (b.pct ?? 0) > 0).map((b, i) => ({ id: b.id, label: b.label, pct: b.pct!, ink: ['#1C1B17', '#6F6A60', '#A39D8E'][i % 3] }))
  if ((map.pnl.opm ?? 0) > 0) parts.push({ id: 'profit', label: 'Profit', pct: map.pnl.opm!, ink: '#2F8F5B' })
  const rest = unexplained(map)
  if (rest > 3) parts.push({ id: 'rest', label: isLender(map) ? 'Interest and other' : 'Not itemised', pct: rest, ink: '#CFC7B4' })
  const total = Math.max(100, parts.reduce((s, p) => s + p.pct, 0))
  return (
    <div className="mt-3 transition-opacity duration-500" style={{ opacity: open ? 1 : 0 }} aria-hidden>
      <div className="flex h-3 bg-[#ECE6D7]">
        {parts.map((p, i) => (
          <div key={p.id} className="h-full transition-[width] duration-700 ease-out" style={{ width: open ? `${(p.pct / total) * 100}%` : 0, background: p.ink, transitionDelay: `${i * 180}ms` }} />
        ))}
      </div>
      <p className="mt-1.5 flex flex-wrap gap-x-4 font-mono text-[11px] text-[#4A463D]">
        {parts.map((p) => <span key={p.id}><span className="mr-1.5 inline-block h-2 w-2" style={{ background: p.ink }} />{p.label} {fmtPct(p.pct, 0)}</span>)}
      </p>
    </div>
  )
}

/** The research notes: what was just found, and the line being typed now. */
function Notes({ beats, beat, seconds }: { beats: Beat[]; beat: Beat; seconds: number }) {
  // Typed in a little over half its time, which leaves the rest to read it.
  const typed = useTyped(beat.text, seconds * 0.6)
  return (
    <div className="flex h-[236px] flex-col justify-end gap-3 overflow-hidden rounded-md border border-[#D7D0C2] bg-[#FFFDF6] p-4">
      {beats.map((b, i) => (
        <div key={b.from} style={{ opacity: i === beats.length - 1 ? 0.6 : 0.35 }} aria-hidden>
          <p className="font-mono text-[11px] text-[#6F6A60]">{b.tag}</p>
          <p className="line-clamp-2 text-[13px] leading-snug text-[#1C1B17]">{b.text}</p>
        </div>
      ))}
      <div aria-live="polite">
        <p className="font-mono text-[11px] text-[#B03A14]">{beat.tag}</p>
        <p className="min-h-[3.9em] text-[14px] leading-[1.3] text-[#1C1B17]"><span className="sr-only">{beat.text}</span><span aria-hidden>{typed}<span className="lr-caret" /></span></p>
      </div>
    </div>
  )
}
