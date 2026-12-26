// The ingest started from the UI (GET / POST /api/v1/ingest, gaja.ingest_job): types and display helpers
import type { components } from '@/lib/api-types'
import { count } from '@/lib/format'

export type IngestStatus = components['schemas']['IngestStatus']

/** Polling interval while an ingest runs (ms) */
export const INGEST_POLL_MS = 1500

/** Percent of the found files processed; undefined while none are found yet (indeterminate) */
export function ingestPercent(s: Pick<IngestStatus, 'files' | 'done'>) {
  return s.files > 0 ? Math.round((s.done / s.files) * 100) : undefined
}

/** The file name of a path (the current file) */
export const fileNameOf = (path: string) => path.split(/[/\\]/).pop() ?? path

/** The progress while it runs: "12 von 40 Dateien" */
export function ingestProgressText(s: IngestStatus) {
  if (s.cancelled) return 'Wird nach der aktuellen Datei abgebrochen …'
  if (s.files === 0) return 'Ordner werden durchsucht …'
  return `${s.done.toLocaleString('de-AT')} von ${count(s.files, 'Datei', 'Dateien')}`
}

/** The result of a finished ingest, for the toast; `level` picks the toast */
export function ingestResult(s: IngestStatus): { level: 'success' | 'warning' | 'error'; message: string } {
  if (s.failure) return { level: 'error', message: `Import fehlgeschlagen: ${s.failure}` }
  const files = count(s.done, 'Datei', 'Dateien')
  const what = s.cancelled ? `Import abgebrochen: ${files} von ${s.files.toLocaleString('de-AT')} importiert` : `Import abgeschlossen: ${files}`
  if (s.error_count > 0) return { level: 'warning', message: `${what}, ${count(s.error_count, 'Fehler', 'Fehler')} (Importstatus „Importfehler“).` }
  return { level: 'success', message: `${what}.` }
}
