import { expect, it } from 'vitest'
import type { LearnListing } from './learn'
import { codeOf, findCompanies, shortName } from './learnCompanies'

const c = (symbol: string, name: string, sector = 'Banks'): LearnListing => ({ symbol, name, sector })
const all = [c('INDUSINDBK.NS', 'IndusInd Bank Ltd'), c('SBIN.NS', 'State Bank of India'), c('ITC.NS', 'ITC Ltd', 'Diversified FMCG'), c('M&M.NS', 'Mahindra & Mahindra Ltd', 'Automobiles')]
const codes = (q: string) => findCompanies(all, q).map((x) => codeOf(x.symbol))

it('finds a company by ticker, name or sector, closest first', () => {
  expect(codes('itc')).toEqual(['ITC'])
  expect(codes('ind')).toEqual(['INDUSINDBK', 'SBIN', 'M&M'])
  expect(codes('fmcg')).toEqual(['ITC'])
  expect(codes('  ')).toEqual([])
})
it('drops the exchange and the Ltd', () => {
  expect([codeOf('M&M.NS'), codeOf('544937.BO'), shortName(all[0])]).toEqual(['M&M', '544937', 'IndusInd Bank'])
})
