// The document views (GET / PUT /api/v1/settings/views): a table in their order (as in the sidebar) with their
// conditions and number of documents, a row opens the edit dialog (key, name, description, the rules as JSON);
// move up / down, delete (after a confirmation), new view. Every change saves all
import React from 'react'
import { PlusIcon } from '@phosphor-icons/react'
import { toast } from 'sonner'

import type { DmsType, DmsView } from '@/apps/dms/documents'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { type Column, DataTable } from '@/components/data-table'
import { RecordFormDialog } from '@/components/record-form'
import { Button } from '@/components/ui/button'
import { t, tx } from '@/i18n'
import { api, ApiError, errorMessage, invalidate, useApi } from '@/lib/api'
import { fmtNumber } from '@/lib/format'
import type { FieldSpec } from '@/lib/form'
import { LoadError, RowActions, SettingsSection } from './settings-parts'
import {
  itemErrors,
  moved,
  parseJson,
  replaced,
  type ViewConfig,
  viewRuleParts,
  VIEWS_PATH,
  type ViewsSettings,
  without,
} from './settings'

type Row = ViewConfig & { index: number }

const fields = (): FieldSpec[] => [
  { name: 'name', label: t('common.name'), required: true, placeholder: t('settings.viewNamePlaceholder') },
  { name: 'key', label: t('types.key'), required: true, placeholder: 'hetzner' },
  { name: 'description', label: t('types.typeDescription'), type: 'textarea', wide: true, rows: 2 },
  { name: 'rules', label: t('settings.viewRules'), type: 'textarea', wide: true, rows: 10, code: true },
]

const EXAMPLE_RULES = JSON.stringify([{ path: '*hetzner*', type: 'invoice' }], null, 2)

const formRecord = (v: ViewConfig) => ({ ...v, rules: JSON.stringify(v.rules, null, 2) })

/** Create (index null) or edit the view at `index` */
function ViewDialog({
  open,
  onOpenChange,
  views,
  index,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  views: ViewConfig[]
  index: number | null
}) {
  const spec = React.useMemo(() => fields(), [])
  const record = index === null ? null : formRecord(views[index])
  return (
    <RecordFormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={index === null ? t('settings.newView') : t('settings.editView')}
      description={t('settings.viewHelp')}
      fields={spec}
      record={record}
      defaults={{ rules: EXAMPLE_RULES }}
      submitLabel={index === null ? t('common.create') : t('common.save')}
      onSubmit={async (payload) => {
        const merged: Record<string, unknown> = { ...record, ...payload }
        const view: ViewConfig = {
          key: String(merged.key ?? '').trim(),
          name: String(merged.name ?? '').trim(),
          description: (merged.description as string | null) || null,
          rules: parseJson(merged.rules, 'rules', 'array') as ViewConfig['rules'],
        }
        if (views.some((v, i) => i !== index && v.key === view.key)) {
          throw new ApiError(422, t('settings.duplicateKey'), { key: t('settings.duplicateKey') })
        }
        try {
          await api<ViewsSettings>(VIEWS_PATH, { method: 'PUT', body: { views: replaced(views, index, view) } })
        } catch (err) {
          throw itemErrors(err, 'views', index ?? views.length)
        }
        invalidate() // the sidebar too
        return view
      }}
      onSaved={(view) => {
        toast.success(t('settings.viewSaved', { name: view.name }))
        onOpenChange(false)
      }}
    />
  )
}

/** The rules of a view, one per line (a document matches if one does), each with its conditions */
function Conditions({ view, types }: { view: ViewConfig; types: DmsType[] }) {
  const typeName = (key: string) => (key === '-' ? t('common.noType') : (types.find((x) => x.key === key)?.name ?? key))
  return (
    <ul className='grid gap-0.5'>
      {view.rules.map((rule, i) => (
        <li key={i} className='break-all'>
          {i > 0 && <span className='mr-1 text-muted-foreground'>{t('settings.or')}</span>}
          {viewRuleParts(rule, typeName).map(([label, text], j) => (
            <React.Fragment key={j}>
              {j > 0 && ' · '}
              <span className='text-muted-foreground'>{label}</span> <code className='text-xs'>{text}</code>
            </React.Fragment>
          ))}
        </li>
      ))}
    </ul>
  )
}

// a stable empty list while loading
const NONE: never[] = []

export function ViewsSection() {
  const settings = useApi<ViewsSettings>(VIEWS_PATH)
  const types = useApi<DmsType[]>('/api/v1/types').data ?? NONE
  // the document counts (the sidebar's list); none while the file is invalid
  const counts = useApi<DmsView[]>('/api/v1/views').data
  const views = settings.data?.views
  const [edit, setEdit] = React.useState<number | 'new' | null>(null)
  const [remove, setRemove] = React.useState<number | null>(null)
  const [busy, setBusy] = React.useState(false)

  const save = async (next: ViewConfig[], message: string) => {
    setBusy(true)
    try {
      await api<ViewsSettings>(VIEWS_PATH, { method: 'PUT', body: { views: next } })
      toast.success(message)
      invalidate()
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const columns: Column<Row>[] = [
    {
      key: 'name',
      header: t('common.name'),
      cell: (v) => (
        <div className='leading-tight'>
          <a href={`#/documents?view=${encodeURIComponent(v.key)}`} className='font-medium hover:underline'>
            {v.name}
          </a>
          {v.description && <div className='text-muted-foreground'>{v.description}</div>}
        </div>
      ),
      className: 'whitespace-normal',
    },
    { key: 'key', header: t('types.key'), cell: (v) => <code className='text-xs'>{v.key}</code>, className: 'hidden sm:table-cell' },
    { key: 'rules', header: t('settings.conditions'), cell: (v) => <Conditions view={v} types={types} />, className: 'hidden whitespace-normal md:table-cell' },
    {
      key: 'count',
      header: t('nav.documents'),
      cell: (v) => {
        const n = counts?.find((c) => c.key === v.key)?.document_count
        return n === undefined ? '' : fmtNumber(n)
      },
      align: 'right',
    },
    {
      key: 'actions',
      header: '',
      cell: (v) => (
        <RowActions
          index={v.index}
          count={views?.length ?? 0}
          name={v.name}
          disabled={busy}
          onMove={(by) => void save(moved(views ?? [], v.index, by), t('settings.orderSaved'))}
          onDelete={() => setRemove(v.index)}
        />
      ),
      className: 'w-28',
    },
  ]

  const removing = remove === null ? undefined : views?.[remove]
  return (
    <SettingsSection
      title={t('settings.views')}
      description={settings.data && tx('settings.viewsDescription', { file: <code className='text-xs break-all'>{settings.data.file}</code> })}
      actions={
        <Button disabled={!views} onClick={() => setEdit('new')}>
          <PlusIcon data-icon='inline-start' />
          {t('settings.newView')}
        </Button>
      }
    >
      {settings.error && !views ? (
        <LoadError error={settings.error} onRetry={settings.reload} />
      ) : (
        <DataTable
          rows={views?.map((v, index) => ({ ...v, index }))}
          columns={columns}
          rowKey={(v) => v.index}
          onRowClick={(v) => setEdit(v.index)}
          empty={t('settings.noViews')}
        />
      )}
      {views && (
        <ViewDialog
          key={edit ?? 'closed'}
          open={edit !== null}
          onOpenChange={(open) => !open && setEdit(null)}
          views={views}
          index={edit === 'new' || edit === null ? null : edit}
        />
      )}
      <ConfirmDialog
        open={removing !== undefined}
        onOpenChange={(open) => !open && setRemove(null)}
        title={t('settings.deleteViewTitle', { name: removing?.name ?? '' })}
        description={t('settings.deleteViewText')}
        confirmLabel={t('common.delete')}
        destructive
        onConfirm={() => remove !== null && views && void save(without(views, remove), t('settings.viewDeleted', { name: removing?.name ?? '' }))}
      />
    </SettingsSection>
  )
}
