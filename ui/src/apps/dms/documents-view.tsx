// The list of the DMS documents: thumbnail, file type icon, title / name (opens the document page), type and tags, folder, pages, size,
// date, review status; the documents of a view (gaja.views, ?view=) under its name;
// while searching the best text hits first, each with its snippet; selected rows get bulk actions (documents-bulk);
// "Import folders" indexes the configured folders (ingest-panel)
import React from 'react'
import { ArrowClockwiseIcon, DownloadSimpleIcon, SidebarSimpleIcon } from '@phosphor-icons/react'

import { type Column, DataTable, DataTableToolbar, FilterSelect } from '@/components/data-table'
import { FileTypeIcon } from '@/components/file-type-icon'
import { PageHeader } from '@/components/page-header'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { t } from '@/i18n'
import { errorMessage } from '@/lib/api'
import { fmtDateTime, fmtNumber, fmtSize } from '@/lib/format'
import { documentStatuses, labelOf, optionsOf, REVIEW_STATUS_VALUES, reviewStatuses } from '@/lib/labels'
import { load, save } from '@/lib/storage'
import type { ListQuery } from '@/lib/list-query'
import {
  type DmsDocument,
  type DmsRow,
  type DmsTag,
  type DmsType,
  type DmsView,
  documentUrl,
  folderOf,
  METHOD_LABELS,
  NO_TYPE,
  snippetParts,
  thumbnailUrl,
  titleOf,
  typeOf,
} from './documents'
import { BulkBar } from './documents-bulk'
import { FolderPane } from './folder-pane'
import type { DmsFolder } from './folder-tree'
import { IngestButton, IngestProgress } from './ingest-panel'
import { useIngest } from './use-ingest'

/** The view (key), folder (with its subfolders), type (key), tag and review status filters, '' = all; the search scope: '' = file path only, 'content' = content and path */
export type DocumentFilter = { type: string; tag: string; review: string; scope: string; view: string; dir: string }

type Props = {
  query: ListQuery
  onQueryChange: (patch: Partial<ListQuery>) => void
  filter: DocumentFilter
  onFilterChange: (patch: Partial<DocumentFilter>) => void
  /** undefined while loading */
  rows: DmsRow[] | undefined
  /** the document types, for their names */
  types: DmsType[] | undefined
  /** the tags in use, for the tag filter */
  tags: DmsTag[] | undefined
  /** the views, for the view filter and the title */
  views: DmsView[] | undefined
  /** the folders with documents, for the folder tree */
  folders: DmsFolder[] | undefined
  total: number | undefined
  error: unknown
  onRetry: () => void
}

/** The text around a search hit, matched words highlighted */
function Snippet({ hit }: { hit: NonNullable<DmsRow['hit']> }) {
  return (
    <p className='mt-1 line-clamp-2 max-w-2xl text-xs text-muted-foreground'>
      <span className='mr-1.5 text-[10px] tracking-wide uppercase'>{METHOD_LABELS[hit.method]}</span>
      {snippetParts(hit.snippet).map((part, i) =>
        part.mark ? (
          <mark key={i} className='bg-primary/20 text-foreground'>
            {part.text}
          </mark>
        ) : (
          <React.Fragment key={i}>{part.text}</React.Fragment>
        ),
      )}
    </p>
  )
}

/** First-page thumbnail; the file type icon if there is none (the request fails) */
function Thumbnail({ doc }: { doc: DmsDocument }) {
  const [failed, setFailed] = React.useState(false)
  return (
    <div className='flex h-14 w-10 shrink-0 items-center justify-center overflow-hidden border bg-muted'>
      {!failed ? (
        <img src={thumbnailUrl(doc)} alt='' loading='lazy' className='size-full object-cover object-top' onError={() => setFailed(true)} />
      ) : (
        <FileTypeIcon name={doc.name} className='h-7' />
      )}
    </div>
  )
}

/** The review status: new outlined (still to do), checked secondary, done default */
export function ReviewBadge({ doc }: { doc: DmsDocument }) {
  return <Badge variant={doc.review === 'done' ? 'default' : doc.review === 'checked' ? 'secondary' : 'outline'}>{labelOf(reviewStatuses(), doc.review)}</Badge>
}

export function StatusBadge({ doc }: { doc: DmsDocument }) {
  const badge = (
    <Badge variant={doc.status === 'error' ? 'destructive' : doc.status === 'ok' ? 'secondary' : 'outline'}>{labelOf(documentStatuses(), doc.status)}</Badge>
  )
  if (!doc.error) return badge
  return (
    <Tooltip>
      <TooltipTrigger render={<span />}>{badge}</TooltipTrigger>
      <TooltipContent className='max-w-sm whitespace-pre-wrap'>{doc.error}</TooltipContent>
    </Tooltip>
  )
}

/** `tag`: the filtered tag; a click on a tag filters by it, on the filtered one removes the filter */
const columnsOf = (types: DmsType[] | undefined, tag: string, onTag: (tag: string) => void): Column<DmsRow>[] => [
  { key: 'thumb', header: '', cell: (d) => <Thumbnail doc={d} />, className: 'w-14' },
  {
    key: 'name',
    header: t('common.name'),
    cell: (d) => (
      <div className='flex items-start gap-2.5'>
        <FileTypeIcon name={d.name} className='h-6' />
        <div className='min-w-0 leading-tight'>
          <a href={`#/documents/${d.id}`} title={titleOf(d)} className='block max-w-sm truncate font-medium hover:underline'>
            {titleOf(d)}
          </a>
          {d.metadata?.title && (
            <div title={d.name} className='max-w-sm truncate text-muted-foreground'>
              {d.name}
            </div>
          )}
          <div className='text-muted-foreground break-all md:hidden'>{folderOf(d)}</div>
          {d.hit && <Snippet hit={d.hit} />}
        </div>
      </div>
    ),
    sort: (d) => titleOf(d),
    className: 'whitespace-normal',
  },
  {
    key: 'type',
    header: t('common.type'),
    cell: (d) => (
      <div className='flex flex-wrap items-center gap-1'>
        {d.type && <span className='mr-1'>{typeOf(d, types)?.name ?? d.type}</span>}
        {d.tags.map((tg) => (
          <Badge
            key={tg}
            variant={tg === tag ? 'secondary' : 'outline'}
            className='cursor-pointer hover:bg-muted'
            render={
              <button
                type='button'
                title={tg === tag ? t('documents.removeFilter') : t('documents.filterTag', { tag: tg })}
                aria-pressed={tg === tag}
                onClick={() => onTag(tg === tag ? '' : tg)}
              />
            }
          >
            {tg}
          </Badge>
        ))}
      </div>
    ),
    sort: (d) => (d.type ? (typeOf(d, types)?.name ?? d.type) : null),
    className: 'hidden whitespace-normal lg:table-cell',
  },
  {
    key: 'folder',
    header: t('common.folder'),
    cell: (d) => <span className='break-all'>{folderOf(d)}</span>,
    sort: (d) => d.dir,
    className: 'hidden whitespace-normal md:table-cell',
  },
  {
    key: 'pages',
    header: t('common.pages'),
    cell: (d) => (d.page_count === null ? '' : fmtNumber(d.page_count)),
    sort: (d) => d.page_count,
    align: 'right',
    className: 'hidden sm:table-cell',
  },
  {
    key: 'size',
    header: t('common.size'),
    cell: (d) => (d.size === null ? '' : fmtSize(d.size)),
    sort: (d) => d.size,
    align: 'right',
    className: 'hidden sm:table-cell',
  },
  { key: 'mtime', header: t('common.modified'), cell: (d) => fmtDateTime(d.mtime), sort: (d) => d.mtime, className: 'hidden lg:table-cell' },
  { key: 'review', header: t('documents.review'), cell: (d) => <ReviewBadge doc={d} />, sort: (d) => REVIEW_STATUS_VALUES.indexOf(d.review) },
  {
    key: 'download',
    header: '',
    cell: (d) => (
      <Button
        variant='ghost'
        size='icon-sm'
        nativeButton={false}
        aria-label={t('documents.downloadName', { name: d.name })}
        render={<a href={documentUrl(d, true)} />}
      >
        <DownloadSimpleIcon />
      </Button>
    ),
    className: 'w-10',
  },
]

export function DocumentsView({ query, onQueryChange, filter, onFilterChange, rows, types, tags, views, folders, total, error, onRetry }: Props) {
  const columns = React.useMemo(() => columnsOf(types, filter.tag, (tag) => onFilterChange({ tag })), [types, filter.tag, onFilterChange])
  const searching = Boolean(query.q || query.filter || filter.type || filter.tag || filter.review || filter.view || filter.dir)
  const typeOptions = [{ value: NO_TYPE, label: t('common.noType') }, ...(types ?? []).map((t) => ({ value: t.key, label: t.name }))]
  const tagOptions = (tags ?? []).map((t) => ({ value: t.tag, label: `${t.tag} (${t.count})` }))
  const viewOptions = (views ?? []).map((v) => ({ value: v.key, label: v.name }))
  const view = views?.find((v) => v.key === filter.view)
  // selected ids; only those of the shown rows count (a filter may hide some)
  const [selected, setSelected] = React.useState<ReadonlySet<string | number>>(new Set())
  const selectedDocs = rows?.filter((d) => selected.has(d.id)) ?? []
  const ingest = useIngest()
  // the folder tree (from md up), shown unless hidden; kept in localStorage
  const [showFolders, setShowFolders] = React.useState(() => load('documents.folders') !== 'hidden')
  const toggleFolders = () => {
    save('documents.folders', showFolders ? 'hidden' : 'shown')
    setShowFolders(!showFolders)
  }
  return (
    <>
      <PageHeader
        title={view?.name ?? t('nav.documents')}
        description={view ? (view.description ?? t('documents.viewDescription')) : t('documents.description')}
        actions={<IngestButton ingest={ingest} />}
      />
      <div className='flex items-start gap-4'>
        {showFolders && (
          <FolderPane
            folders={folders}
            value={filter.dir}
            onChange={(dir) => onFilterChange({ dir })}
            className='sticky top-16 hidden max-h-[calc(100svh-5rem)] w-64 shrink-0 flex-col md:flex'
          />
        )}
        <div className='min-w-0 flex-1 space-y-3'>
          <IngestProgress ingest={ingest} />
          <DataTableToolbar
            search={query.q}
            onSearchChange={(q) => onQueryChange({ q })}
            placeholder={filter.scope === 'content' ? t('documents.searchContent') : t('documents.searchPath')}
            count={total === undefined ? undefined : t('count.documents', { count: total })}
          >
            <Button
              variant='outline'
              size='icon-sm'
              className='hidden md:inline-flex'
              aria-pressed={showFolders}
              aria-label={showFolders ? t('documents.hideFolders') : t('documents.showFolders')}
              title={showFolders ? t('documents.hideFolders') : t('documents.showFolders')}
              onClick={toggleFolders}
            >
              <SidebarSimpleIcon />
            </Button>
            {(viewOptions.length > 0 || filter.view) && (
              <FilterSelect
                label={t('documents.view')}
                all={t('documents.allDocuments')}
                options={viewOptions}
                value={filter.view}
                onChange={(view) => onFilterChange({ view })}
              />
            )}
            <FilterSelect
              label={t('documents.scope')}
              all={t('documents.scopePath')}
              options={[{ value: 'content', label: t('documents.scopeContent') }]}
              value={filter.scope}
              onChange={(scope) => onFilterChange({ scope })}
            />
            <FilterSelect
              label={t('documents.review')}
              all={t('documents.allReview')}
              options={optionsOf(reviewStatuses())}
              value={filter.review}
              onChange={(review) => onFilterChange({ review })}
            />
            <FilterSelect
              label={t('documents.importStatus')}
              all={t('documents.allImportStatus')}
              options={optionsOf(documentStatuses())}
              value={query.filter}
              onChange={(status) => onQueryChange({ filter: status })}
            />
            <FilterSelect
              label={t('documents.type')}
              all={t('documents.allTypes')}
              options={typeOptions}
              value={filter.type}
              onChange={(type) => onFilterChange({ type })}
            />
            {(tagOptions.length > 0 || filter.tag) && (
              <FilterSelect
                label={t('documents.tag')}
                all={t('documents.allTags')}
                options={tagOptions}
                value={filter.tag}
                onChange={(tag) => onFilterChange({ tag })}
              />
            )}
          </DataTableToolbar>
          {selectedDocs.length > 0 && <BulkBar docs={selectedDocs} types={types ?? []} tags={tags ?? []} onClear={() => setSelected(new Set())} />}
          {error && !rows ? (
            <div className='flex flex-wrap items-center gap-2 border border-dashed p-3 text-sm'>
              <span className='text-destructive'>{errorMessage(error)}</span>
              <Button variant='outline' size='sm' className='ml-auto' onClick={onRetry}>
                <ArrowClockwiseIcon data-icon='inline-start' />
                {t('common.retry')}
              </Button>
            </div>
          ) : (
            <DataTable
              rows={rows}
              columns={columns}
              rowKey={(d) => d.id}
              rowHref={(d) => `/documents/${d.id}`}
              selected={selected}
              onSelectedChange={setSelected}
              empty={searching ? t('documents.nothingFound') : t('documents.empty')}
            />
          )}
        </div>
      </div>
    </>
  )
}
