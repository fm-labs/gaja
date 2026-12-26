// German labels of the API's enum values

// the import result of a document (text extraction, thumbnail), not whether it was dealt with
export const DOCUMENT_STATUSES = { ok: 'Importiert', error: 'Importfehler', pending: 'Import ausstehend' } as const
// the review status of a document, set by the user
export const REVIEW_STATUSES = { new: 'Neu', checked: 'Geprüft', done: 'Erledigt' } as const

export type DocumentStatus = keyof typeof DOCUMENT_STATUSES
export type ReviewStatus = keyof typeof REVIEW_STATUSES

/** The label of `value` in `labels`, else the value itself */
export const labelOf = (labels: Record<string, string>, value: string | null | undefined) =>
  value ? (labels[value] ?? value) : ''

/** [{value, label}] for a select */
export const optionsOf = (labels: Record<string, string>) =>
  Object.entries(labels).map(([value, label]) => ({ value, label }))
