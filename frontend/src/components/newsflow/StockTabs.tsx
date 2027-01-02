import CompanyLogo from '@/components/learn/CompanyLogo'
import { displayTicker } from '@/lib/newsflow/feed'

interface Props {
  /** Every stock with news, in order; count is under the other filters (0 allowed). */
  stocks: Array<{ ticker: string; count: number }>
  total: number
  selected: string | null
  onSelect: (ticker: string | null) => void
  /** The symbol a ticker's logo is filed under. */
  logoSymbol: (ticker: string) => string
}

/**
 * One stock at a time: a vertical tab bar down the left from md up, a row that scrolls
 * sideways on a phone. "All stocks" is first.
 */
export default function StockTabs({ stocks, total, selected, onSelect, logoSymbol }: Props) {
  return (
    <nav
      aria-label="Stocks"
      className="-mx-3 flex gap-1.5 overflow-x-auto px-3 pb-1 md:sticky md:top-4 md:mx-0 md:max-h-[calc(100vh-6rem)] md:w-48 md:shrink-0 md:flex-col md:gap-1.5 md:overflow-y-auto md:overflow-x-visible md:px-0 md:pb-0"
    >
      <Tab label="All stocks" count={total} on={selected === null} onClick={() => onSelect(null)} />
      {stocks.map(({ ticker, count }) => (
        <Tab
          key={ticker}
          label={displayTicker(ticker)}
          logo={logoSymbol(ticker)}
          title={ticker}
          count={count}
          on={selected === ticker}
          onClick={() => onSelect(selected === ticker ? null : ticker)}
        />
      ))}
    </nav>
  )
}

function Tab({ label, logo, title, count, on, onClick }: {
  label: string; logo?: string; title?: string; count: number; on: boolean; onClick: () => void
}) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      aria-current={on ? 'true' : undefined}
      className={[
        'flex shrink-0 items-center justify-between gap-2 rounded-full border py-1 pr-3 font-mono text-[13px] transition-colors',
        'md:w-full md:py-1 md:pr-3 md:text-left md:text-[14px]',
        logo ? 'pl-1' : 'pl-3 md:min-h-[32px]',
        on
          ? 'border-[#1C1B17] bg-[#1C1B17] text-[#F7F2E6]'
          : 'border-[#D7D0C2] bg-[#FBF7ED] text-[#3F3C35] hover:border-[#8B857A]',
        count === 0 && !on ? 'opacity-50' : '',
      ].join(' ')}
    >
      <span className="flex min-w-0 items-center gap-2">
        {logo && <CompanyLogo symbol={logo} name={label} size={22} round />}
        <span className="truncate">{label}</span>
      </span>
      <span className={`pr-1 ${on ? 'text-[#C9C1AF]' : 'text-[#8B857A]'}`}>{count}</span>
    </button>
  )
}
