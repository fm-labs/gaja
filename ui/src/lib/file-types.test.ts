import { describe, expect, it } from 'vitest'

import { extOf, fileTypeOf } from './file-types'

describe('file types', () => {
  it('takes the extension', () => {
    expect(extOf('Rechnung.2026.PDF')).toBe('pdf')
    expect(extOf('.bashrc')).toBe('')
    expect(extOf('scan.')).toBe('')
    expect(extOf('scan')).toBe('')
  })

  it('knows kind and label', () => {
    expect(fileTypeOf('a.pdf')).toEqual({ kind: 'pdf', label: 'PDF' })
    expect(fileTypeOf('a.docx')).toEqual({ kind: 'text', label: 'DOCX' })
    expect(fileTypeOf('a.JPEG')).toEqual({ kind: 'image', label: 'JPEG' })
    expect(fileTypeOf('a.numbers')).toEqual({ kind: 'sheet', label: 'NUMB' })
    expect(fileTypeOf('a.xyz')).toEqual({ kind: 'other', label: 'XYZ' })
    expect(fileTypeOf('README')).toEqual({ kind: 'other', label: '' })
  })
})
