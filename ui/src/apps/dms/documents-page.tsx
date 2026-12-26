import React from 'react'

import { useQueryParams } from '@/hooks/use-query-params'
import { type Page, useApi } from '@/lib/api'
import { replaceRoute, withQuery } from '@/lib/route-query'
import { listPath, useListQuery } from '@/lib/list-query'
import { type DmsDocument, type DmsRow, type DmsSearchResult, type DmsTag, type DmsType, type DmsView, rowOf } from './documents'
import { type DocumentFilter, DocumentsView } from './documents-view'
import type { DmsFolder } from './folder-tree'

export function DocumentsPage() {
  const { query, change } = useListQuery('/documents', 'status')
  // view, folder, type, tag and review filters and the search scope, also in the route's query (`/documents?view=hetzner&dir=/scans&type=invoice&tag=roof&review=new&scope=content`)
  const params = useQueryParams()
  const filter: DocumentFilter = {
    type: params.get('type') ?? '',
    tag: params.get('tag') ?? '',
    review: params.get('review') ?? '',
    scope: params.get('scope') ?? '',
    view: params.get('view') ?? '',
    dir: params.get('dir') ?? '',
  }
  const changeFilter = React.useCallback((patch: Partial<DocumentFilter>) => replaceRoute(withQuery('/documents', params, patch)), [params])

  const q = query.q.trim()
  // by default the plain list, whose q matches the file path only (all words); search scope 'content': full text
  const fulltext = q !== '' && filter.scope === 'content'
  const filters = { status: query.filter, review: filter.review, type: filter.type, tag: filter.tag, view: filter.view, dir: filter.dir }
  // with a search text: full-text search (best hits first, then path matches), else the list by path
  const list = useApi<Page<DmsDocument>>(fulltext ? null : listPath('/api/v1/documents', { q, ...filters }), { keep: true })
  const found = useApi<Page<DmsSearchResult>>(fulltext ? listPath('/api/v1/search', { q, ...filters }) : null, { keep: true })
  const types = useApi<DmsType[]>('/api/v1/types', { keep: true })
  const tags = useApi<DmsTag[]>('/api/v1/tags', { keep: true })
  const views = useApi<DmsView[]>('/api/v1/views', { keep: true })
  const folders = useApi<DmsFolder[]>('/api/v1/folders', { keep: true })
  const state = fulltext ? found : list
  const rows: DmsRow[] | undefined = fulltext ? found.data?.items.map(rowOf) : list.data?.items
  return (
    <DocumentsView
      query={query}
      onQueryChange={change}
      filter={filter}
      onFilterChange={changeFilter}
      rows={rows}
      types={types.data}
      tags={tags.data}
      views={views.data}
      folders={folders.data}
      total={state.data?.total}
      error={state.error}
      onRetry={state.reload}
    />
  )
}
