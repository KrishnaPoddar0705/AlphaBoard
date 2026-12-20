import { describe, expect, it } from 'vitest'
import { coveredFor } from './listed'

const desk = [{ ticker: 'LT' }, { ticker: 'HDFCBANK.NS' }, { ticker: 'AAPL' }, { ticker: 'PRADPME.BO' }]
const hit = (symbol: string, market: string) => ({ symbol, name: symbol, market })

describe('coveredFor', () => {
  it('matches the same symbol', () => {
    expect(coveredFor(hit('HDFCBANK.NS', 'NSE'), desk)?.ticker).toBe('HDFCBANK.NS')
  })
  it('matches an Indian listing to the same code without or with the other suffix', () => {
    expect(coveredFor(hit('LT.NS', 'NSE'), desk)?.ticker).toBe('LT')
    expect(coveredFor(hit('PRADPME.NS', 'NSE'), desk)?.ticker).toBe('PRADPME.BO')
  })
  it('keeps US tickers to exact matches', () => {
    expect(coveredFor(hit('AAPL', 'US'), desk)?.ticker).toBe('AAPL')
    expect(coveredFor(hit('LT', 'US'), desk)?.ticker).toBe('LT')
    expect(coveredFor(hit('INFY', 'US'), [{ ticker: 'INFY.NS' }])).toBeUndefined()
  })
  it('finds nothing for an uncovered stock', () => {
    expect(coveredFor(hit('TCS.NS', 'NSE'), desk)).toBeUndefined()
  })
})
