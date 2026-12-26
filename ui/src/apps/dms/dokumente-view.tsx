// The list of the DMS documents: thumbnail, file type icon, title / name (opens the document page), type and tags, folder, pages, size,
// date, review status; the documents of a view (gaja.views, ?ansicht=) under its name;
// while searching the best text hits first, each with its snippet; selected rows get bulk actions (dokumente-bulk);
// "Ordner importieren" indexes the configured folders (ingest-panel)
import React from 'react'
import { ArrowClockwiseIcon, DownloadSimpleIcon } from '@phosphor-icons/react'

import { type Column, DataTable, DataTableToolbar, FilterSelect } from '@/components/data-table'
import { FileTypeIcon } from '@/components/file-type-icon'
import { PageHeader } from '@/components/page-header'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { errorMessage } from '@/lib/api'
import { count, fmtDateTime, fmtSize } from '@/lib/format'
import { DOCUMENT_STATUSES, labelOf, optionsOf, REVIEW_STATUSES } from '@/lib/labels'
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
import { BulkBar } from './dokumente-bulk'
import { IngestButton, IngestProgress } from './ingest-panel'
import { useIngest } from './use-ingest'

/** The view (key), type (key), tag and review status filters, '' = all; the search scope: '' = file path only, 'inhalt' = content and path */
export type DocumentFilter = { typ: string; tag: string; bearbeitung: string; suche: string; ansicht: string }

const SEARCH_SCOPES = [{ value: 'inhalt', label: 'Inhalt & Pfad' }]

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
  return <Badge variant={doc.review === 'done' ? 'default' : doc.review === 'checked' ? 'secondary' : 'outline'}>{labelOf(REVIEW_STATUSES, doc.review)}</Badge>
}

export function StatusBadge({ doc }: { doc: DmsDocument }) {
  const badge = (
    <Badge variant={doc.status === 'error' ? 'destructive' : doc.status === 'ok' ? 'secondary' : 'outline'}>
      {labelOf(DOCUMENT_STATUSES, doc.status)}
    </Badge>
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
    header: 'Name',
    cell: (d) => (
      <div className='flex items-start gap-2.5'>
        <FileTypeIcon name={d.name} className='h-6' />
        <div className='min-w-0 leading-tight'>
          <a href={`#/dokumente/${d.id}`} title={titleOf(d)} className='block max-w-sm truncate font-medium hover:underline'>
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
    header: 'Typ',
    cell: (d) => (
      <div className='flex flex-wrap items-center gap-1'>
        {d.type && <span className='mr-1'>{typeOf(d, types)?.name ?? d.type}</span>}
        {d.tags.map((t) => (
          <Badge
            key={t}
            variant={t === tag ? 'secondary' : 'outline'}
            className='cursor-pointer hover:bg-muted'
            render={
              <button
                type='button'
                title={t === tag ? 'Filter entfernen' : `Nach „${t}“ filtern`}
                aria-pressed={t === tag}
                onClick={() => onTag(t === tag ? '' : t)}
              />
            }
          >
            {t}
          </Badge>
        ))}
      </div>
    ),
    sort: (d) => (d.type ? (typeOf(d, types)?.name ?? d.type) : null),
    className: 'hidden whitespace-normal lg:table-cell',
  },
  { key: 'folder', header: 'Ordner', cell: (d) => <span className='break-all'>{folderOf(d)}</span>, sort: (d) => d.dir, className: 'hidden whitespace-normal md:table-cell' },
  { key: 'pages', header: 'Seiten', cell: (d) => d.page_count?.toLocaleString('de-AT'), sort: (d) => d.page_count, align: 'right', className: 'hidden sm:table-cell' },
  { key: 'size', header: 'Größe', cell: (d) => (d.size === null ? '' : fmtSize(d.size)), sort: (d) => d.size, align: 'right', className: 'hidden sm:table-cell' },
  { key: 'mtime', header: 'Geändert', cell: (d) => fmtDateTime(d.mtime), sort: (d) => d.mtime, className: 'hidden lg:table-cell' },
  { key: 'review', header: 'Bearbeitung', cell: (d) => <ReviewBadge doc={d} />, sort: (d) => Object.keys(REVIEW_STATUSES).indexOf(d.review) },
  {
    key: 'download',
    header: '',
    cell: (d) => (
      <Button variant='ghost' size='icon-sm' nativeButton={false} aria-label={`${d.name} herunterladen`} render={<a href={documentUrl(d, true)} />}>
        <DownloadSimpleIcon />
      </Button>
    ),
    className: 'w-10',
  },
]

export function DokumenteView({ query, onQueryChange, filter, onFilterChange, rows, types, tags, views, total, error, onRetry }: Props) {
  const columns = React.useMemo(() => columnsOf(types, filter.tag, (tag) => onFilterChange({ tag })), [types, filter.tag, onFilterChange])
  const searching = Boolean(query.q || query.art || filter.typ || filter.tag || filter.bearbeitung || filter.ansicht)
  const typeOptions = [{ value: NO_TYPE, label: 'Ohne Typ' }, ...(types ?? []).map((t) => ({ value: t.key, label: t.name }))]
  const tagOptions = (tags ?? []).map((t) => ({ value: t.tag, label: `${t.tag} (${t.count})` }))
  const viewOptions = (views ?? []).map((v) => ({ value: v.key, label: v.name }))
  const view = views?.find((v) => v.key === filter.ansicht)
  // selected ids; only those of the shown rows count (a filter may hide some)
  const [selected, setSelected] = React.useState<ReadonlySet<string | number>>(new Set())
  const selectedDocs = rows?.filter((d) => selected.has(d.id)) ?? []
  const ingest = useIngest()
  return (
    <>
      <PageHeader
        title={view?.name ?? 'Dokumente'}
        description={view ? (view.description ?? 'Ansicht der Dokumente') : 'PDF- und Office-Dokumente aus dem DMS.'}
        actions={<IngestButton ingest={ingest} />}
      />
      <div className='space-y-3'>
        <IngestProgress ingest={ingest} />
        <DataTableToolbar
          search={query.q}
          onSearchChange={(q) => onQueryChange({ q })}
          placeholder={filter.suche === 'inhalt' ? 'Inhalt, Dateiname, Ordner …' : 'Dateiname, Ordner …'}
          count={total === undefined ? undefined : count(total, 'Dokument', 'Dokumente')}
        >
          {(viewOptions.length > 0 || filter.ansicht) && (
            <FilterSelect label='Ansicht' all='Alle Dokumente' options={viewOptions} value={filter.ansicht} onChange={(ansicht) => onFilterChange({ ansicht })} />
          )}
          <FilterSelect label='Suchbereich' all='Nur Dateipfad' options={SEARCH_SCOPES} value={filter.suche} onChange={(suche) => onFilterChange({ suche })} />
          <FilterSelect
            label='Bearbeitung'
            all='Alle Bearbeitungsstände'
            options={optionsOf(REVIEW_STATUSES)}
            value={filter.bearbeitung}
            onChange={(bearbeitung) => onFilterChange({ bearbeitung })}
          />
          <FilterSelect label='Importstatus' all='Alle Importstatus' options={optionsOf(DOCUMENT_STATUSES)} value={query.art} onChange={(art) => onQueryChange({ art })} />
          <FilterSelect label='Dokumenttyp' all='Alle Typen' options={typeOptions} value={filter.typ} onChange={(typ) => onFilterChange({ typ })} />
          {(tagOptions.length > 0 || filter.tag) && (
            <FilterSelect label='Schlagwort' all='Alle Schlagwörter' options={tagOptions} value={filter.tag} onChange={(tag) => onFilterChange({ tag })} />
          )}
        </DataTableToolbar>
        {selectedDocs.length > 0 && <BulkBar docs={selectedDocs} types={types ?? []} tags={tags ?? []} onClear={() => setSelected(new Set())} />}
        {error && !rows ? (
          <div className='flex flex-wrap items-center gap-2 border border-dashed p-3 text-sm'>
            <span className='text-destructive'>{errorMessage(error)}</span>
            <Button variant='outline' size='sm' className='ml-auto' onClick={onRetry}>
              <ArrowClockwiseIcon data-icon='inline-start' />
              Erneut versuchen
            </Button>
          </div>
        ) : (
          <DataTable
            rows={rows}
            columns={columns}
            rowKey={(d) => d.id}
            rowHref={(d) => `/dokumente/${d.id}`}
            selected={selected}
            onSelectedChange={setSelected}
            empty={searching ? 'Nichts gefunden – Suche oder Filter ändern.' : 'Noch keine Dokumente – mit „Ordner importieren“ oder `gaja-ingest <ordner>` importieren.'}
          />
        )}
      </div>
    </>
  )
}
