import { useRoute } from '@/features/routing/route-context.ts'
import { useApi } from '@/lib/api'
import { RecordGate } from '@/components/record-parts'
import type { DmsDocument, DmsTag, DmsText, DmsType } from './documents'
import { DokumentView } from './dokument-view'

export function DokumentPage() {
  const { params } = useRoute()
  const id = params?.id ?? ''
  const doc = useApi<DmsDocument>(`/api/v1/documents/${id}`)
  const texts = useApi<DmsText[]>(`/api/v1/documents/${id}/texts`)
  const duplicates = useApi<DmsDocument[]>(`/api/v1/documents/${id}/duplicates`)
  const types = useApi<DmsType[]>('/api/v1/types')
  const tags = useApi<DmsTag[]>('/api/v1/tags')
  return (
    <RecordGate state={doc} notFound='Dieses Dokument gibt es nicht.' back={['/dokumente', 'Alle Dokumente']}>
      {(d) => <DokumentView doc={d} texts={texts.data} duplicates={duplicates.data} types={types.data} tags={tags.data} />}
    </RecordGate>
  )
}
