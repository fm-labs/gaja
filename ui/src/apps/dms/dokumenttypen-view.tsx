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
import { t } from '@/i18n'
import { api, ApiError, type ApiState, errorMessage, invalidate } from '@/lib/api'
import { fmtNumber } from '@/lib/format'
import type { FieldSpec } from '@/lib/form'
import { type DmsType, type JsonSchema, schemaFields } from './documents'

const fields = (): FieldSpec[] => [
  { name: 'name', label: t('common.name'), required: true, placeholder: t('types.namePlaceholder') },
  { name: 'key', label: t('types.key'), required: true, placeholder: t('types.keyPlaceholder') },
  { name: 'description', label: t('types.typeDescription'), type: 'textarea', wide: true },
  { name: 'metadata_schema', label: t('types.schema'), type: 'textarea', wide: true, rows: 14, code: true },
]

/** The schema a new type starts with, its titles in the UI language */
const exampleSchema = () =>
  JSON.stringify(
    {
      type: 'object',
      properties: {
        vendor: { type: 'string', title: t('types.exampleVendor') },
        amount: { type: 'number', title: t('types.exampleAmount') },
        paid: { type: 'boolean', title: t('types.examplePaid') },
      },
      required: ['vendor'],
    },
    null,
    2,
  )

/** The schema from the form's text; an error at the field if it isn't JSON */
function parseSchema(text: unknown): JsonSchema | null {
  if (typeof text !== 'string' || !text.trim()) return null
  try {
    return JSON.parse(text) as JsonSchema
  } catch {
    throw new ApiError(422, t('types.invalidJson'), { metadata_schema: t('types.invalidJson') })
  }
}

/** Create (record null) or edit a document type; PUT sends the whole type */
function TypeFormDialog({ open, onOpenChange, record }: { open: boolean; onOpenChange: (open: boolean) => void; record: DmsType | null }) {
  const values = record && { ...record, metadata_schema: record.metadata_schema ? JSON.stringify(record.metadata_schema, null, 2) : '' }
  const spec = React.useMemo(() => fields(), [])
  const defaults = React.useMemo(() => ({ metadata_schema: exampleSchema() }), [])
  return (
    <RecordFormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={record ? t('types.edit') : t('types.new')}
      description={t('types.help')}
      fields={spec}
      record={values}
      defaults={defaults}
      submitLabel={record ? t('common.save') : t('common.create')}
      onSubmit={async (payload) => {
        const body = { ...values, ...payload }
        const type = { key: body.key, name: body.name, description: body.description ?? null, metadata_schema: parseSchema(body.metadata_schema) }
        const saved = await api<DmsType>(record ? `/api/v1/types/${record.id}` : '/api/v1/types', { method: record ? 'PUT' : 'POST', body: type })
        invalidate()
        return saved
      }}
      onSaved={(x) => {
        toast.success(record ? t('common.saved') : t('types.created', { name: x.name }))
        onOpenChange(false)
      }}
    />
  )
}

/** The labels of the type's properties */
const propertyLabels = (x: DmsType) => schemaFields(x.metadata_schema).map((f) => f.label)

export function DokumenttypenView({ list }: { list: ApiState<DmsType[]> }) {
  // dialog: null = closed, 'new', or the type to edit
  const [edit, setEdit] = React.useState<DmsType | 'new' | null>(null)
  const [remove, setRemove] = React.useState<DmsType | null>(null)

  const del = async (x: DmsType) => {
    try {
      await api(`/api/v1/types/${x.id}`, { method: 'DELETE' })
      toast.success(t('types.deleted', { name: x.name }))
      invalidate()
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }

  const columns: Column<DmsType>[] = [
    { key: 'name', header: t('common.name'), cell: (x) => <span className='font-medium'>{x.name}</span>, sort: (x) => x.name },
    { key: 'key', header: t('types.key'), cell: (x) => <code className='text-xs'>{x.key}</code>, sort: (x) => x.key, className: 'hidden sm:table-cell' },
    {
      key: 'props',
      header: t('types.properties'),
      cell: (x) => <span className='text-muted-foreground'>{propertyLabels(x).join(', ') || '–'}</span>,
      className: 'hidden whitespace-normal md:table-cell',
    },
    {
      key: 'count',
      header: t('nav.documents'),
      cell: (x) => fmtNumber(x.document_count),
      sort: (x) => x.document_count,
      align: 'right',
    },
    {
      key: 'delete',
      header: '',
      cell: (x) => {
        const button = (
          <Button
            variant='ghost'
            size='icon-sm'
            aria-label={t('types.deleteName', { name: x.name })}
            disabled={x.document_count > 0}
            onClick={(e) => {
              e.stopPropagation()
              setRemove(x)
            }}
          >
            <TrashIcon />
          </Button>
        )
        if (!x.document_count) return button
        return (
          <Tooltip>
            <TooltipTrigger render={<span onClick={(e) => e.stopPropagation()} />}>{button}</TooltipTrigger>
            <TooltipContent>{t('types.inUse')}</TooltipContent>
          </Tooltip>
        )
      },
      className: 'w-10',
    },
  ]

  return (
    <>
      <PageHeader
        title={t('nav.types')}
        description={t('types.description')}
        actions={
          <Button onClick={() => setEdit('new')}>
            <PlusIcon data-icon='inline-start' />
            {t('types.new')}
          </Button>
        }
      />
      {list.error && !list.data ? (
        <div className='flex flex-wrap items-center gap-2 border border-dashed p-3 text-sm'>
          <span className='text-destructive'>{errorMessage(list.error)}</span>
          <Button variant='outline' size='sm' className='ml-auto' onClick={list.reload}>
            <ArrowClockwiseIcon data-icon='inline-start' />
            {t('common.retry')}
          </Button>
        </div>
      ) : (
        <DataTable
          rows={list.data}
          columns={columns}
          rowKey={(x) => x.id}
          onRowClick={setEdit}
          empty={t('types.empty')}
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
        title={t('types.deleteTitle', { name: remove?.name ?? '' })}
        description={t('types.deleteText')}
        confirmLabel={t('common.delete')}
        destructive
        onConfirm={() => remove && void del(remove)}
      />
    </>
  )
}
