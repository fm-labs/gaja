// The ingest started from the UI (GET / POST /api/v1/ingest, gaja.ingest_job): types and display helpers
import { t } from '@/i18n'
import type { components } from '@/lib/api-types'

export type IngestStatus = components['schemas']['IngestStatus']

/** Polling interval while an ingest runs (ms) */
export const INGEST_POLL_MS = 1500

/** Percent of the found files processed; undefined while none are found yet (indeterminate) */
export function ingestPercent(s: Pick<IngestStatus, 'files' | 'done'>) {
  return s.files > 0 ? Math.round((s.done / s.files) * 100) : undefined
}

/** The file name of a path (the current file) */
export const fileNameOf = (path: string) => path.split(/[/\\]/).pop() ?? path

/** The progress while it runs: "12 of 40 files" */
export function ingestProgressText(s: IngestStatus) {
  if (s.cancelled) return t('ingest.cancelling')
  if (s.files === 0) return t('ingest.scanning')
  return t('ingest.progress', { done: s.done, count: s.files })
}

/** The result of a finished ingest, for the toast; `level` picks the toast */
export function ingestResult(s: IngestStatus): { level: 'success' | 'warning' | 'error'; message: string } {
  if (s.failure) return { level: 'error', message: t('ingest.failed', { failure: s.failure }) }
  const files = t('count.files', { count: s.done })
  const result = s.cancelled ? t('ingest.cancelled', { files, total: s.files }) : t('ingest.finished', { files })
  if (s.error_count > 0) {
    const errors = t('count.errors', { count: s.error_count })
    return { level: 'warning', message: t('ingest.withErrors', { result, errors, status: t('status.error') }) }
  }
  return { level: 'success', message: `${result}.` }
}
