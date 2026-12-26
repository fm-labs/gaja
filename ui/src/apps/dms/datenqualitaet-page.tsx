import { useApi } from '@/lib/api'
import { DatenqualitaetView } from './datenqualitaet-view'
import type { DmsStats } from './stats'

export function DatenqualitaetPage() {
  const stats = useApi<DmsStats>('/api/v1/stats')
  return <DatenqualitaetView stats={stats} />
}
