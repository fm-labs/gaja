import React from 'react'

import { useQueryParams } from '@/hooks/use-query-params'
import { type Page, useApi } from '@/lib/api'
import { replaceRoute, withQuery } from '@/lib/route-query'
import { listPath, useListQuery } from '@/lib/list-query'
import { type DmsDocument, type DmsRow, type DmsSearchResult, type DmsTag, type DmsType, type DmsView, rowOf } from './documents'
import { type DocumentFilter, DokumenteView } from './dokumente-view'

export function DokumentePage() {
  const { query, change } = useListQuery('/dokumente', 'status')
  // view, type, tag and review filters and the search scope, also in the route's query (`/dokumente?ansicht=hetzner&typ=rechnung&tag=dach&bearbeitung=new&suche=inhalt`)
  const params = useQueryParams()
  const filter: DocumentFilter = {
    typ: params.get('typ') ?? '',
    tag: params.get('tag') ?? '',
    bearbeitung: params.get('bearbeitung') ?? '',
    suche: params.get('suche') ?? '',
    ansicht: params.get('ansicht') ?? '',
  }
  const changeFilter = React.useCallback(
    (patch: Partial<DocumentFilter>) => replaceRoute(withQuery('/dokumente', params, patch)),
    [params],
  )

  const q = query.q.trim()
  // by default the plain list, whose q matches the file path only (all words); search scope 'inhalt': full text
  const fulltext = q !== '' && filter.suche === 'inhalt'
  const filters = { status: query.art, review: filter.bearbeitung, type: filter.typ, tag: filter.tag, view: filter.ansicht }
  // with a search text: full-text search (best hits first, then path matches), else the list by path
  const list = useApi<Page<DmsDocument>>(fulltext ? null : listPath('/api/v1/documents', { q, ...filters }), { keep: true })
  const found = useApi<Page<DmsSearchResult>>(fulltext ? listPath('/api/v1/search', { q, ...filters }) : null, { keep: true })
  const types = useApi<DmsType[]>('/api/v1/types', { keep: true })
  const tags = useApi<DmsTag[]>('/api/v1/tags', { keep: true })
  const views = useApi<DmsView[]>('/api/v1/views', { keep: true })
  const state = fulltext ? found : list
  const rows: DmsRow[] | undefined = fulltext ? found.data?.items.map(rowOf) : list.data?.items
  return (
    <DokumenteView
      query={query}
      onQueryChange={change}
      filter={filter}
      onFilterChange={changeFilter}
      rows={rows}
      types={types.data}
      tags={tags.data}
      views={views.data}
      total={state.data?.total}
      error={state.error}
      onRetry={state.reload}
    />
  )
}
