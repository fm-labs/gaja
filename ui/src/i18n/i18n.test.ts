import { afterEach, describe, expect, it } from 'vitest'

import { applyLocale, t, tx } from '@/i18n'
import { de } from './de'
import { en } from './en'

describe('i18n', () => {
  afterEach(() => applyLocale('de', 'de-AT'))

  it('replaces parameters and formats numbers', () => {
    // de-AT groups thousands with a (narrow no-break) space
    expect(t('table.shown', { shown: 100, total: 1234 }).replace(/\s/g, ' ')).toBe('100 von 1 234 angezeigt')
    applyLocale('en', 'en-GB')
    expect(t('table.shown', { shown: 100, total: 1234 })).toBe('100 of 1,234 shown')
  })

  it('picks the plural form by count', () => {
    expect(t('count.documents', { count: 1 })).toBe('1 Dokument')
    expect(t('count.documents', { count: 3 })).toBe('3 Dokumente')
    applyLocale('en', 'en-GB')
    expect(t('count.files', { count: 0 })).toBe('0 files')
    expect(t('count.files', { count: 1 })).toBe('1 file')
  })

  it('keeps unknown placeholders', () => {
    expect(t('ingest.from')).toBe('Neue und geänderte Dateien importieren aus: {dirs}')
  })

  it('puts elements into a message', () => {
    const node = tx('quality.more', { count: 3, command: 'gaja-stats' }) as { props: { children: unknown[] } }
    expect(node.props.children).toHaveLength(5)
  })

  it('has the same placeholders in every language', () => {
    const names = (m: unknown) => [...JSON.stringify(m).matchAll(/\{(\w+)\}/g)].map((x) => x[1]).sort()
    for (const key of Object.keys(en) as (keyof typeof en)[]) {
      expect(names(de[key]), key).toEqual(names(en[key]))
    }
  })
})
