import type { Stage } from '@/lib/learn'
import StationArt from './StationArt'
import type { StationArt as Art } from './stations'

const TRADE: Record<string, string> = {
  mine: 'Headframe, winder, ore belt and tubs', oilwell: 'Pump jack, wellhead and tank battery', farm: 'Fields, silos, barn and tractor',
  forest: 'Stands of timber, sawmill and log deck', coke: 'Coke ovens, charging car, quench tower and pellet drum',
  furnace: 'Hot stoves, blast furnace, skip hoist and torpedo ladle', kiln: 'Preheater tower, rotary kiln and clinker silo',
  refinery: 'Distillation columns, pipe rack, spheres and flare', mill: 'Reheat furnace, roll stands and coiler',
  power: 'Cooling tower, turbine hall, switchyard and pylon', factory: 'Production hall, stacks and loading dock',
  assembly: 'Robot cells along an assembly line', lab: 'Cleanroom, reactors and packaging line', fab: 'Fab, wafer stocker and circuit board',
  port: 'Quay crane, container ship and stacking yard', warehouse: 'Distribution shed, racking and forklift',
  store: 'Shopfront, kiosk and delivery scooter', bank: 'Banking hall, vault and ATM', datacenter: 'Server halls, chillers and telecom mast',
  construction: 'A frame going up, tower crane and mixer', town: 'Blocks, streets and traffic', hospital: 'Hospital, helipad and ambulance',
  dealer: 'Showroom and forecourt',
}

/** The active station drawn large: the same vector art with its viewBox on that one plinth. */
export default function StationZoom({ st, stage, motion }: { st: Art; stage: Stage; motion: boolean }) {
  const [x0, y0, x1, y1] = st.box
  return (
    <figure className="lr-fade rounded-md border border-[#D7D0C2] bg-[#FBF8EE] p-2" key={st.id}>
      <svg className="iso-svg block w-full" viewBox={`${x0} ${y0} ${x1 - x0} ${y1 - y0}`} style={{ maxHeight: 340 }}
        role="img" aria-label={`Close-up of ${stage.label}`}>
        <StationArt st={st} motion={motion} />
      </svg>
      <figcaption className="mt-1 flex items-baseline justify-between gap-3 px-1 font-mono text-[10.5px] text-[#8A8476]">
        <span>Close-up · {TRADE[st.motif] ?? st.motif}</span>
        <span className="tabular-nums">{String(st.index + 1).padStart(2, '0')}</span>
      </figcaption>
    </figure>
  )
}
