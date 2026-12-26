/** Change the route without a new history entry (typing in a search field, canonical URLs) */
export function replaceRoute(path: string) {
  if (window.location.hash === `#${path}`) return
  window.history.replaceState(null, '', `#${path}`)
  // the router follows hashchange events; replaceState doesn't fire one
  window.dispatchEvent(new HashChangeEvent('hashchange'))
}

/** `path` with the query `params` changed by `patch` (empty / null values are dropped) */
export function withQuery(path: string, params: URLSearchParams, patch: Record<string, string | null | undefined>) {
  const next = new URLSearchParams(params)
  for (const [k, v] of Object.entries(patch)) {
    if (v) next.set(k, v)
    else next.delete(k)
  }
  const qs = next.toString()
  return qs ? `${path}?${qs}` : path
}
