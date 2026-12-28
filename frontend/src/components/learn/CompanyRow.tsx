import { Link } from 'react-router-dom'
import type { LearnListing } from '@/lib/learn'
import { codeOf, shortName } from '@/lib/learnCompanies'
import CompanyLogo from './CompanyLogo'

/** One company in a list: logo, name, ticker. */
export default function CompanyRow({ c, to, active }: { c: LearnListing; to: string; active?: boolean }) {
  return (
    <Link to={to} className={`flex min-h-11 items-center gap-3 px-4 text-[13.5px] text-[#1C1B17] hover:bg-[#F4EFE3] ${active ? 'bg-[#F4EFE3]' : ''}`}>
      <CompanyLogo symbol={c.symbol} name={shortName(c)} size={26} />
      <span className="min-w-0 flex-1 truncate">{shortName(c)}</span>
      <span className="flex-none font-mono text-[11px] text-[#6F6A60]">{codeOf(c.symbol)}</span>
    </Link>
  )
}
