import { describe, expect, it } from 'vitest'
import { deskSectorFor } from './sectors'

describe('deskSectorFor', () => {
  const desk = ['Auto', 'Banks', 'Metals', 'IT Services']
  it('uses an exact desk sector, ignoring case', () => {
    expect(deskSectorFor(['banks', 'Private Sector Bank'], desk)).toBe('Banks')
  })
  it('snaps to a desk sector named inside the found one', () => {
    expect(deskSectorFor(['Non - Ferrous Metals', 'Aluminium'], desk)).toBe('Metals')
    expect(deskSectorFor(['Auto Components', 'Auto Components & Equipments'], desk)).toBe('Auto')
  })
  it('falls back to the found sector, tidied', () => {
    expect(deskSectorFor(['  Technology   Hardware ', null], desk)).toBe('Technology Hardware')
  })
  it('is empty when nothing was found', () => {
    expect(deskSectorFor([null, undefined, ''], desk)).toBe('')
  })
})
