import { entityColor, type BriefEntity, type EntityMatcher } from './briefEntities'

export type OpenEntity = (entity: BriefEntity) => void

/**
 * A line of brief text with its analysts and companies as clickable mentions. An analyst
 * is a rounded pill, a company a square tag, each in the colour that name always wears.
 */
export function BriefText({ text, matcher, onOpen }: { text: string; matcher: EntityMatcher; onOpen: OpenEntity }) {
  return (
    <>
      {matcher.split(text).map((seg, i) =>
        typeof seg === 'string' ? seg : <Mention key={i} text={seg.text} entity={seg.entity} onOpen={onOpen} />
      )}
    </>
  )
}

function Mention({ text, entity, onOpen }: { text: string; entity: BriefEntity; onOpen: OpenEntity }) {
  const color = entityColor(entity)
  const analyst = entity.kind === 'analyst'
  const label = analyst
    ? `See ${entity.username}'s past work`
    : `See every log for ${entity.companyName ?? entity.ticker}`
  return (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); onOpen(entity) }}
      title={label}
      aria-label={label}
      // 8-digit hex: the same ink at ~12% for the tint and ~35% for the edge.
      style={{ color, backgroundColor: `${color}1F`, borderColor: `${color}59` }}
      className={[
        'mx-px inline border px-1 font-semibold leading-[1.35] transition-colors hover:brightness-90',
        'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1',
        analyst ? 'rounded-full' : 'rounded-[3px]',
      ].join(' ')}
    >
      {analyst && <span aria-hidden className="opacity-60">@</span>}
      {text}
    </button>
  )
}
