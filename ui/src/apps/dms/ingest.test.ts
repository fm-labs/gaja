import { describe, expect, it } from 'vitest'

import { fileNameOf, ingestPercent, ingestProgressText, ingestResult, type IngestStatus } from './ingest'

const status = (s: Partial<IngestStatus> = {}): IngestStatus => ({
  dirs: ['/documents'],
  running: true,
  cancelled: false,
  files: 0,
  done: 0,
  error_count: 0,
  errors: [],
  ...s,
})

describe('ingest', () => {
  it('computes the progress', () => {
    expect(ingestPercent({ files: 0, done: 0 })).toBeUndefined()
    expect(ingestPercent({ files: 3, done: 1 })).toBe(33)
    expect(ingestProgressText(status())).toBe('Ordner werden durchsucht …')
    expect(ingestProgressText(status({ files: 40, done: 12 }))).toBe('12 von 40 Dateien')
    expect(ingestProgressText(status({ files: 40, cancelled: true }))).toMatch(/abgebrochen/)
  })

  it('names the current file', () => {
    expect(fileNameOf('/documents/sub/Rechnung.pdf')).toBe('Rechnung.pdf')
    expect(fileNameOf('C:\\docs\\a.pdf')).toBe('a.pdf')
  })

  it('summarizes the result', () => {
    expect(ingestResult(status({ running: false, files: 2, done: 2 }))).toEqual({ level: 'success', message: 'Import abgeschlossen: 2 Dateien.' })
    expect(ingestResult(status({ running: false, files: 1, done: 1, error_count: 1 })).level).toBe('warning')
    expect(ingestResult(status({ running: false, files: 5, done: 2, cancelled: true })).message).toBe('Import abgebrochen: 2 Dateien von 5 importiert.')
    expect(ingestResult(status({ running: false, failure: 'database is locked' }))).toEqual({
      level: 'error',
      message: 'Import fehlgeschlagen: database is locked',
    })
  })
})
