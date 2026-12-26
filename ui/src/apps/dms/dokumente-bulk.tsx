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
import { t } from '@/i18n'
import { api, errorMessage, invalidate } from '@/lib/api'
import { type FieldSpec, useForm } from '@/lib/form'
import { optionsOf, type ReviewStatus, reviewStatuses } from '@/lib/labels'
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
const yesNo = () => [
  { value: 'true', label: t('common.yes') },
  { value: 'false', label: t('common.no') },
]

/**
 * A metadata field for many documents: optional (documents may have a value already; the server checks), a switch as a
 * yes / no select (a switch can't be left unchanged)
 */
const bulkField = (f: FieldSpec): FieldSpec =>
  f.type === 'switch' ? { ...f, type: 'select', options: yesNo(), required: false, yesNo: true } : { ...f, required: false }

/** The metadata of the payload's fields: yes / no back to booleans */
function metadataOf(fields: FieldSpec[], payload: Payload) {
  const out: Record<string, unknown> = {}
  for (const f of fields) {
    if (!(f.name in payload)) continue
    const v = payload[f.name]
    out[f.name] = f.yesNo ? v === 'true' : v
  }
  return out
}

/** The edited fields of every document (kept in the metadata) */
const baseFields = (): FieldSpec[] => [
  { name: 'title', label: t('document.title'), wide: true },
  { name: 'date', label: t('document.date'), type: 'date' },
  { name: 'notes', label: t('document.notes'), type: 'textarea', wide: true },
]

type DialogProps = { docs: DmsDocument[]; types: DmsType[]; tags: DmsTag[]; onDone: () => void }

function BulkForm({
  fields,
  submitLabel = t('common.apply'),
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
    toast.success(t('bulk.changed', { documents: t('count.documents', { count: updated }) }))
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
          {t('common.cancel')}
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
  const docType = types.find((x) => x.key === typeKey)
  const props = React.useMemo(() => schemaFields(docType?.metadata_schema).map(bulkField), [docType])
  const fields = React.useMemo<FieldSpec[]>(
    () => [
      {
        name: 'type',
        label: t('documents.type'),
        type: 'select',
        required: true,
        wide: true,
        options: [...types.map((x) => ({ value: x.key, label: x.name })), { value: NO_TYPE, label: t('bulk.noType') }],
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
      { name: 'add_tags', label: t('bulk.add'), type: 'tags', wide: true, options: tags.map((x) => ({ value: x.tag, label: x.tag })) },
      { name: 'remove_tags', label: t('bulk.remove'), type: 'tags', wide: true, options: used.map((x) => ({ value: x, label: x })) },
    ]
  }, [docs, tags])
  return (
    <BulkForm
      fields={fields}
      docs={docs}
      onDone={onDone}
      toBody={(payload) => {
        const body = { add_tags: (payload.add_tags ?? []) as string[], remove_tags: (payload.remove_tags ?? []) as string[] }
        if (!body.add_tags.length && !body.remove_tags.length) throw new Error(t('bulk.tagsNeeded'))
        return body
      }}
    />
  )
}

/** The properties to choose: title, date, notes and those of the documents' types (by name, the first type's) */
function propertyFields(docs: DmsDocument[], types: DmsType[]) {
  const byName = new Map<string, { field: FieldSpec; label: string }>()
  for (const f of baseFields()) byName.set(f.name, { field: f, label: f.label })
  const keys = new Set(docs.map((d) => d.type))
  for (const x of types) {
    if (!keys.has(x.key)) continue
    for (const f of schemaFields(x.metadata_schema)) {
      if (!byName.has(f.name)) byName.set(f.name, { field: f, label: `${f.label} (${x.name})` })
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
        label: t('bulk.property'),
        type: 'select',
        required: true,
        wide: true,
        options: [...available].map(([n, p]) => ({ value: n, label: p.label })),
      },
      ...(value ? [{ ...bulkField(value), label: t('bulk.value'), wide: true, placeholder: t('bulk.valuePlaceholder') }] : []),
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

/** The review status */
function ReviewForm({ docs, onDone }: DialogProps) {
  const fields = React.useMemo<FieldSpec[]>(
    () => [{ name: 'review', label: t('documents.review'), type: 'select', required: true, wide: true, options: optionsOf(reviewStatuses()) }],
    [],
  )
  return <BulkForm fields={fields} docs={docs} onDone={onDone} toBody={(payload) => ({ review: payload.review as ReviewStatus })} />
}

const ACTIONS = {
  type: { label: 'bulk.typeAction', icon: FileTextIcon, title: 'bulk.typeTitle', hint: 'bulk.typeHint', Form: TypeForm },
  tags: { label: 'document.tags', icon: TagIcon, title: 'bulk.tagsTitle', hint: 'bulk.tagsHint', Form: TagsForm },
  property: { label: 'bulk.propertyAction', icon: PencilSimpleIcon, title: 'bulk.propertyAction', hint: 'bulk.propertyHint', Form: PropertyForm },
  review: { label: 'documents.review', icon: CheckCircleIcon, title: 'bulk.reviewTitle', hint: 'bulk.reviewHint', Form: ReviewForm },
} as const

type Action = keyof typeof ACTIONS

/** Above the list while documents are selected: their number, the actions, delete, "Clear selection" */
type BulkBarProps = { docs: DmsDocument[]; types?: DmsType[]; tags?: DmsTag[]; onClear: () => void }

export function BulkBar({ docs, types, tags, onClear }: BulkBarProps) {
  const [action, setAction] = React.useState<Action | null>(null)
  const current = action && ACTIONS[action]
  const [confirmDelete, setConfirmDelete] = React.useState(false)
  const [deleting, setDeleting] = React.useState(false)
  const n = t('count.documents', { count: docs.length })

  const remove = async () => {
    setDeleting(true)
    try {
      const { deleted } = await api<{ deleted: number }>('/api/v1/documents/delete', { method: 'POST', body: { ids: docs.map((d) => d.id) } })
      toast.success(t('bulk.removed', { documents: t('count.documents', { count: deleted }) }))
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
      <span className='mr-2 text-sm font-medium'>{t('bulk.selected', { documents: n })}</span>
      {(types && tags ? (Object.keys(ACTIONS) as Action[]) : []).map((a) => {
        const { label, icon: Icon } = ACTIONS[a]
        return (
          <Button key={a} variant='outline' size='sm' onClick={() => setAction(a)}>
            <Icon data-icon='inline-start' />
            {t(label)}
          </Button>
        )
      })}
      <Button variant='destructive' size='sm' disabled={deleting} onClick={() => setConfirmDelete(true)}>
        {deleting ? <Spinner data-icon='inline-start' /> : <TrashIcon data-icon='inline-start' />}
        {t('common.removeFromIndex')}
      </Button>
      <Button variant='ghost' size='sm' className='ml-auto' onClick={onClear}>
        <XIcon data-icon='inline-start' />
        {t('bulk.clear')}
      </Button>
      <Dialog open={current !== null} onOpenChange={(open) => !open && setAction(null)}>
        <DialogContent className='max-h-[90svh] overflow-y-auto sm:max-w-xl'>
          {current && (
            <>
              <DialogHeader>
                <DialogTitle>{t(current.title)}</DialogTitle>
                <DialogDescription>{t('bulk.for', { documents: n, hint: t(current.hint) })}</DialogDescription>
              </DialogHeader>
              <current.Form docs={docs} types={types ?? []} tags={tags ?? []} onDone={() => setAction(null)} />
            </>
          )}
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={t('bulk.removeTitle', { documents: n })}
        description={`${
          docs.length <= 5 ? t('bulk.removeNames', { names: docs.map((d) => d.name).join(', '), count: docs.length }) : t('bulk.removeMany')
        } ${t('bulk.removeKeep')}`}
        confirmLabel={t('common.remove')}
        destructive
        onConfirm={() => void remove()}
      />
    </div>
  )
}
