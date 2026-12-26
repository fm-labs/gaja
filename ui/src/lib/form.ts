// Forms for API records: field specs, record ↔ form values, payload for POST / PATCH, useForm
import React from 'react'

import { t } from '@/i18n'

import { ApiError, errorMessage } from './api'
import { toLocalInput } from './format'

export type Option = { value: string; label: string }

export type FieldSpec = {
  /** the record's field */
  name: string
  label: string
  type?: 'text' | 'email' | 'tel' | 'number' | 'date' | 'datetime' | 'textarea' | 'select' | 'combobox' | 'multi' | 'switch' | 'tags'
  /** choices of select / combobox / multi (several of them, in order; the value is a list of ids); suggestions of tags */
  options?: Option[]
  /** the value is a record id (sent as number) */
  ref?: boolean
  required?: boolean
  /** spans both columns */
  wide?: boolean
  placeholder?: string
  /** value of a new record */
  default?: string | boolean
  /** textarea: lines shown */
  rows?: number
  /** textarea: monospace, e.g. for JSON */
  code?: boolean
  /** a select of 'true' / 'false' standing in for a switch (the payload's value is turned back into a boolean) */
  yesNo?: boolean
}

/** Input values: text for inputs and selects ('' = none; a multi choice as `3,5`, tags one per line), boolean for switches */
export type FormValues = Record<string, string | boolean>

type AnyRecord = Record<string, unknown>

/** The form values of a record (or of a new one, with the fields' defaults and `defaults`) */
export function toFormValues(fields: FieldSpec[], record?: object | null): FormValues {
  const r = (record ?? {}) as AnyRecord
  const values: FormValues = {}
  for (const f of fields) {
    const v = r[f.name]
    if (f.type === 'switch') values[f.name] = v == null ? Boolean(f.default) : Boolean(v)
    else if (f.type === 'multi') values[f.name] = Array.isArray(v) ? v.join(',') : String(f.default ?? '')
    else if (f.type === 'tags') values[f.name] = Array.isArray(v) ? v.join('\n') : String(f.default ?? '')
    else if (f.type === 'datetime') values[f.name] = toLocalInput(v as string | null) || String(f.default ?? '')
    else values[f.name] = v == null || v === '' ? String(f.default ?? '') : String(v)
  }
  return values
}

/**
 * The API value of a form value: trimmed text, null for empty, numbers for number / ref fields, a list of ids for multi,
 * a list of texts for tags
 */
export function fromFormValue(f: FieldSpec, v: string | boolean) {
  if (typeof v === 'boolean') return v
  const s = v.trim()
  if (s === '') return null
  if (f.type === 'multi') return s.split(',').map(Number)
  if (f.type === 'tags')
    return s
      .split('\n')
      .map((t) => t.trim())
      .filter(Boolean)
  if (f.type === 'number' || f.ref) return Number(s.replace(',', '.'))
  return s
}

/** Errors by field: required fields, numbers */
export function validate(fields: FieldSpec[], values: FormValues) {
  const errors: Record<string, string> = {}
  for (const f of fields) {
    const v = fromFormValue(f, values[f.name])
    if (f.required && v === null) errors[f.name] = t('form.required')
    else if (typeof v === 'number' && !Number.isFinite(v)) errors[f.name] = t('form.invalidNumber')
  }
  return errors
}

/** The body to send: for a new record the filled fields, for an existing one (`initial` given) the changed ones */
export function toPayload(fields: FieldSpec[], values: FormValues, initial?: FormValues) {
  const body: AnyRecord = {}
  for (const f of fields) {
    const v = fromFormValue(f, values[f.name])
    if (initial ? values[f.name] !== initial[f.name] : v !== null) body[f.name] = v
  }
  return body
}

/**
 * Form state for `fields` of `record` (null: a new record, prefilled with `defaults`). `submit` validates, then calls
 * `save` with the payload; API errors are shown at their field, or as `error` for the whole form.
 * `fields` may change (e.g. by a choice in the form): a field added later starts with the record's value.
 */
export function useForm(fields: FieldSpec[], record: object | null, save: (payload: AnyRecord) => Promise<void>, defaults?: object) {
  const [initial, setInitial] = React.useState(() => toFormValues(fields, record ?? defaults))
  const [values, setValues] = React.useState(initial)
  const added = fields.filter((f) => !(f.name in initial))
  if (added.length) {
    // updating state while rendering: React renders again at once, before showing anything
    const start = toFormValues(added, record ?? defaults)
    setInitial((i) => ({ ...start, ...i }))
    setValues((v) => ({ ...start, ...v }))
  }
  const [errors, setErrors] = React.useState<Record<string, string>>({})
  const [error, setError] = React.useState<string | null>(null)
  const [saving, setSaving] = React.useState(false)

  const dirty = fields.some((f) => values[f.name] !== initial[f.name])

  const set = (name: string, value: string | boolean) => {
    setValues((v) => ({ ...v, [name]: value }))
    setErrors((e) => {
      const rest = { ...e }
      delete rest[name]
      return rest
    })
  }

  const submit = async () => {
    const invalid = validate(fields, values)
    setErrors(invalid)
    setError(null)
    if (Object.keys(invalid).length) return
    setSaving(true)
    try {
      await save(toPayload(fields, values, record ? initial : undefined))
    } catch (err) {
      const known = err instanceof ApiError ? Object.entries(err.fields).filter(([k]) => fields.some((f) => f.name === k)) : []
      setErrors(Object.fromEntries(known))
      if (!known.length) setError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return { values, set, dirty, errors, error, saving, submit }
}
