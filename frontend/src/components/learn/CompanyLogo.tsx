import { useState } from 'react'
import { logoOf } from '@/lib/learnCompanies'

const initials = (name: string) => name.replace(/[^\p{L}\p{N} ]/gu, '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase()

/** A company's logo (frontend/public/logos, fetched by scripts/learn_logos.py), or its initials. */
export default function CompanyLogo({ symbol, name, size = 24, eager }: { symbol: string; name: string; size?: number; eager?: boolean }) {
  const src = logoOf(symbol)
  const [broken, setBroken] = useState(false)
  const box = 'flex flex-none items-center justify-center overflow-hidden rounded-[5px] border border-[#E4DDCD]'
  if (!src || broken) {
    return <span className={`${box} bg-[#EFE9DA] font-mono font-semibold text-[#4A463D]`} style={{ width: size, height: size, fontSize: size * 0.38 }} aria-hidden>{initials(name)}</span>
  }
  return (
    <span className={`${box} bg-white`} style={{ width: size, height: size, padding: Math.round(size / 12) }}>
      <img src={src} alt="" loading={eager ? 'eager' : 'lazy'} decoding="async" className="h-full w-full object-contain" onError={() => setBroken(true)} />
    </span>
  )
}
