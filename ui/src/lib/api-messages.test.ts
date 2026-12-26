import { describe, expect, it } from 'vitest'

import { germanDetail } from './api-messages'

describe('germanDetail', () => {
  it('translates the known API messages', () => {
    expect(germanDetail('document 3 not found')).toBe('Dokument nicht gefunden.')
    expect(germanDetail('document type invoice is used by 2 document(s)')).toBe(
      'Der Dokumenttyp invoice wird noch von 2 Dokument(en) verwendet.',
    )
    expect(germanDetail('database not found: data/gaja.db')).toBe('Die Datenbank fehlt (noch keine Dokumente importiert).')
  })

  it('keeps unknown messages', () => {
    expect(germanDetail('Not Found')).toBe('Not Found')
  })
})
