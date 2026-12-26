import { describe, expect, it } from 'vitest'

import { applyLocale } from '@/i18n'
import { localizeDetail } from './api-messages'

describe('localizeDetail', () => {
  it('translates the known API messages', () => {
    expect(localizeDetail('document 3 not found')).toBe('Dokument nicht gefunden.')
    expect(localizeDetail('document type invoice is used by 2 document(s)')).toBe(
      'Der Dokumenttyp invoice wird noch von 2 Dokumenten verwendet.',
    )
    expect(localizeDetail('document type invoice is used by 1 document(s)')).toBe('Der Dokumenttyp invoice wird noch von 1 Dokument verwendet.')
    expect(localizeDetail('database not found: data/gaja.db')).toBe('Die Datenbank fehlt (noch keine Dokumente importiert).')
    expect(localizeDetail('an ingest is running')).toBe('Es läuft bereits ein Import.')
  })

  it('speaks the UI language', () => {
    applyLocale('en', 'en-GB')
    try {
      expect(localizeDetail('document type invoice is used by 1 document(s)')).toBe('The document type invoice is still used by 1 document.')
    } finally {
      applyLocale('de', 'de-AT')
    }
  })

  it('keeps unknown messages', () => {
    expect(localizeDetail('Not Found')).toBe('Not Found')
  })
})
