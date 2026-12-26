import { describe, expect, it } from 'vitest'

import { viewersFor } from './file-viewers'

const ids = (name: string) => viewersFor(name).map((v) => v.id)

describe('viewersFor', () => {
  it('picks the viewers by extension, case-insensitive', () => {
    expect(ids('rechnung.pdf')).toEqual(['pdf'])
    expect(ids('Plan.DOCX')).toEqual(['office'])
    expect(ids('liste.xlsx')).toEqual(['office'])
  })
  it('has none for other formats', () => {
    expect(ids('foto.zip')).toEqual([])
    expect(ids('README')).toEqual([])
  })
})
