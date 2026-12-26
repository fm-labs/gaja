// The document types of the DMS: name, key, metadata properties (from the JSON schema), number of documents. A row
// opens the edit dialog; a type without documents can be deleted.
import React from 'react'
import { ArrowClockwiseIcon, PlusIcon, TrashIcon } from '@phosphor-icons/react'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { type Column, DataTable } from '@/components/data-table'
import { PageHeader } from '@/components/page-header'
import { RecordFormDialog } from '@/components/record-form'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { api, ApiError, type ApiState, errorMessage, invalidate } from '@/lib/api'
import type { FieldSpec } from '@/lib/form'
import { type DmsType, type JsonSchema, schemaFields } from './documents'

const FIELDS: FieldSpec[] = [
  { name: 'name', label: 'Name', required: true, placeholder: 'z. B. Rechnung' },
  { name: 'key', label: 'Schlüssel', required: true, placeholder: 'z. B. rechnung' },
  { name: 'description', label: 'Beschreibung', type: 'textarea', wide: true },
  { name: 'metadata_schema', label: 'Eigenschaften (JSON Schema)', type: 'textarea', wide: true, rows: 14, code: true },
]

const EXAMPLE_SCHEMA = `{
  "type": "object",
  "properties": {
    "lieferant": { "type": "string", "title": "Lieferant" },
    "betrag": { "type": "number", "title": "Betrag" },
    "bezahlt": { "type": "boolean", "title": "Bezahlt" }
  },
  "required": ["lieferant"]
}`

const SCHEMA_HELP =
  'Typen: string (format date / email / textarea, enum für eine Auswahl), number, integer, boolean. ' +
  '„title“ ist die Beschriftung im Formular. Nicht erlaubt: title, date, notes, type, tags.'

/** The schema from the form's text; an error at the field if it isn't JSON */
function parseSchema(text: unknown): JsonSchema | null {
  if (typeof text !== 'string' || !text.trim()) return null
  try {
    return JSON.parse(text) as JsonSchema
  } catch {
    throw new ApiError(422, 'Kein gültiges JSON.', { metadata_schema: 'Kein gültiges JSON.' })
  }
}

/** Create (record null) or edit a document type; PUT sends the whole type */
function TypeFormDialog({ open, onOpenChange, record }: { open: boolean; onOpenChange: (open: boolean) => void; record: DmsType | null }) {
  const values = record && { ...record, metadata_schema: record.metadata_schema ? JSON.stringify(record.metadata_schema, null, 2) : '' }
  return (
    <RecordFormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={record ? 'Dokumenttyp bearbeiten' : 'Neuer Dokumenttyp'}
      description={`Der Schlüssel wird beim Dokument gespeichert (Kleinbuchstaben, Ziffern, - und _). ${SCHEMA_HELP}`}
      fields={FIELDS}
      record={values}
      defaults={{ metadata_schema: EXAMPLE_SCHEMA }}
      submitLabel={record ? 'Speichern' : 'Anlegen'}
      onSubmit={async (payload) => {
        const body = { ...values, ...payload }
        const type = { key: body.key, name: body.name, description: body.description ?? null, metadata_schema: parseSchema(body.metadata_schema) }
        const saved = await api<DmsType>(record ? `/api/v1/types/${record.id}` : '/api/v1/types', { method: record ? 'PUT' : 'POST', body: type })
        invalidate()
        return saved
      }}
      onSaved={(t) => {
        toast.success(record ? 'Gespeichert.' : `Dokumenttyp „${t.name}“ angelegt.`)
        onOpenChange(false)
      }}
    />
  )
}

/** The labels of the type's properties */
const propertyLabels = (t: DmsType) => schemaFields(t.metadata_schema).map((f) => f.label)

export function DokumenttypenView({ list }: { list: ApiState<DmsType[]> }) {
  // dialog: null = closed, 'new', or the type to edit
  const [edit, setEdit] = React.useState<DmsType | 'new' | null>(null)
  const [remove, setRemove] = React.useState<DmsType | null>(null)

  const del = async (t: DmsType) => {
    try {
      await api(`/api/v1/types/${t.id}`, { method: 'DELETE' })
      toast.success(`Dokumenttyp „${t.name}“ gelöscht.`)
      invalidate()
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }

  const columns: Column<DmsType>[] = [
    { key: 'name', header: 'Name', cell: (t) => <span className='font-medium'>{t.name}</span>, sort: (t) => t.name },
    { key: 'key', header: 'Schlüssel', cell: (t) => <code className='text-xs'>{t.key}</code>, sort: (t) => t.key, className: 'hidden sm:table-cell' },
    {
      key: 'props',
      header: 'Eigenschaften',
      cell: (t) => <span className='text-muted-foreground'>{propertyLabels(t).join(', ') || '–'}</span>,
      className: 'hidden whitespace-normal md:table-cell',
    },
    {
      key: 'count',
      header: 'Dokumente',
      cell: (t) => t.document_count.toLocaleString('de-AT'),
      sort: (t) => t.document_count,
      align: 'right',
    },
    {
      key: 'delete',
      header: '',
      cell: (t) => {
        const button = (
          <Button
            variant='ghost'
            size='icon-sm'
            aria-label={`${t.name} löschen`}
            disabled={t.document_count > 0}
            onClick={(e) => {
              e.stopPropagation()
              setRemove(t)
            }}
          >
            <TrashIcon />
          </Button>
        )
        if (!t.document_count) return button
        return (
          <Tooltip>
            <TooltipTrigger render={<span onClick={(e) => e.stopPropagation()} />}>{button}</TooltipTrigger>
            <TooltipContent>Wird von Dokumenten verwendet</TooltipContent>
          </Tooltip>
        )
      },
      className: 'w-10',
    },
  ]

  return (
    <>
      <PageHeader
        title='Dokumenttypen'
        description='Arten von Dokumenten; ihr JSON Schema legt die Eigenschaften fest, die beim Dokument erfasst werden.'
        actions={
          <Button onClick={() => setEdit('new')}>
            <PlusIcon data-icon='inline-start' />
            Neuer Dokumenttyp
          </Button>
        }
      />
      {list.error && !list.data ? (
        <div className='flex flex-wrap items-center gap-2 border border-dashed p-3 text-sm'>
          <span className='text-destructive'>{errorMessage(list.error)}</span>
          <Button variant='outline' size='sm' className='ml-auto' onClick={list.reload}>
            <ArrowClockwiseIcon data-icon='inline-start' />
            Erneut versuchen
          </Button>
        </div>
      ) : (
        <DataTable
          rows={list.data}
          columns={columns}
          rowKey={(t) => t.id}
          onRowClick={setEdit}
          empty='Noch keine Dokumenttypen – mit „Neuer Dokumenttyp“ anlegen.'
        />
      )}
      <TypeFormDialog
        // a new key per type: the form takes its values when it is created
        key={edit === null || edit === 'new' ? 'new' : edit.id}
        open={edit !== null}
        onOpenChange={(open) => !open && setEdit(null)}
        record={edit === 'new' ? null : edit}
      />
      <ConfirmDialog
        open={remove !== null}
        onOpenChange={(open) => !open && setRemove(null)}
        title={`Dokumenttyp „${remove?.name}“ löschen?`}
        description='Der Dokumenttyp wird endgültig gelöscht.'
        confirmLabel='Löschen'
        destructive
        onConfirm={() => remove && void del(remove)}
      />
    </>
  )
}
