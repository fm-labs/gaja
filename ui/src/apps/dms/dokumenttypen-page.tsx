import { useApi } from '@/lib/api'
import type { DmsType } from './documents'
import { DokumenttypenView } from './dokumenttypen-view'

export function DokumenttypenPage() {
  const list = useApi<DmsType[]>('/api/v1/types', { keep: true })
  return <DokumenttypenView list={list} />
}
