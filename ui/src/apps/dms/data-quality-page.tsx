import { useApi } from '@/lib/api'
import { DataQualityView } from './data-quality-view'
import type { DmsStats } from './stats'

export function DataQualityPage() {
  const stats = useApi<DmsStats>('/api/v1/stats')
  return <DataQualityView stats={stats} />
}
