import { useApi } from '@/lib/api'
import type { DmsDuplicateGroup } from './documents'
import { DuplicatesView } from './duplicates-view'

export function DuplicatesPage() {
  const groups = useApi<DmsDuplicateGroup[]>('/api/v1/duplicates', { keep: true })
  return <DuplicatesView groups={groups} />
}
