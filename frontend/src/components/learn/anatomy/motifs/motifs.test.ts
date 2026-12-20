import { describe, expect, it } from 'vitest'
import { motifOf } from './index'

const s = (label: string, kind: 'source' | 'process' | 'company' | 'channel' | 'customer' = 'process', does = '') => ({ label, kind, does })

describe('motifOf', () => {
  it('reads the trade from the stage name', () => {
    expect(motifOf(s('Iron ore & coal mining', 'source'))).toBe('mine')
    expect(motifOf(s('Ore & coke making'))).toBe('coke')
    expect(motifOf(s('Integrated steelmaking', 'company'))).toBe('furnace')
    expect(motifOf(s('Rolling & finishing'))).toBe('mill')
    expect(motifOf(s('Distribution & retail', 'channel'))).toBe('store')
    expect(motifOf(s('Construction & industry', 'customer'))).toBe('construction')
    expect(motifOf(s('Crude oil production', 'source'))).toBe('oilwell')
    expect(motifOf(s('Refining & marketing'))).toBe('refinery')
    expect(motifOf(s('API manufacturing'))).toBe('lab')
    expect(motifOf(s('Hospitals & pharmacies', 'customer'))).toBe('hospital')
    expect(motifOf(s('Retail banking', 'company'))).toBe('bank')
    expect(motifOf(s('Cloud & software services', 'company'))).toBe('datacenter')
    expect(motifOf(s('Vehicle assembly', 'company'))).toBe('assembly')
    expect(motifOf(s('Dealerships', 'channel'))).toBe('dealer')
    expect(motifOf(s('Cement production', 'company'))).toBe('kiln')
    expect(motifOf(s('Power generation'))).toBe('power')
    expect(motifOf(s('Cotton farming', 'source'))).toBe('farm')
  })
  it('falls back on what the stage does, then on its kind', () => {
    expect(motifOf(s('Upstream suppliers', 'source', 'grows sugarcane on contract farms'))).toBe('farm')
    expect(motifOf(s('Middlemen', 'channel'))).toBe('warehouse')
    expect(motifOf(s('Buyers', 'customer'))).toBe('town')
    expect(motifOf(s('This company', 'company'))).toBe('factory')
  })
})
