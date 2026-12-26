// The DMS documents sharing their content (content hash) with others: a group per content, each document with its
// file type icon, title / name (opens the document page), folder, size, modification date and status. Selected
// documents can be deleted (documents-bulk); "Select copies" selects all but the first imported of each content
import React from 'react'
import { ArrowClockwiseIcon, ChecksIcon, WarningIcon } from '@phosphor-icons/react'

import { FileTypeIcon } from '@/components/file-type-icon'
import { PageHeader } from '@/components/page-header'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { t } from '@/i18n'
import { type ApiState, errorMessage } from '@/lib/api'
import { fmtDateTime, fmtSize } from '@/lib/format'
import { type DmsDuplicateGroup, folderOf, titleOf } from './documents'
import { BulkBar } from './documents-bulk'
import { StatusBadge } from './documents-view'

/** Number of groups and documents, and the space the extra copies take */
function summaryOf(groups: DmsDuplicateGroup[]) {
  const docs = groups.reduce((n, g) => n + g.documents.length, 0)
  const extra = groups.reduce((n, g) => n + (g.documents.length - 1) * (g.documents[0].size ?? 0), 0)
  return t('duplicates.summary', {
    documents: t('count.documents', { count: docs }),
    groups: t('duplicates.groups', { count: groups.length }),
    size: fmtSize(extra),
  })
}

type Selection = ReadonlySet<number>

/** The selection with the ids added (`on`) or removed */
const toggled = (selected: Selection, ids: number[], on: boolean) => {
  const next = new Set(selected)
  for (const id of ids) {
    if (on) next.add(id)
    else next.delete(id)
  }
  return next
}

/** All documents but the first imported of each content */
const copiesOf = (groups: DmsDuplicateGroup[]) =>
  new Set(
    groups.flatMap((g) =>
      [...g.documents]
        .sort((a, b) => a.created_at.localeCompare(b.created_at))
        .slice(1)
        .map((d) => d.id),
    ),
  )

type GroupProps = { group: DmsDuplicateGroup; selected: Selection; onSelectedChange: (selected: Selection) => void }

function Group({ group, selected, onSelectedChange }: GroupProps) {
  const first = group.documents[0]
  const ids = group.documents.map((d) => d.id)
  const n = ids.filter((id) => selected.has(id)).length
  return (
    <>
      <TableRow className='bg-muted/50 hover:bg-muted/50'>
        <TableCell className='w-8'>
          <Checkbox
            aria-label={t('duplicates.selectGroup')}
            checked={n === ids.length}
            indeterminate={n > 0 && n < ids.length}
            onCheckedChange={(on) => onSelectedChange(toggled(selected, ids, on))}
          />
        </TableCell>
        <TableCell colSpan={5} className='text-xs text-muted-foreground'>
          {t('duplicates.copies', { count: group.documents.length })}
          {first.size !== null && ` · ${fmtSize(first.size)}`} · SHA-256 <code>{group.content_hash.slice(0, 12)}…</code>
        </TableCell>
      </TableRow>
      {group.documents.map((d) => (
        <TableRow key={d.id} data-state={selected.has(d.id) ? 'selected' : undefined}>
          <TableCell className='w-8'>
            <Checkbox
              aria-label={t('duplicates.selectName', { name: d.name })}
              checked={selected.has(d.id)}
              onCheckedChange={(on) => onSelectedChange(toggled(selected, [d.id], on))}
            />
          </TableCell>
          <TableCell className='whitespace-normal'>
            <div className='flex items-start gap-2.5'>
              <FileTypeIcon name={d.name} />
              <div className='min-w-0 leading-tight'>
                <a href={`#/documents/${d.id}`} className='font-medium break-all hover:underline'>
                  {titleOf(d)}
                </a>
                {d.metadata?.title && <div className='text-muted-foreground break-all'>{d.name}</div>}
                <div className='text-muted-foreground break-all md:hidden'>{folderOf(d)}</div>
              </div>
            </div>
          </TableCell>
          <TableCell className='hidden whitespace-normal md:table-cell'>
            <span className='break-all'>{folderOf(d)}</span>
          </TableCell>
          <TableCell className='hidden text-right sm:table-cell'>{d.size === null ? '' : fmtSize(d.size)}</TableCell>
          <TableCell className='hidden lg:table-cell'>{fmtDateTime(d.mtime)}</TableCell>
          <TableCell>
            <StatusBadge doc={d} />
          </TableCell>
        </TableRow>
      ))}
    </>
  )
}

export function DuplicatesView({ groups: { data, error, reload } }: { groups: ApiState<DmsDuplicateGroup[]> }) {
  // selected ids; only those of the shown documents count (deleted ones are gone after the reload)
  const [selected, setSelected] = React.useState<Selection>(new Set())
  const selectedDocs = data?.flatMap((g) => g.documents.filter((d) => selected.has(d.id))) ?? []
  // contents of which every document is selected: deleting them leaves no copy
  const lost = data?.filter((g) => g.documents.every((d) => selected.has(d.id))).length ?? 0
  return (
    <>
      <PageHeader
        title={t('nav.duplicates')}
        description={data?.length ? summaryOf(data) : t('duplicates.description')}
        actions={
          data?.length ? (
            <Button variant='outline' onClick={() => setSelected(copiesOf(data))}>
              <ChecksIcon data-icon='inline-start' />
              {t('duplicates.selectCopies')}
            </Button>
          ) : undefined
        }
      />
      {selectedDocs.length > 0 && (
        <div className='grid gap-2'>
          <BulkBar docs={selectedDocs} onClear={() => setSelected(new Set())} />
          {lost > 0 && (
            <p className='flex items-center gap-2 text-sm text-destructive'>
              <WarningIcon className='shrink-0' />
              {t('duplicates.lost', { groups: t('duplicates.groups', { count: lost }) })}
            </p>
          )}
        </div>
      )}
      {error && !data ? (
        <div className='flex flex-wrap items-center gap-2 border border-dashed p-3 text-sm'>
          <span className='text-destructive'>{errorMessage(error)}</span>
          <Button variant='outline' size='sm' className='ml-auto' onClick={reload}>
            <ArrowClockwiseIcon data-icon='inline-start' />
            {t('common.retry')}
          </Button>
        </div>
      ) : !data ? (
        <div className='grid gap-2'>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className='h-12' />
          ))}
        </div>
      ) : data.length === 0 ? (
        <p className='border border-dashed p-3 text-sm text-muted-foreground'>{t('duplicates.none')}</p>
      ) : (
        <div className='border'>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className='w-8'>
                  <span className='sr-only'>{t('duplicates.selection')}</span>
                </TableHead>
                <TableHead>{t('common.name')}</TableHead>
                <TableHead className='hidden md:table-cell'>{t('common.folder')}</TableHead>
                <TableHead className='hidden text-right sm:table-cell'>{t('common.size')}</TableHead>
                <TableHead className='hidden lg:table-cell'>{t('common.modified')}</TableHead>
                <TableHead>{t('common.status')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.map((g) => (
                <Group key={g.content_hash} group={g} selected={selected} onSelectedChange={setSelected} />
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </>
  )
}
