import { describe, expect, it } from 'vitest'

import { type DmsFileStats, fileErrorsOf, isFileError, pct, progressOf } from './stats'

describe('stats', () => {
  it('formats rates as percent', () => {
    expect(pct(null)).toBe('–')
    expect(pct(undefined)).toBe('–')
    expect(pct(0.5).replace(/\s/g, ' ')).toBe('50 %')
    expect(pct(1).replace(/\s/g, ' ')).toBe('100 %')
    expect(progressOf(0.4567)).toBe(46)
    expect(progressOf(null)).toBe(0)
  })

  it('counts missing and changed files', () => {
    const files = { missing: 2, size_mismatch: 1, hash_mismatch: 3, no_hash: 5 } as DmsFileStats
    expect(fileErrorsOf(files)).toBe(6)
    expect(isFileError('no_hash')).toBe(false)
    expect(isFileError('missing')).toBe(true)
  })
})
