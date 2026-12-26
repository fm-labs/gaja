// Labels of the API's enum values, in the UI language
import { t } from '@/i18n'

// the import result of a document (text extraction, thumbnail), not whether it was dealt with
export const DOCUMENT_STATUS_VALUES = ['ok', 'error', 'pending'] as const
// the review status of a document, set by the user
export const REVIEW_STATUS_VALUES = ['new', 'checked', 'done'] as const

export type DocumentStatus = (typeof DOCUMENT_STATUS_VALUES)[number]
export type ReviewStatus = (typeof REVIEW_STATUS_VALUES)[number]

/** {value: label} of the import statuses */
export const documentStatuses = (): Record<DocumentStatus, string> => ({
  ok: t('status.ok'),
  error: t('status.error'),
  pending: t('status.pending'),
})

/** {value: label} of the review statuses */
export const reviewStatuses = (): Record<ReviewStatus, string> => ({
  new: t('review.new'),
  checked: t('review.checked'),
  done: t('review.done'),
})

/** The label of `value` in `labels`, else the value itself */
export const labelOf = (labels: Record<string, string>, value: string | null | undefined) =>
  value ? (labels[value] ?? value) : ''

/** [{value, label}] for a select */
export const optionsOf = (labels: Record<string, string>) =>
  Object.entries(labels).map(([value, label]) => ({ value, label }))
