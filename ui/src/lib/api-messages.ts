// The API's own error messages (`detail`, English) as UI texts in the UI language; unknown messages stay as they are
import { t } from '@/i18n'

export function localizeDetail(d: string) {
  if (/^document \d+ not found$/.test(d)) return t('api.documentNotFound')
  if (/^document type \d+ not found$/.test(d)) return t('api.typeNotFound')
  const inUse = d.match(/^document type (\S+) is used by (\d+) document\(s\)$/)
  if (inUse) return t('api.typeInUse', { type: inUse[1], count: Number(inUse[2]) })
  if (d.startsWith('database not found')) return t('api.noDatabase')
  if (d.startsWith('file not found')) return t('api.fileNotFound')
  if (d.startsWith('thumbnail not found')) return t('api.noThumbnail')
  if (d.startsWith('view not found')) return t('api.viewNotFound')
  if (d === 'an ingest is running') return t('api.ingestRunning')
  if (d.startsWith('no ingest folder configured')) return t('api.ingestNotConfigured')
  return d
}
