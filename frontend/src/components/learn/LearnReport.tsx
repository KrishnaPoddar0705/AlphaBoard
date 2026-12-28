import { useRef, useState } from 'react'
import type { LearnMap } from '@/lib/learn'
import type { Shocks } from '@/lib/learnWhatIf'
import './iso/iso.css'
import './learn.css'
import LearnHeader from './LearnHeader'
import AnatomyFigure from './anatomy/AnatomyFigure'
import TeardownFigure from './teardown/TeardownFigure'
import FactorBoard from './factors/FactorBoard'

const ACTS = [
  { key: 'anatomy', n: '01', title: 'Industry', sub: 'the supply chain and who is in it' },
  { key: 'teardown', n: '02', title: 'Company', sub: 'what it sells, spends and depends on' },
  { key: 'factors', n: '03', title: 'Factors', sub: 'what moves the margin, and by how much' },
] as const
type Act = (typeof ACTS)[number]['key']

/** One finished map: who the company is, then the three acts. Shared by the app and the public page. */
export default function LearnReport({ map, onRebuild, busy = false }: { map: LearnMap; onRebuild?: () => void; busy?: boolean }) {
  const [act, setAct] = useState<Act>('anatomy')
  const [shock, setShock] = useState<Shocks>({})      // Fig 3's sliders; a card in Fig 2 can set them
  const refs = useRef<Record<string, HTMLDivElement | null>>({})
  const go = (k: Act) => {
    setAct(k)
    if (window.matchMedia('(min-width: 768px)').matches) refs.current[k]?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  return (
    <>
      <LearnHeader map={map} onRebuild={onRebuild} busy={busy} />
      <nav className="sticky top-0 z-20 -mx-3 grid grid-cols-3 border-y border-[#D7D0C2] bg-[#F1EEE0]/95 px-3 backdrop-blur sm:-mx-5 sm:px-5" aria-label="Acts">
        {ACTS.map((a) => (
          <button key={a.key} type="button" onClick={() => go(a.key)} data-active={act === a.key ? '' : undefined}
            className="lr-act flex flex-col items-start gap-0.5 py-2 text-left">
            <span className="font-mono text-[10px] tracking-[0.12em] text-[#8A8476]">{a.n}</span>
            <span className="font-mono text-sm font-semibold">{a.title}</span>
            <span className="hidden font-mono text-[10.5px] text-[#8A8476] md:block">{a.sub}</span>
          </button>
        ))}
      </nav>
      <div ref={(el) => { refs.current.anatomy = el }} className={`scroll-mt-20 ${act === 'anatomy' ? '' : 'hidden md:block'}`}><AnatomyFigure map={map} /></div>
      <div ref={(el) => { refs.current.teardown = el }} className={`scroll-mt-20 ${act === 'teardown' ? '' : 'hidden md:block'}`}><TeardownFigure map={map} onTry={(w) => { setShock(w.shocks); go('factors') }} /></div>
      <div ref={(el) => { refs.current.factors = el }} className={`scroll-mt-20 ${act === 'factors' ? '' : 'hidden md:block'}`}><FactorBoard map={map} shock={shock} onShock={setShock} /></div>
    </>
  )
}
