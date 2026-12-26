import { useApi } from '@/lib/api'
import type { DmsDuplicateGroup } from './documents'
import { DuplikateView } from './duplikate-view'

export function DuplikatePage() {
  const groups = useApi<DmsDuplicateGroup[]>('/api/v1/duplicates', { keep: true })
  return <DuplikateView groups={groups} />
}
