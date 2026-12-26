import { describe, expect, it } from 'vitest'

import { ApiError } from '@/lib/api'
import { itemErrors, listOf, moved, parseJson, patternsOut, replaced, viewRuleParts, without } from './settings'

describe('settings', () => {
  it('converts patterns', () => {
    expect(listOf('*a*')).toEqual(['*a*'])
    expect(listOf(null)).toEqual([])
    expect(patternsOut([])).toBeNull()
    expect(patternsOut(['*a*'])).toBe('*a*')
    expect(patternsOut(['*a*', '*b*'])).toEqual(['*a*', '*b*'])
  })

  it('edits ordered lists', () => {
    expect(replaced(['a', 'b'], 1, 'x')).toEqual(['a', 'x'])
    expect(replaced(['a', 'b'], null, 'x')).toEqual(['a', 'b', 'x'])
    expect(without(['a', 'b', 'c'], 1)).toEqual(['a', 'c'])
    expect(moved(['a', 'b', 'c'], 2, -1)).toEqual(['a', 'c', 'b'])
    expect(moved(['a', 'b'], 0, -1)).toEqual(['a', 'b'])
  })

  it('parses JSON fields', () => {
    expect(parseJson(' ', 'metadata', 'object')).toEqual({})
    expect(parseJson('[{"type": "-"}]', 'rules', 'array')).toEqual([{ type: '-' }])
    expect(() => parseJson('{', 'rules', 'array')).toThrow(ApiError)
    try {
      parseJson('{}', 'rules', 'array')
    } catch (err) {
      expect((err as ApiError).fields).toEqual({ rules: 'Muss eine JSON-Liste sein ([…]).' })
    }
  })

  it('describes a view rule', () => {
    const parts = viewRuleParts({ dir: ['*/bank/*'], type: ['-', 'invoice'], metadata: { date: '2026-*', paid: [true, null] } }, (k) => k.toUpperCase())
    expect(parts).toEqual([
      ['Ordner', '*/bank/*'],
      ['Typ', '-, INVOICE'],
      ['date', '2026-*'],
      ['paid', 'true | null'],
    ])
  })

  it('puts the errors of an item at its fields', () => {
    const err = new ApiError(422, 'x', { views: 'whole list' }, [
      { loc: ['body', 'views', 1, 'key'], msg: 'bad key' },
      { loc: ['body', 'views', 1, 'rules', 0], msg: 'a rule needs a condition' },
      { loc: ['body', 'views', 0, 'key'], msg: 'another item' },
    ])
    expect((itemErrors(err, 'views', 1) as ApiError).fields).toEqual({ key: 'bad key', rules: '#1: a rule needs a condition' })
    const plain = new Error('x')
    expect(itemErrors(plain, 'views', 1)).toBe(plain)
  })
})
