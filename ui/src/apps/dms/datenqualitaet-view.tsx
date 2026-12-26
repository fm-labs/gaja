// The data quality of the DMS (gaja.dmsstats): summary tiles, the file check (missing / changed files, files without
// a document), documents by status and type, and per type how complete the metadata is (expandable to the
// properties). The stats are the last saved ones; "Neu berechnen" recomputes them, "Prüfsummen prüfen" also reads
// every file to compare its content hash
import React from 'react'
import { ArrowClockwiseIcon, CaretDownIcon, CaretRightIcon, FingerprintIcon } from '@phosphor-icons/react'
import { toast } from 'sonner'

import { FilterSelect } from '@/components/data-table'
import { PageHeader } from '@/components/page-header'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { api, type ApiState, errorMessage } from '@/lib/api'
import { count, fmtDateTime, fmtSize } from '@/lib/format'
import { DOCUMENT_STATUSES, labelOf, optionsOf, REVIEW_STATUSES } from '@/lib/labels'
import { type DmsStats, type DmsTypeQuality, FILE_PROBLEMS, fileErrorsOf, isFileError, pct, progressOf } from './stats'

// file problems shown in the table; the rest is counted
const SHOWN_PROBLEMS = 100

function Tile({ title, value, children }: { title: string; value: React.ReactNode; children?: React.ReactNode }) {
  return (
    <Card size='sm'>
      <CardHeader>
        <CardDescription>{title}</CardDescription>
        <CardTitle className='text-2xl tabular-nums'>{value}</CardTitle>
      </CardHeader>
      {children && <CardContent className='grid gap-2 text-xs text-muted-foreground'>{children}</CardContent>}
    </Card>
  )
}

function Tiles({ stats }: { stats: DmsStats }) {
  const { files, metadata: m } = stats
  const errors = fileErrorsOf(files)
  return (
    <div className='grid gap-4 sm:grid-cols-2 lg:grid-cols-4'>
      <Tile title='Dokumente' value={stats.documents.toLocaleString('de-AT')}>
        {fmtSize(stats.size)}
      </Tile>
      <Tile title='Dateien in Ordnung' value={`${files.ok.toLocaleString('de-AT')} / ${files.checked.toLocaleString('de-AT')}`}>
        <span className={errors ? 'text-destructive' : undefined}>
          {errors ? `${count(errors, 'Datei fehlt oder ist', 'Dateien fehlen oder sind')} geändert` : 'Keine fehlenden oder geänderten Dateien'}
        </span>
      </Tile>
      <Tile title='Pflichtfelder ausgefüllt' value={pct(m.required_rate)}>
        <Progress value={progressOf(m.required_rate)} aria-label='Pflichtfelder ausgefüllt' />
        <span>alle Felder: {pct(m.fill_rate)}</span>
      </Tile>
      <Tile title='Vollständig' value={`${m.complete.toLocaleString('de-AT')} / ${m.typed.toLocaleString('de-AT')}`}>
        <span>{count(m.untyped, 'Dokument', 'Dokumente')} ohne Typ</span>
      </Tile>
    </div>
  )
}

function Files({ stats }: { stats: DmsStats }) {
  const { files } = stats
  const clean = files.problems.length === 0
  return (
    <Card>
      <CardHeader>
        <CardTitle>Dateien</CardTitle>
        <CardDescription>
          Indexierte Dateien: am Pfad vorhanden, gleiche Größe
          {files.hashes_verified ? ', gleiche Prüfsumme (SHA-256)' : ' (Prüfsummen nicht geprüft; „Prüfsummen prüfen“ liest jede Datei)'}.
          Ohne Text: {stats.without_text.toLocaleString('de-AT')} · ohne Vorschaubild: {stats.without_thumbnail.toLocaleString('de-AT')}
        </CardDescription>
      </CardHeader>
      <CardContent className='grid gap-4'>
        {clean ? (
          <p className='text-sm text-muted-foreground'>Alle {count(files.checked, 'Datei', 'Dateien')} vorhanden und unverändert.</p>
        ) : (
          files.problems.length > 0 && (
            <div className='border'>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Dokument</TableHead>
                    <TableHead>Problem</TableHead>
                    <TableHead className='hidden md:table-cell'>Details</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {files.problems.slice(0, SHOWN_PROBLEMS).map((p) => (
                    <TableRow key={`${p.id}:${p.problem}`}>
                      <TableCell className='whitespace-normal'>
                        <a href={`#/dokumente/${p.id}`} className='break-all hover:underline'>
                          {p.path}
                        </a>
                      </TableCell>
                      <TableCell>
                        <Badge variant={isFileError(p.problem) ? 'destructive' : 'secondary'}>{FILE_PROBLEMS[p.problem]}</Badge>
                      </TableCell>
                      <TableCell className='hidden text-xs break-all whitespace-normal text-muted-foreground md:table-cell'>{p.detail}</TableCell>
                    </TableRow>
                  ))}
                  {files.problems.length > SHOWN_PROBLEMS && (
                    <TableRow>
                      <TableCell colSpan={3} className='text-muted-foreground'>
                        … und {files.problems.length - SHOWN_PROBLEMS} weitere (alle mit <code>uv run gaja-stats</code>)
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </div>
          )
        )}
      </CardContent>
    </Card>
  )
}

/** Counts by a status, each linked to the document list filtered by it (`param`) */
function StatusCounts({ title, counts, labels, param }: { title: string; counts: Record<string, number>; labels: Record<string, string>; param: string }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent>
        <Table>
          <TableBody>
            {Object.entries(counts).map(([status, n]) => (
              <TableRow key={status}>
                <TableCell>
                  <a href={`#/dokumente?${param}=${status}`} className='hover:underline'>
                    {labelOf(labels, status)}
                  </a>
                </TableCell>
                <TableCell className='text-right tabular-nums'>{n.toLocaleString('de-AT')}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  )
}

function Counts({ stats }: { stats: DmsStats }) {
  return (
    <div className='grid items-start gap-4 lg:grid-cols-2'>
      <div className='grid gap-4'>
        <StatusCounts title='Nach Bearbeitung' counts={stats.by_review} labels={REVIEW_STATUSES} param='bearbeitung' />
        <StatusCounts title='Nach Importstatus' counts={stats.by_status} labels={DOCUMENT_STATUSES} param='status' />
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Nach Typ</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableBody>
              {stats.by_type.map((t) => (
                <TableRow key={t.type ?? ''} className={t.count ? undefined : 'text-muted-foreground'}>
                  <TableCell>
                    {t.type ? (
                      <a href={`#/dokumente?typ=${encodeURIComponent(t.type)}`} className='hover:underline'>
                        {t.name}
                      </a>
                    ) : (
                      <span className='italic'>Ohne Typ</span>
                    )}
                  </TableCell>
                  <TableCell className='text-right tabular-nums'>{t.count.toLocaleString('de-AT')}</TableCell>
                  <TableCell className='w-24 text-right text-muted-foreground tabular-nums'>{t.count ? fmtSize(t.size) : ''}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  )
}

function Rate({ rate, label }: { rate: number | null; label: string }) {
  return (
    <div className='flex items-center justify-end gap-2'>
      <Progress value={progressOf(rate)} aria-label={label} className='hidden w-16 sm:flex' />
      <span className='w-10 text-right tabular-nums'>{pct(rate)}</span>
    </div>
  )
}

function Properties({ quality: q }: { quality: DmsTypeQuality }) {
  const unknown = Object.entries(q.unknown)
  return (
    <div className='grid gap-3 py-1'>
      {q.by_property.length === 0 ? (
        <p className='text-muted-foreground'>Das Schema hat keine Eigenschaften.</p>
      ) : (
        <div className='grid gap-x-8 gap-y-1.5 sm:grid-cols-2'>
          {q.by_property.map((p) => (
            <div key={p.key} className='flex items-center gap-3'>
              <span className='flex min-w-0 flex-1 gap-1' title={p.key}>
                <span className='truncate'>{p.title}</span>
                {p.required && <span className='text-destructive'>*</span>}
              </span>
              <Progress value={q.documents ? Math.round((p.filled / q.documents) * 100) : 0} aria-label={p.title} className='w-24' />
              <span className='w-14 text-right text-muted-foreground tabular-nums'>
                {p.filled}/{q.documents}
              </span>
            </div>
          ))}
        </div>
      )}
      {unknown.length > 0 && (
        <p className='text-muted-foreground'>
          Nicht im Schema: {unknown.map(([key, n]) => `${key} (${n})`).join(', ')}
        </p>
      )}
    </div>
  )
}

/** The metadata quality of all documents, or of those of one review status (the select) */
function Metadata({ stats }: { stats: DmsStats }) {
  const [review, setReview] = React.useState('')
  const m = (review && stats.metadata_by_review[review]) || stats.metadata
  const [open, setOpen] = React.useState<ReadonlySet<string>>(new Set())
  const toggle = (key: string) =>
    setOpen((prev) => {
      const next = new Set(prev)
      if (!next.delete(key)) next.add(key)
      return next
    })
  return (
    <Card>
      <CardHeader>
        <CardTitle>Metadaten</CardTitle>
        <CardAction>
          <FilterSelect label='Bearbeitung' all='Alle Bearbeitungsstände' options={optionsOf(REVIEW_STATUSES)} value={review} onChange={setReview} />
        </CardAction>
        <CardDescription>
          Ausgefüllte Eigenschaften je Dokumenttyp, gemessen an seinem Schema. Von {count(m.documents, 'Dokument', 'Dokumenten')} haben einen Titel:{' '}
          {m.base_fields.title ?? 0}, ein Datum: {m.base_fields.date ?? 0}, Notizen: {m.base_fields.notes ?? 0}, Tags: {m.tagged}.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {m.by_type.length === 0 ? (
          <p className='text-sm text-muted-foreground'>
            {review ? `Kein Dokument im Bearbeitungsstand „${labelOf(REVIEW_STATUSES, review)}“ hat einen Typ.` : 'Noch kein Dokument hat einen Typ.'}
          </p>
        ) : (
          <div className='border'>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Typ</TableHead>
                  <TableHead className='text-right'>Dokumente</TableHead>
                  <TableHead className='text-right'>Pflichtfelder</TableHead>
                  <TableHead className='hidden text-right md:table-cell'>Alle Felder</TableHead>
                  <TableHead className='hidden text-right sm:table-cell'>Vollständig</TableHead>
                  <TableHead className='hidden text-right sm:table-cell'>Ungültig</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {m.by_type.map((q) => {
                  const isOpen = open.has(q.type)
                  return (
                    <React.Fragment key={q.type}>
                      <TableRow className='cursor-pointer' onClick={() => toggle(q.type)}>
                        <TableCell>
                          <button type='button' aria-expanded={isOpen} className='flex items-center gap-1.5 font-medium'>
                            {isOpen ? <CaretDownIcon /> : <CaretRightIcon />}
                            {q.name}
                          </button>
                        </TableCell>
                        <TableCell className='text-right tabular-nums'>{q.documents}</TableCell>
                        <TableCell>
                          <Rate rate={q.required_rate} label={`${q.name}: Pflichtfelder`} />
                        </TableCell>
                        <TableCell className='hidden md:table-cell'>
                          <Rate rate={q.fill_rate} label={`${q.name}: alle Felder`} />
                        </TableCell>
                        <TableCell className='hidden text-right tabular-nums sm:table-cell'>{q.complete}</TableCell>
                        <TableCell className={`hidden text-right tabular-nums sm:table-cell ${q.invalid ? 'text-destructive' : ''}`}>{q.invalid}</TableCell>
                      </TableRow>
                      {isOpen && (
                        <TableRow className='hover:bg-transparent'>
                          <TableCell colSpan={6} className='whitespace-normal'>
                            <Properties quality={q} />
                          </TableCell>
                        </TableRow>
                      )}
                    </React.Fragment>
                  )
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

export function DatenqualitaetView({ stats: { data, error, reload } }: { stats: ApiState<DmsStats> }) {
  // the running recomputation: without / with the content hashes
  const [busy, setBusy] = React.useState<'quick' | 'hashes' | null>(null)
  const recompute = async (hashes: boolean) => {
    setBusy(hashes ? 'hashes' : 'quick')
    try {
      await api<DmsStats>(`/api/v1/stats${hashes ? '?verify_hashes=true' : ''}`, { method: 'POST' })
      toast.success('Statistik neu berechnet.')
      reload()
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }
  return (
    <>
      <PageHeader
        title='Datenqualität'
        description={
          data
            ? `Stand ${fmtDateTime(data.generated_at)}${data.files.hashes_verified ? ', mit Prüfsummen' : ', ohne Prüfsummen'}.`
            : 'Vollständigkeit der Dateien und Metadaten.'
        }
        actions={
          <>
            <Button variant='outline' disabled={busy !== null} onClick={() => recompute(true)}>
              {busy === 'hashes' ? <Spinner data-icon='inline-start' /> : <FingerprintIcon data-icon='inline-start' />}
              Prüfsummen prüfen
            </Button>
            <Button disabled={busy !== null} onClick={() => recompute(false)}>
              {busy === 'quick' ? <Spinner data-icon='inline-start' /> : <ArrowClockwiseIcon data-icon='inline-start' />}
              Neu berechnen
            </Button>
          </>
        }
      />
      {error && !data ? (
        <div className='flex flex-wrap items-center gap-2 border border-dashed p-3 text-sm'>
          <span className='text-destructive'>{errorMessage(error)}</span>
          <Button variant='outline' size='sm' className='ml-auto' onClick={reload}>
            <ArrowClockwiseIcon data-icon='inline-start' />
            Erneut versuchen
          </Button>
        </div>
      ) : !data ? (
        <div className='grid gap-4 sm:grid-cols-2 lg:grid-cols-4'>
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className='h-28' />
          ))}
        </div>
      ) : data.documents === 0 ? (
        <p className='border border-dashed p-3 text-sm text-muted-foreground'>Noch keine Dokumente.</p>
      ) : (
        <>
          <Tiles stats={data} />
          <Files stats={data} />
          <Counts stats={data} />
          <Metadata stats={data} />
        </>
      )}
    </>
  )
}
