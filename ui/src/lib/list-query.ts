// The search text and the main filter of a list page, kept in the route's query (`#/dokumente?q=rechnung&status=error`)
import React from 'react'

import { useQueryParams } from '@/hooks/use-query-params'
import { replaceRoute, withQuery } from '@/lib/route-query'

/** `q`: the search text, `art`: the value of the list's main filter (empty: all) */
export type ListQuery = { q: string; art: string }

/** The list query of the page at `path`; `artParam` names the main filter in the URL. `change` updates the URL. */
export function useListQuery(path: string, artParam = 'art') {
  const params = useQueryParams()
  const query: ListQuery = { q: params.get('q') ?? '', art: params.get(artParam) ?? '' }
  const change = React.useCallback(
    (patch: Partial<ListQuery>) => {
      const next: Record<string, string> = {}
      if (patch.q !== undefined) next.q = patch.q
      if (patch.art !== undefined) next[artParam] = patch.art
      replaceRoute(withQuery(path, params, next))
    },
    [path, artParam, params],
  )
  return { query, change }
}

/** An API path with the non-empty `params` as its query (`/api/v1/documents?q=dach&type=invoice`) */
export function listPath(path: string, params: Record<string, string | number | null | undefined>) {
  const qs = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) {
    if (v !== null && v !== undefined && v !== '') qs.set(k, String(v))
  }
  const s = qs.toString()
  return s ? `${path}?${s}` : path
}
