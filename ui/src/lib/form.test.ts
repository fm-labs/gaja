import { describe, expect, it } from 'vitest'

import { type FieldSpec, toFormValues, toPayload, validate } from './form'

const fields: FieldSpec[] = [
  { name: 'name', label: 'Name', required: true },
  { name: 'kind', label: 'Art', type: 'select', default: 'company' },
  { name: 'client_id', label: 'Kunde', type: 'combobox', ref: true },
  { name: 'lat', label: 'Breite', type: 'number' },
  { name: 'active', label: 'Aktiv', type: 'switch', default: true },
]

describe('form', () => {
  it('fills a new record with defaults', () => {
    expect(toFormValues(fields, null)).toEqual({ name: '', kind: 'company', client_id: '', lat: '', active: true })
  })

  it('reads a record', () => {
    const v = toFormValues(fields, { name: 'Huber', kind: 'person', client_id: 7, lat: 48.3, active: false })
    expect(v).toEqual({ name: 'Huber', kind: 'person', client_id: '7', lat: '48.3', active: false })
  })

  it('sends the filled fields of a new record, typed', () => {
    const v = { name: ' Huber ', kind: 'company', client_id: '7', lat: '48,5', active: true }
    expect(toPayload(fields, v)).toEqual({ name: 'Huber', kind: 'company', client_id: 7, lat: 48.5, active: true })
  })

  it('sends only the changed fields of an existing record; emptied ones as null', () => {
    const initial = toFormValues(fields, { name: 'Huber', kind: 'person', client_id: 7, lat: 48.3, active: true })
    const v = { ...initial, client_id: '', active: false }
    expect(toPayload(fields, v, initial)).toEqual({ client_id: null, active: false })
  })

  it('validates required fields and numbers', () => {
    const v = { name: '  ', kind: 'company', client_id: '', lat: 'abc', active: true }
    expect(validate(fields, v)).toEqual({ name: 'Bitte ausfüllen.', lat: 'Keine gültige Zahl.' })
  })
})

describe('form: multi choice', () => {
  const multi: FieldSpec[] = [{ name: 'object_ids', label: 'Objekte', type: 'multi', ref: true }]

  it('reads and sends a list of ids in order', () => {
    const initial = toFormValues(multi, { object_ids: [5, 3] })
    expect(initial).toEqual({ object_ids: '5,3' })
    expect(toPayload(multi, { object_ids: '3,5,9' }, initial)).toEqual({ object_ids: [3, 5, 9] })
  })

  it('sends an emptied list as null and an unchanged one not at all', () => {
    const initial = toFormValues(multi, { object_ids: [5] })
    expect(toPayload(multi, { object_ids: '' }, initial)).toEqual({ object_ids: null })
    expect(toPayload(multi, initial, initial)).toEqual({})
  })
})

describe('tags', () => {
  const tagFields: FieldSpec[] = [{ name: 'tags', label: 'Schlagwörter', type: 'tags' }]

  it('reads and sends a list of texts', () => {
    const initial = toFormValues(tagFields, { tags: ['dach', 'süd'] })
    expect(initial).toEqual({ tags: 'dach\nsüd' })
    expect(toPayload(tagFields, { tags: 'dach\n süd \n\nnord' }, initial)).toEqual({ tags: ['dach', 'süd', 'nord'] })
    expect(toPayload(tagFields, { tags: '' }, initial)).toEqual({ tags: null })
  })
})
