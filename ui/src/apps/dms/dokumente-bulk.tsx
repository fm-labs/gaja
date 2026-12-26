// Bulk actions on the selected documents of the list: assign a type (with its properties), add / remove tags, set one
// metadata property, set the review status; each a dialog sending POST /api/v1/documents/bulk (all or nothing: errors name the documents);
// delete them (after a confirmation) with POST /api/v1/documents/delete. Without types and tags (the duplicates
// page) only delete
import React from 'react'
import { CheckCircleIcon, FileTextIcon, PencilSimpleIcon, TagIcon, TrashIcon, XIcon } from '@phosphor-icons/react'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { FormField } from '@/components/record-form'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { FieldGroup } from '@/components/ui/field'
import { Spinner } from '@/components/ui/spinner'
import { api, errorMessage, invalidate } from '@/lib/api'
import { type FieldSpec, useForm } from '@/lib/form'
import { count } from '@/lib/format'
import { optionsOf, REVIEW_STATUSES, type ReviewStatus } from '@/lib/labels'
import { type DmsDocument, type DmsTag, type DmsType, schemaFields } from './documents'

/** The body of POST /api/v1/documents/bulk; only the sent fields change */
type BulkBody = {
  type?: string | null
  add_tags?: string[]
  remove_tags?: string[]
  review?: ReviewStatus
  /** null removes a property */
  metadata?: Record<string, unknown>
}

type Payload = Record<string, unknown>

const NO_TYPE = '__none__'
const PROPERTY = '__property'
const YES_NO = [
  { value: 'true', label: 'Ja' },
  { value: 'false', label: 'Nein' },
]

/**
 * A metadata field for many documents: optional (documents may have a value already; the server checks), a switch as a
 * Ja / Nein select (a switch can't be left unchanged)
 */
const bulkField = (f: FieldSpec): FieldSpec => (f.type === 'switch' ? { ...f, type: 'select', options: YES_NO, required: false } : { ...f, required: false })

/** The metadata of the payload's fields: Ja / Nein back to booleans */
function metadataOf(fields: FieldSpec[], payload: Payload) {
  const out: Record<string, unknown> = {}
  for (const f of fields) {
    if (!(f.name in payload)) continue
    const v = payload[f.name]
    out[f.name] = f.options === YES_NO ? v === 'true' : v
  }
  return out
}

/** The edited fields of every document (kept in the metadata) */
const BASE_FIELDS: FieldSpec[] = [
  { name: 'title', label: 'Titel', wide: true },
  { name: 'date', label: 'Datum', type: 'date' },
  { name: 'notes', label: 'Notizen', type: 'textarea', wide: true },
]

type DialogProps = { docs: DmsDocument[]; types: DmsType[]; tags: DmsTag[]; onDone: () => void }

function BulkForm({
  fields,
  submitLabel = 'Übernehmen',
  onFieldChange,
  toBody,
  docs,
  onDone,
}: {
  fields: FieldSpec[]
  submitLabel?: string
  onFieldChange?: (name: string, value: string | boolean) => void
  /** the change; throws when there is none */
  toBody: (payload: Payload) => BulkBody
  docs: DmsDocument[]
  onDone: () => void
}) {
  const { values, set, errors, error, saving, submit } = useForm(fields, null, async (payload) => {
    const { updated } = await api<{ updated: number }>('/api/v1/documents/bulk', {
      method: 'POST',
      body: { ids: docs.map((d) => d.id), ...toBody(payload) },
    })
    toast.success(`${count(updated, 'Dokument', 'Dokumente')} geändert.`)
    invalidate()
    onDone()
  })
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
      className='grid gap-4'
    >
      <FieldGroup className='grid gap-4 sm:grid-cols-2'>
        {fields.map((f) => (
          <FormField
            key={f.name}
            field={f}
            value={values[f.name]}
            error={errors[f.name]}
            onChange={(v) => {
              set(f.name, v)
              onFieldChange?.(f.name, v)
            }}
          />
        ))}
      </FieldGroup>
      {error && (
        <p role='alert' className='text-xs text-destructive'>
          {error}
        </p>
      )}
      <DialogFooter>
        <Button type='button' variant='outline' onClick={onDone}>
          Abbrechen
        </Button>
        <Button type='submit' disabled={saving}>
          {saving && <Spinner data-icon='inline-start' />}
          {submitLabel}
        </Button>
      </DialogFooter>
    </form>
  )
}

/** The type, and the type's properties (empty: unchanged) */
function TypeForm({ docs, types, onDone }: DialogProps) {
  const [typeKey, setTypeKey] = React.useState('')
  const docType = types.find((t) => t.key === typeKey)
  const props = React.useMemo(() => schemaFields(docType?.metadata_schema).map(bulkField), [docType])
  const fields = React.useMemo<FieldSpec[]>(
    () => [
      {
        name: 'type',
        label: 'Dokumenttyp',
        type: 'select',
        required: true,
        wide: true,
        options: [...types.map((t) => ({ value: t.key, label: t.name })), { value: NO_TYPE, label: 'Kein Dokumenttyp' }],
      },
      ...props,
    ],
    [types, props],
  )
  return (
    <BulkForm
      fields={fields}
      docs={docs}
      onDone={onDone}
      onFieldChange={(name, v) => name === 'type' && setTypeKey(String(v))}
      toBody={(payload) => ({ type: payload.type === NO_TYPE ? null : String(payload.type), metadata: metadataOf(props, payload) })}
    />
  )
}

function TagsForm({ docs, tags, onDone }: DialogProps) {
  const fields = React.useMemo<FieldSpec[]>(() => {
    const used = [...new Set(docs.flatMap((d) => d.tags))].sort()
    return [
      { name: 'add_tags', label: 'Hinzufügen', type: 'tags', wide: true, options: tags.map((t) => ({ value: t.tag, label: t.tag })) },
      { name: 'remove_tags', label: 'Entfernen', type: 'tags', wide: true, options: used.map((t) => ({ value: t, label: t })) },
    ]
  }, [docs, tags])
  return (
    <BulkForm
      fields={fields}
      docs={docs}
      onDone={onDone}
      toBody={(payload) => {
        const body = { add_tags: (payload.add_tags ?? []) as string[], remove_tags: (payload.remove_tags ?? []) as string[] }
        if (!body.add_tags.length && !body.remove_tags.length) throw new Error('Bitte Schlagwörter zum Hinzufügen oder Entfernen angeben.')
        return body
      }}
    />
  )
}

/** The properties to choose: title, date, notes and those of the documents' types (by name, the first type's) */
function propertyFields(docs: DmsDocument[], types: DmsType[]) {
  const byName = new Map<string, { field: FieldSpec; label: string }>()
  for (const f of BASE_FIELDS) byName.set(f.name, { field: f, label: f.label })
  const keys = new Set(docs.map((d) => d.type))
  for (const t of types) {
    if (!keys.has(t.key)) continue
    for (const f of schemaFields(t.metadata_schema)) {
      if (!byName.has(f.name)) byName.set(f.name, { field: f, label: `${f.label} (${t.name})` })
    }
  }
  return byName
}

/** One metadata property: its value for all documents, empty removes it */
function PropertyForm({ docs, types, onDone }: DialogProps) {
  const available = React.useMemo(() => propertyFields(docs, types), [docs, types])
  const [name, setName] = React.useState('')
  const value = available.get(name)?.field
  const fields = React.useMemo<FieldSpec[]>(
    () => [
      {
        name: PROPERTY,
        label: 'Eigenschaft',
        type: 'select',
        required: true,
        wide: true,
        options: [...available].map(([n, p]) => ({ value: n, label: p.label })),
      },
      ...(value ? [{ ...bulkField(value), label: 'Wert', wide: true, placeholder: 'Leer: Wert entfernen' }] : []),
    ],
    [available, value],
  )
  return (
    <BulkForm
      fields={fields}
      docs={docs}
      onDone={onDone}
      onFieldChange={(n, v) => n === PROPERTY && setName(String(v))}
      toBody={(payload) => {
        const prop = String(payload[PROPERTY])
        const metadata = metadataOf(fields.slice(1), payload)
        return { metadata: { [prop]: prop in metadata ? metadata[prop] : null } }
      }}
    />
  )
}

const REVIEW_FIELDS: FieldSpec[] = [{ name: 'review', label: 'Bearbeitung', type: 'select', required: true, wide: true, options: optionsOf(REVIEW_STATUSES) }]

/** The review status */
function ReviewForm({ docs, onDone }: DialogProps) {
  return <BulkForm fields={REVIEW_FIELDS} docs={docs} onDone={onDone} toBody={(payload) => ({ review: payload.review as ReviewStatus })} />
}

const ACTIONS = {
  type: { label: 'Typ zuweisen', icon: FileTextIcon, title: 'Dokumenttyp zuweisen', hint: 'Leere Eigenschaften bleiben unverändert.', Form: TypeForm },
  tags: { label: 'Schlagwörter', icon: TagIcon, title: 'Schlagwörter ändern', hint: 'Die übrigen Schlagwörter bleiben erhalten.', Form: TagsForm },
  property: { label: 'Eigenschaft setzen', icon: PencilSimpleIcon, title: 'Eigenschaft setzen', hint: 'Ein leerer Wert entfernt die Eigenschaft.', Form: PropertyForm },
  review: { label: 'Bearbeitung', icon: CheckCircleIcon, title: 'Bearbeitungsstand setzen', hint: 'Die übrigen Angaben bleiben unverändert.', Form: ReviewForm },
}

type Action = keyof typeof ACTIONS

/** Above the list while documents are selected: their number, the actions, delete, "Auswahl aufheben" */
type BulkBarProps = { docs: DmsDocument[]; types?: DmsType[]; tags?: DmsTag[]; onClear: () => void }

export function BulkBar({ docs, types, tags, onClear }: BulkBarProps) {
  const [action, setAction] = React.useState<Action | null>(null)
  const current = action && ACTIONS[action]
  const [confirmDelete, setConfirmDelete] = React.useState(false)
  const [deleting, setDeleting] = React.useState(false)
  const n = count(docs.length, 'Dokument', 'Dokumente')

  const remove = async () => {
    setDeleting(true)
    try {
      const { deleted } = await api<{ deleted: number }>('/api/v1/documents/delete', { method: 'POST', body: { ids: docs.map((d) => d.id) } })
      toast.success(`${count(deleted, 'Dokument', 'Dokumente')} aus dem Index entfernt.`)
      onClear()
      invalidate()
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setDeleting(false)
    }
  }

  return (
    <div className='flex flex-wrap items-center gap-2 border bg-muted/50 px-3 py-2'>
      <span className='mr-2 text-sm font-medium'>{n} ausgewählt</span>
      {(types && tags ? (Object.keys(ACTIONS) as Action[]) : []).map((a) => {
        const { label, icon: Icon } = ACTIONS[a]
        return (
          <Button key={a} variant='outline' size='sm' onClick={() => setAction(a)}>
            <Icon data-icon='inline-start' />
            {label}
          </Button>
        )
      })}
      <Button variant='destructive' size='sm' disabled={deleting} onClick={() => setConfirmDelete(true)}>
        {deleting ? <Spinner data-icon='inline-start' /> : <TrashIcon data-icon='inline-start' />}
        Aus Index entfernen
      </Button>
      <Button variant='ghost' size='sm' className='ml-auto' onClick={onClear}>
        <XIcon data-icon='inline-start' />
        Auswahl aufheben
      </Button>
      <Dialog open={current !== null} onOpenChange={(open) => !open && setAction(null)}>
        <DialogContent className='max-h-[90svh] overflow-y-auto sm:max-w-xl'>
          {current && (
            <>
              <DialogHeader>
                <DialogTitle>{current.title}</DialogTitle>
                <DialogDescription>
                  Für {n}. {current.hint}
                </DialogDescription>
              </DialogHeader>
              <current.Form docs={docs} types={types ?? []} tags={tags ?? []} onDone={() => setAction(null)} />
            </>
          )}
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`${n} aus dem Index entfernen?`}
        description={
          (docs.length <= 5
            ? `${docs.map((d) => d.name).join(', ')} ${docs.length === 1 ? 'wird' : 'werden'} mit den extrahierten Texten und Angaben aus dem Index entfernt.`
            : 'Die Dokumente werden mit den extrahierten Texten und Angaben aus dem Index entfernt.') +
          ' Die Dateien selbst bleiben unverändert; beim nächsten Indexieren ihrer Ordner werden sie wieder aufgenommen.'
        }
        confirmLabel='Entfernen'
        destructive
        onConfirm={() => void remove()}
      />
    </div>
  )
}
