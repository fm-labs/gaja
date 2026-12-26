// Fetch wrapper for the API (same origin; the Vite dev server proxies /api)
import React from 'react'

import { t } from '@/i18n'

import { localizeDetail } from './api-messages'

/**
 * An API answer with an error status; `detail` is the API's own message, `fields` the validation errors by field,
 * `errors` all validation errors as sent (with their location, e.g. `['body', 'views', 2, 'key']`)
 */
export class ApiError extends Error {
  status: number
  detail: string
  fields: Record<string, string>
  errors: ValidationError[]

  constructor(status: number, detail: string, fields: Record<string, string> = {}, errors: ValidationError[] = []) {
    super(`HTTP ${status}: ${detail}`)
    this.status = status
    this.detail = detail
    this.fields = fields
    this.errors = errors
  }
}

type Init = { method?: string; body?: unknown; signal?: AbortSignal }

export type ValidationError = { msg?: string; loc?: (string | number)[] }

/** FastAPI's `detail`: a string, or a list of validation errors */
export function detailOf(data: unknown, fallback: string) {
  const detail = (data as { detail?: unknown } | null)?.detail
  if (typeof detail === 'string') return localizeDetail(detail)
  if (Array.isArray(detail)) return detail.map((d: ValidationError) => d.msg ?? JSON.stringify(d)).join('; ')
  return detail === undefined ? fallback : JSON.stringify(detail)
}

/** Validation errors of body fields: {field: message} */
export function fieldsOf(data: unknown) {
  const detail = (data as { detail?: unknown } | null)?.detail
  const fields: Record<string, string> = {}
  if (!Array.isArray(detail)) return fields
  for (const d of detail as ValidationError[]) {
    const loc = d.loc ?? []
    if (loc[0] === 'body' && typeof loc[1] === 'string' && d.msg) fields[loc[1]] ??= d.msg
  }
  return fields
}

/** A page of a list: the number of all matching items and the requested ones */
export type Page<T> = { total: number; items: T[] }

async function request(path: string, { method = 'GET', body, signal }: Init = {}) {
  let res: Response
  try {
    res = await fetch(path, {
      method,
      signal,
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err
    throw new ApiError(0, t('api.unreachable'))
  }
  if (!res.ok) {
    const data = await res.json().catch(() => null)
    const detail = (data as { detail?: unknown } | null)?.detail
    throw new ApiError(res.status, detailOf(data, res.statusText), fieldsOf(data), Array.isArray(detail) ? detail : [])
  }
  return res
}

/** JSON request; resolves to the parsed answer (undefined for 204) */
export async function api<T>(path: string, init?: Init): Promise<T> {
  const res = await request(path, init)
  return (res.status === 204 ? undefined : await res.json()) as T
}

/** The response itself, e.g. for a file download (headers, blob) */
export const apiResponse = (path: string, init?: Init) => request(path, init)

/** Raw answer, e.g. a CSV listing */
export async function apiBuffer(path: string, init?: Init) {
  return (await request(path, init)).arrayBuffer()
}

/** Message for a toast / inline error */
export const errorMessage = (err: unknown) => (err instanceof ApiError ? err.detail : err instanceof Error ? err.message : String(err))

// ------------------------------------------------------------------ useApi

const listeners = new Set<() => void>()

/** Reload the data of all mounted useApi hooks, e.g. after a change (lists are small; names are joined into other lists) */
export function invalidate() {
  for (const l of listeners) l()
}

type Loaded<T> = { key: string; id: string; data?: T; error?: unknown }

export type ApiState<T> = {
  data: T | undefined
  error: unknown
  /** loading or reloading (data may be the previous answer meanwhile) */
  loading: boolean
  reload: () => void
}

/** Runs `load` for `id` (nothing while null), again on `invalidate()` / reload; see useApi */
function useLoad<T>(id: string | null, load: (signal: AbortSignal) => Promise<T>, keep: boolean): ApiState<T> {
  const [tick, setTick] = React.useState(0)
  const [loaded, setLoaded] = React.useState<Loaded<T> | null>(null)
  const key = `${tick}:${id}`
  const loadRef = React.useRef(load)
  React.useEffect(() => {
    loadRef.current = load
  })

  React.useEffect(() => {
    const listener = () => setTick((t) => t + 1)
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }, [])

  React.useEffect(() => {
    if (id === null) return
    const ctrl = new AbortController()
    loadRef.current(ctrl.signal).then(
      (data) => setLoaded({ key, id, data }),
      (error: unknown) => {
        if ((error as Error).name !== 'AbortError') setLoaded({ key, id, error })
      },
    )
    return () => ctrl.abort()
  }, [key, id])

  const usable = loaded && (loaded.id === id || keep)
  return {
    data: usable ? loaded.data : undefined,
    error: loaded?.key === key ? loaded.error : undefined,
    loading: id !== null && loaded?.key !== key,
    reload: () => setTick((t) => t + 1),
  }
}

/**
 * GET `path` (nothing while null); reloads on `invalidate()`.
 * The data of a reload stays while it runs; with `keep`, also the data of the previous path (search as you type).
 */
export function useApi<T>(path: string | null, { keep = false } = {}): ApiState<T> {
  return useLoad(path, (signal) => api<T>(path!, { signal }), keep)
}

/** GET several paths at once (e.g. the objects of a project); the answers in the order of `paths` */
export function useApiAll<T>(paths: string[] | null): ApiState<T[]> {
  return useLoad(paths && `[${paths.join(' ')}]`, (signal) => Promise.all(paths!.map((p) => api<T>(p, { signal }))), false)
}
