import { describe, expect, it } from 'vitest'

import { fmtSize, toLocalInput } from './format'

describe('format', () => {
  it('formats file sizes', () => {
    expect(fmtSize(512)).toBe('512 B')
    expect(fmtSize(1536)).toBe('1,5 KB')
    expect(fmtSize(25 * 1024 * 1024)).toBe('25 MB')
  })

  it('makes datetime-local values from local timestamps', () => {
    expect(toLocalInput('2026-11-18T09:30:00')).toBe('2026-11-18T09:30')
    expect(toLocalInput(null)).toBe('')
  })
})
