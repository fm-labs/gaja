import { describe, expect, it } from 'vitest'

import { type DmsDocument, folderOf, rowOf, schemaFields, snippetParts, sourceLabel, taggingChanged, titleOf } from './documents'

const doc = { id: 1, name: 'a.pdf', dir: '/Users/phil/scans' } as DmsDocument

describe('snippetParts', () => {
  it('splits marked words', () => {
    expect(snippetParts('…die \x02Dach\x03sanierung der \x02Fassade\x03')).toEqual([
      { text: '…die ', mark: false },
      { text: 'Dach', mark: true },
      { text: 'sanierung der ', mark: false },
      { text: 'Fassade', mark: true },
    ])
  })
  it('collapses line breaks', () => {
    expect(snippetParts('a\n\n b')).toEqual([{ text: 'a b', mark: false }])
  })
})

describe('rowOf', () => {
  it('keeps the text hit', () => {
    expect(rowOf({ document: doc, method: 'ocr', snippet: 'x', rank: -1 }).hit).toEqual({ method: 'ocr', snippet: 'x' })
  })
  it('path matches have no hit', () => {
    expect(rowOf({ document: doc, method: null, snippet: null, rank: null }).hit).toBeUndefined()
  })
})

describe('folderOf', () => {
  it('is the absolute folder of the file', () => {
    expect(folderOf(doc)).toBe('/Users/phil/scans')
  })
})

describe('titleOf', () => {
  const doc = { name: 'scan.pdf', metadata: null } as DmsDocument
  it('falls back to the file name', () => {
    expect(titleOf(doc)).toBe('scan.pdf')
    expect(titleOf({ ...doc, metadata: { title: '' } })).toBe('scan.pdf')
    expect(titleOf({ ...doc, metadata: { title: 'Rechnung Dach' } })).toBe('Rechnung Dach')
  })
})

describe('schemaFields', () => {
  it('maps the schema properties to form fields, in order', () => {
    const fields = schemaFields({
      type: 'object',
      properties: {
        vendor: { type: 'string', title: 'Lieferant', description: 'Firma' },
        due: { type: 'string', format: 'date' },
        kind: { type: 'string', enum: ['a', 'b'] },
        amount: { type: ['number', 'null'] },
        count: { type: 'integer' },
        paid: { type: 'boolean' },
        text: { type: 'string', maxLength: 1000 },
        list: { type: 'array' },
      },
      required: ['vendor'],
    })
    expect(fields.map((f) => [f.name, f.type])).toEqual([
      ['vendor', 'text'],
      ['due', 'date'],
      ['kind', 'select'],
      ['amount', 'number'],
      ['count', 'number'],
      ['paid', 'switch'],
      ['text', 'textarea'],
    ])
    expect(fields[0]).toMatchObject({ label: 'Lieferant', placeholder: 'Firma', required: true })
    expect(fields[1]).toMatchObject({ label: 'due', required: false })
    expect(fields[2].options).toEqual([
      { value: 'a', label: 'a' },
      { value: 'b', label: 'b' },
    ])
  })

  it('has no fields without a schema', () => {
    expect(schemaFields(null)).toEqual([])
    expect(schemaFields({ type: 'object' })).toEqual([])
  })
})

describe('tagging', () => {
  it('labels the sources', () => {
    expect(sourceLabel('rule Hetzner')).toBe('Regel Hetzner')
    expect(sourceLabel('llm gemma4:latest')).toBe('LLM gemma4:latest')
    expect(sourceLabel('other')).toBe('other')
  })
  it('sees a value changed since', () => {
    expect(taggingChanged('Hetzner', 'Hetzner')).toBe(false)
    expect(taggingChanged(19, 19.0)).toBe(false)
    expect(taggingChanged('Acme', 'Hetzner')).toBe(true)
    expect(taggingChanged(undefined, 'Hetzner')).toBe(true) // removed
  })
})
