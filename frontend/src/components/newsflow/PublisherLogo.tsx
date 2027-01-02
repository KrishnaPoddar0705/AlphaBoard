import { useState } from 'react'
import { publisherInitials } from '@/lib/newsflow/feed'

/**
 * A publisher's logo, always from its own website: the icon its homepage declares, else
 * whatever it serves at /favicon.ico, else its initials when neither loads.
 */
export default function PublisherLogo({ publisher, site, icon }: {
  publisher: string | null; site: string | null; icon?: string | null
}) {
  const candidates = [icon, site ? `https://${site}/favicon.ico` : null].filter((u): u is string => Boolean(u))
  const [attempt, setAttempt] = useState(0)
  const box = 'inline-flex h-4 w-4 shrink-0 items-center justify-center overflow-hidden rounded-[3px]'
  const src = candidates[attempt]

  if (!src) {
    return (
      <span aria-hidden className={`${box} bg-[#E4DDCE] font-mono text-[7px] font-semibold text-[#4A463E]`}>
        {publisherInitials(publisher)}
      </span>
    )
  }
  return (
    <img
      key={src}
      src={src}
      alt=""
      aria-hidden
      width={16}
      height={16}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setAttempt((a) => a + 1)}
      className={`${box} bg-white object-contain`}
    />
  )
}
