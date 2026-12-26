// The settings kept in files on the server (GET / PUT /api/v1/settings/…): the document views (gaja.views) and the
// tag rules of gaja-tag (gaja.tag); both are replaced as a whole. Types and list / error helpers
import type { DmsViewRule } from '@/apps/dms/documents'
import { t } from '@/i18n'
import { ApiError } from '@/lib/api'

/** A rule of gaja-tag: a document whose path / dir matches (both, if both are given) gets its type, metadata and tags */
export type TagRule = {
  /** the tagging's source: `rule <name>` */
  name: string
  path?: string | string[] | null
  dir?: string | string[] | null
  type?: string | null
  metadata?: Record<string, unknown>
  tags?: string[]
}

export type RulesSettings = { file: string; rules: TagRule[] }

/** A view as kept in the views file (DmsView without its document count) */
export type ViewConfig = { key: string; name: string; description?: string | null; rules: DmsViewRule[] }

export type ViewsSettings = { file: string; views: ViewConfig[] }

export const RULES_PATH = '/api/v1/settings/tag-rules'
export const VIEWS_PATH = '/api/v1/settings/views'

/** One pattern or several as a list */
export const listOf = <T>(v: T | T[] | null | undefined): T[] => (v === null || v === undefined ? [] : Array.isArray(v) ? v : [v])

/** Patterns as stored: none -> null, one -> the pattern, else the list */
export const patternsOut = (list: string[] | null | undefined) => (!list?.length ? null : list.length === 1 ? list[0] : list)

/** The list with the item at `index` replaced (null: appended) */
export const replaced = <T>(list: T[], index: number | null, item: T) =>
  index === null ? [...list, item] : list.map((x, i) => (i === index ? item : x))

/** The list without the item at `index` */
export const without = <T>(list: T[], index: number) => list.filter((_, i) => i !== index)

/** The list with the item at `index` moved by `by` (-1: up); unchanged at the ends */
export function moved<T>(list: T[], index: number, by: number) {
  const to = index + by
  if (to < 0 || to >= list.length) return list
  const next = [...list]
  ;[next[index], next[to]] = [next[to], next[index]]
  return next
}

/** A metadata value as shown: text as is, else JSON (`true`, `12.5`, `null`) */
export const valueText = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v))

/** The conditions of a view rule as label / text pairs: [['Path', '*hetzner*'], ['Type', 'Invoice'], …] */
export function viewRuleParts(rule: DmsViewRule, typeName: (key: string) => string): [string, string][] {
  const parts: [string, string][] = []
  if (listOf(rule.path).length) parts.push([t('settings.path'), listOf(rule.path).join(', ')])
  if (listOf(rule.dir).length) parts.push([t('settings.dir'), listOf(rule.dir).join(', ')])
  if (listOf(rule.type).length) parts.push([t('common.type'), listOf(rule.type).map(typeName).join(', ')])
  if (rule.tags?.length) parts.push([t('document.tags'), rule.tags.join(', ')])
  for (const [key, v] of Object.entries(rule.metadata ?? {})) parts.push([key, listOf(v).map(valueText).join(' | ')])
  return parts
}

/** A JSON text of a form field, parsed; an error at `field` if it isn't JSON or not of the `kind` */
export function parseJson(text: unknown, field: string, kind: 'object' | 'array'): unknown {
  if (typeof text !== 'string' || !text.trim()) return kind === 'object' ? {} : []
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new ApiError(422, t('types.invalidJson'), { [field]: t('types.invalidJson') })
  }
  const ok = kind === 'array' ? Array.isArray(value) : typeof value === 'object' && value !== null && !Array.isArray(value)
  const msg = kind === 'array' ? t('settings.jsonArray') : t('settings.jsonObject')
  if (!ok) throw new ApiError(422, msg, { [field]: msg })
  return value
}

/**
 * The validation errors of the item at `index` of the list `list` (as the API names them: `['body', 'views', 2,
 * 'key']`) at the item's fields: `{key: msg}`; nested ones with their path (`#1 path: …`). Other errors stay the
 * error itself. For a form editing one item of a list that is saved as a whole.
 */
export function itemErrors(err: unknown, list: string, index: number) {
  if (!(err instanceof ApiError)) return err
  const fields: Record<string, string> = { ...err.fields }
  delete fields[list]
  for (const e of err.errors) {
    const [where, name, i, field, ...rest] = e.loc ?? []
    if (where !== 'body' || name !== list || i !== index || typeof field !== 'string' || !e.msg) continue
    // positions from 1 (`#1 path`), as the user counts them
    const path = rest.map((p) => (typeof p === 'number' ? `#${p + 1}` : p)).join(' ')
    fields[field] ??= path ? `${path}: ${e.msg}` : e.msg
  }
  return new ApiError(err.status, err.detail, fields, err.errors)
}
