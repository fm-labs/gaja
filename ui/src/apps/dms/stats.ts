// The data quality stats of the DMS (GET / POST /api/v1/stats, gaja.dmsstats): types and display helpers
import { intlLocale, t } from '@/i18n'
import type { components } from '@/lib/api-types'

type Schemas = components['schemas']
export type DmsStats = Schemas['DmsStats']
export type DmsFileStats = Schemas['FileStats']
export type DmsTypeQuality = Schemas['TypeQuality']
export type FileProblemKind = Schemas['FileProblem']['problem']

/** The label of a file problem */
export const fileProblemLabel = (kind: FileProblemKind) => t(`problem.${kind}`)

/** Problems meaning the stored file is not the recorded one (no_hash is only a gap in the record) */
export const isFileError = (kind: FileProblemKind) => kind !== 'no_hash'

/** Documents whose file is missing or changed */
export const fileErrorsOf = (files: DmsFileStats) => files.missing + files.size_mismatch + files.hash_mismatch

/** A rate (0…1) as percent, '–' without one */
export const pct = (rate: number | null | undefined) =>
  rate === null || rate === undefined ? '–' : rate.toLocaleString(intlLocale(), { style: 'percent', maximumFractionDigits: 0 })

/** A rate (0…1) as a progress value (0…100) */
export const progressOf = (rate: number | null | undefined) => Math.round((rate ?? 0) * 100)
