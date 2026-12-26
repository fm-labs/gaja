// The tag rules of gaja-tag (GET / PUT /api/v1/settings/tag-rules): a table in their order (it matters: the upper rule
// wins), a row opens the edit dialog; move up / down, delete (after a confirmation), new rule. Every change saves all
import React from 'react'
import { PlusIcon } from '@phosphor-icons/react'
import { toast } from 'sonner'

import type { DmsTag, DmsType } from '@/apps/dms/documents'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { type Column, DataTable } from '@/components/data-table'
import { RecordFormDialog } from '@/components/record-form'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { t, tx } from '@/i18n'
import { api, ApiError, errorMessage, invalidate, useApi } from '@/lib/api'
import type { FieldSpec } from '@/lib/form'
import { LoadError, RowActions, SettingsSection } from './settings-parts'
import {
  itemErrors,
  listOf,
  moved,
  parseJson,
  patternsOut,
  replaced,
  RULES_PATH,
  type RulesSettings,
  type TagRule,
  valueText,
  without,
} from './settings'

type Row = TagRule & { index: number }

const fieldsOf = (types: DmsType[], tags: DmsTag[]): FieldSpec[] => [
  { name: 'name', label: t('common.name'), required: true, wide: true },
  { name: 'path', label: t('settings.path'), type: 'tags', wide: true, placeholder: '*hetzner*' },
  { name: 'dir', label: t('settings.dir'), type: 'tags', wide: true, placeholder: '*/bank/*' },
  { name: 'type', label: t('documents.type'), type: 'select', options: types.map((x) => ({ value: x.key, label: x.name })) },
  { name: 'tags', label: t('document.tags'), type: 'tags', options: tags.map((x) => ({ value: x.tag, label: x.tag })) },
  { name: 'metadata', label: t('settings.metadata'), type: 'textarea', wide: true, rows: 4, code: true, placeholder: '{"vendor": "Hetzner"}' },
]

/** A rule as form values: the patterns as lists, the metadata as JSON text */
const formRecord = (r: TagRule) => ({
  name: r.name,
  path: listOf(r.path),
  dir: listOf(r.dir),
  type: r.type ?? '',
  tags: r.tags ?? [],
  metadata: Object.keys(r.metadata ?? {}).length ? JSON.stringify(r.metadata, null, 2) : '',
})

/** The rule of the form: the record's values with the changed ones (`payload`) */
function ruleOf(merged: Record<string, unknown>): TagRule {
  const rule: TagRule = {
    name: String(merged.name ?? '').trim(),
    path: patternsOut(merged.path as string[] | null),
    dir: patternsOut(merged.dir as string[] | null),
    type: (merged.type as string | null) || null,
    metadata: parseJson(merged.metadata, 'metadata', 'object') as Record<string, unknown>,
    tags: (merged.tags as string[] | null) ?? [],
  }
  if (!rule.path && !rule.dir) throw new ApiError(422, t('settings.needPattern'), { path: t('settings.needPattern') })
  return rule
}

/** Create (index null) or edit the rule at `index` */
function RuleDialog({
  open,
  onOpenChange,
  rules,
  index,
  types,
  tags,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  rules: TagRule[]
  index: number | null
  types: DmsType[]
  tags: DmsTag[]
}) {
  const fields = React.useMemo(() => fieldsOf(types, tags), [types, tags])
  const record = index === null ? null : formRecord(rules[index])
  return (
    <RecordFormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={index === null ? t('settings.newRule') : t('settings.editRule')}
      description={t('settings.ruleHelp')}
      fields={fields}
      record={record}
      submitLabel={index === null ? t('common.create') : t('common.save')}
      onSubmit={async (payload) => {
        const rule = ruleOf({ ...record, ...payload })
        try {
          await api<RulesSettings>(RULES_PATH, { method: 'PUT', body: { rules: replaced(rules, index, rule) } })
        } catch (err) {
          throw itemErrors(err, 'rules', index ?? rules.length)
        }
        invalidate()
        return rule
      }}
      onSaved={(rule) => {
        toast.success(t('settings.ruleSaved', { name: rule.name }))
        onOpenChange(false)
      }}
    />
  )
}

/** The patterns of a rule: `Path *hetzner*` */
function Patterns({ rule }: { rule: TagRule }) {
  const lines = [
    [t('settings.path'), listOf(rule.path)],
    [t('settings.dir'), listOf(rule.dir)],
  ] as const
  return (
    <div className='grid gap-0.5'>
      {lines.map(([label, patterns]) =>
        patterns.length ? (
          <div key={label} className='break-all'>
            <span className='text-muted-foreground'>{label}</span> <code className='text-xs'>{patterns.join(', ')}</code>
          </div>
        ) : null,
      )}
    </div>
  )
}

/** What a rule sets: the type, the metadata values, the tags */
function Sets({ rule, types }: { rule: TagRule; types: DmsType[] }) {
  const metadata = Object.entries(rule.metadata ?? {})
  return (
    <div className='flex flex-wrap items-center gap-1'>
      {rule.type && <span className='mr-1 font-medium'>{types.find((x) => x.key === rule.type)?.name ?? rule.type}</span>}
      {metadata.map(([key, v]) => (
        <span key={key} className='mr-1 text-muted-foreground'>
          {key} = <span className='text-foreground'>{valueText(v)}</span>
        </span>
      ))}
      {rule.tags?.map((tag) => (
        <Badge key={tag} variant='outline'>
          {tag}
        </Badge>
      ))}
    </div>
  )
}

// a stable empty list while loading
const NONE: never[] = []

export function TagRulesSection() {
  const settings = useApi<RulesSettings>(RULES_PATH)
  const types = useApi<DmsType[]>('/api/v1/types').data ?? NONE
  const tags = useApi<DmsTag[]>('/api/v1/tags').data ?? NONE
  const rules = settings.data?.rules
  // dialog: null = closed, 'new', or the index to edit
  const [edit, setEdit] = React.useState<number | 'new' | null>(null)
  const [remove, setRemove] = React.useState<number | null>(null)
  const [busy, setBusy] = React.useState(false)

  /** Save a changed list (order, a rule removed) */
  const save = async (next: TagRule[], message: string) => {
    setBusy(true)
    try {
      await api<RulesSettings>(RULES_PATH, { method: 'PUT', body: { rules: next } })
      toast.success(message)
      invalidate()
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const columns: Column<Row>[] = [
    { key: 'pos', header: '#', cell: (r) => r.index + 1, className: 'w-8 text-muted-foreground tabular-nums' },
    { key: 'name', header: t('common.name'), cell: (r) => <span className='font-medium'>{r.name}</span> },
    { key: 'matches', header: t('settings.matches'), cell: (r) => <Patterns rule={r} />, className: 'whitespace-normal' },
    { key: 'sets', header: t('settings.sets'), cell: (r) => <Sets rule={r} types={types} />, className: 'hidden whitespace-normal md:table-cell' },
    {
      key: 'actions',
      header: '',
      cell: (r) => (
        <RowActions
          index={r.index}
          count={rules?.length ?? 0}
          name={r.name}
          disabled={busy}
          onMove={(by) => void save(moved(rules ?? [], r.index, by), t('settings.orderSaved'))}
          onDelete={() => setRemove(r.index)}
        />
      ),
      className: 'w-28',
    },
  ]

  const removing = remove === null ? undefined : rules?.[remove]
  return (
    <SettingsSection
      title={t('settings.rules')}
      description={settings.data && tx('settings.rulesDescription', { file: <code className='text-xs break-all'>{settings.data.file}</code> })}
      actions={
        <Button disabled={!rules} onClick={() => setEdit('new')}>
          <PlusIcon data-icon='inline-start' />
          {t('settings.newRule')}
        </Button>
      }
    >
      {settings.error && !rules ? (
        <LoadError error={settings.error} onRetry={settings.reload} />
      ) : (
        <DataTable
          rows={rules?.map((r, index) => ({ ...r, index }))}
          columns={columns}
          rowKey={(r) => r.index}
          onRowClick={(r) => setEdit(r.index)}
          empty={t('settings.noRules')}
        />
      )}
      {rules && (
        <RuleDialog
          // a new key per rule: the form takes its values when it is created
          key={edit ?? 'closed'}
          open={edit !== null}
          onOpenChange={(open) => !open && setEdit(null)}
          rules={rules}
          index={edit === 'new' || edit === null ? null : edit}
          types={types}
          tags={tags}
        />
      )}
      <ConfirmDialog
        open={removing !== undefined}
        onOpenChange={(open) => !open && setRemove(null)}
        title={t('settings.deleteRuleTitle', { name: removing?.name ?? '' })}
        description={t('settings.deleteRuleText')}
        confirmLabel={t('common.delete')}
        destructive
        onConfirm={() => remove !== null && rules && void save(without(rules, remove), t('settings.ruleDeleted', { name: removing?.name ?? '' }))}
      />
    </SettingsSection>
  )
}
