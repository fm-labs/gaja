// A DMS document: the edited fields (form: title, date, type, review status, tags, notes and the type's metadata properties) and the
// file's facts and its duplicates (same content) on the left; on the right the file's viewers (by its extension) and the extracted texts, as tabs; delete (after a confirmation)
import React from 'react'
import { ArrowSquareOutIcon, DownloadSimpleIcon, TrashIcon } from '@phosphor-icons/react'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { FileTypeIcon } from '@/components/file-type-icon'
import { FileView } from '@/components/file-view'
import { Markdown } from '@/components/markdown'
import { PageHeader } from '@/components/page-header'
import { FormField } from '@/components/record-form'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { FieldDescription, FieldGroup, FieldLegend, FieldSet } from '@/components/ui/field'
import { Spinner } from '@/components/ui/spinner'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { goAnyway, useNavigationGuard } from '@/features/routing/navigation-guard'
import { t } from '@/i18n'
import { api, errorMessage, invalidate } from '@/lib/api'
import { type FieldSpec, useForm } from '@/lib/form'
import { viewersFor } from '@/lib/file-viewers'
import { fmtDateTime, fmtNumber, fmtSize } from '@/lib/format'
import { optionsOf, reviewStatuses } from '@/lib/labels'
import { PropList } from '@/components/record-parts'
import { type DmsDocument, type DmsTag, type DmsText, type DmsType, documentUrl, folderOf, isMarkdown, METHOD_LABELS, schemaFields, titleOf } from './documents'
import { StatusBadge } from './dokumente-view'
import { TaggingCard } from './tagging-card'

/** The fields of every document: type, review and tags are columns, the others are kept in the metadata */
const baseFields = (doc: DmsDocument, types: DmsType[], tags: DmsTag[]): FieldSpec[] => [
  { name: 'title', label: t('document.title'), wide: true, placeholder: doc.name },
  { name: 'date', label: t('document.date'), type: 'date' },
  {
    name: 'type',
    label: t('documents.type'),
    type: 'select',
    // the stored type, also while the types are loading
    options: types.length || !doc.type ? types.map((x) => ({ value: x.key, label: x.name })) : [{ value: doc.type, label: doc.type }],
  },
  { name: 'review', label: t('documents.review'), type: 'select', required: true, options: optionsOf(reviewStatuses()) },
  { name: 'tags', label: t('document.tags'), type: 'tags', wide: true, options: tags.map((x) => ({ value: x.tag, label: x.tag })) },
  { name: 'notes', label: t('document.notes'), type: 'textarea', wide: true },
]

/**
 * The edited fields, and the metadata properties of the chosen type (they change with it); saves the changed ones
 * (Ctrl/Cmd+S), asks before leaving with unsaved changes
 */
function InfoForm({ doc, types, tags }: { doc: DmsDocument; types: DmsType[]; tags: DmsTag[] }) {
  const base = React.useMemo(() => baseFields(doc, types, tags), [doc, types, tags])
  const record = React.useMemo(() => ({ ...doc.metadata, type: doc.type, review: doc.review, tags: doc.tags }), [doc])
  const [typeKey, setTypeKey] = React.useState(doc.type ?? '')
  const docType = types.find((x) => x.key === typeKey)
  const props = React.useMemo(() => schemaFields(docType?.metadata_schema), [docType])
  const spec = React.useMemo(() => [...base, ...props], [base, props])
  // saved: the page reloads the document, the form starts anew with it (key)
  const done = React.useRef(false)
  const { values, set, dirty, errors, error, saving, submit } = useForm(spec, record, async (payload) => {
    // the server marks a new document as checked when its fields are saved
    const saved = await api<DmsDocument>(`/api/v1/documents/${doc.id}`, { method: 'PATCH', body: payload })
    done.current = true
    toast.success(saved.review !== doc.review && saved.review === 'checked' ? t('document.savedChecked') : t('common.saved'))
    invalidate()
  })
  const guard = useNavigationGuard(dirty, () => !done.current)
  const send = () => void submit()

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        send()
      }}
      onKeyDown={(e) => {
        if (e.key === 's' && (e.metaKey || e.ctrlKey)) {
          e.preventDefault()
          send()
        }
      }}
      className='grid gap-4'
    >
      <FieldGroup className='grid gap-4 sm:grid-cols-2'>
        {base.map((f) => (
          <FormField
            key={f.name}
            field={f}
            value={values[f.name]}
            error={errors[f.name]}
            onChange={(v) => {
              set(f.name, v)
              if (f.name === 'type') setTypeKey(String(v))
            }}
          />
        ))}
      </FieldGroup>
      {docType && (
        <FieldSet className='border-t pt-4'>
          <FieldLegend>{docType.name}</FieldLegend>
          {docType.description && <FieldDescription>{docType.description}</FieldDescription>}
          {props.length ? (
            <FieldGroup className='grid gap-4 sm:grid-cols-2'>
              {props.map((f) => (
                <FormField key={f.name} field={f} value={values[f.name]} error={errors[f.name]} onChange={(v) => set(f.name, v)} />
              ))}
            </FieldGroup>
          ) : (
            <FieldDescription>{t('document.noProperties')}</FieldDescription>
          )}
        </FieldSet>
      )}
      {error && (
        <p role='alert' className='text-xs text-destructive'>
          {error}
        </p>
      )}
      {guard.blocked !== null ? (
        <div className='flex flex-wrap items-center justify-end gap-2 border border-dashed p-2'>
          <span className='mr-auto text-xs'>{t('common.discardQuestion')}</span>
          <Button type='button' variant='outline' onClick={guard.stay}>
            {t('common.keepEditing')}
          </Button>
          <Button type='button' variant='destructive' onClick={guard.leave}>
            {t('common.discard')}
          </Button>
        </div>
      ) : (
        <div className='flex justify-end'>
          <Button type='submit' disabled={saving || !dirty}>
            {saving && <Spinner data-icon='inline-start' />}
            {t('common.save')}
          </Button>
        </div>
      )}
    </form>
  )
}

/**
 * Removes the document from the index with its texts (POST /api/v1/documents/delete; the file itself stays), then
 * opens the list (also with unsaved changes)
 */
function DeleteButton({ doc }: { doc: DmsDocument }) {
  const [confirm, setConfirm] = React.useState(false)
  const [deleting, setDeleting] = React.useState(false)
  const remove = async () => {
    setDeleting(true)
    try {
      await api('/api/v1/documents/delete', { method: 'POST', body: { ids: [doc.id] } })
      toast.success(t('document.removed', { title: titleOf(doc) }))
      // unsaved changes of the form don't hold it back: the document is gone
      goAnyway('/dokumente')
      invalidate()
    } catch (err) {
      toast.error(errorMessage(err))
      setDeleting(false)
    }
  }
  return (
    <>
      <Button variant='destructive' disabled={deleting} onClick={() => setConfirm(true)}>
        {deleting ? <Spinner data-icon='inline-start' /> : <TrashIcon data-icon='inline-start' />}
        {t('common.removeFromIndex')}
      </Button>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={t('document.removeTitle', { title: titleOf(doc) })}
        description={t('document.removeText', { name: doc.name })}
        confirmLabel={t('common.remove')}
        destructive
        onConfirm={() => void remove()}
      />
    </>
  )
}

// the panels fill the viewport below the header (3rem), the tab list and the page padding
const PANEL = 'h-[70svh] w-full border lg:h-[calc(100svh-7.5rem)]'

/** One tab per viewer of the file and per extracted text; stays in view while the left side scrolls */
function Preview({ doc, texts }: { doc: DmsDocument; texts: DmsText[] | undefined }) {
  const viewers = React.useMemo(() => viewersFor(doc.name), [doc.name])
  const tabs = [...viewers.map((v) => v.id), ...(texts ?? []).map((x) => x.method)]
  // the chosen tab while it exists (another document may lack it), else the first
  const [chosen, setChosen] = React.useState<string>()
  const tab = chosen && tabs.includes(chosen) ? chosen : tabs[0]

  if (!tabs.length) {
    return texts && <p className='border border-dashed p-3 text-sm text-muted-foreground'>{t('document.noPreview')}</p>
  }
  return (
    <Tabs value={tab} onValueChange={(v) => setChosen(String(v))} className='min-w-0 lg:sticky lg:top-16'>
      <div className='-mx-1 overflow-x-auto px-1'>
        <TabsList variant='line'>
          {viewers.map((v) => (
            <TabsTrigger key={v.id} value={v.id}>
              {v.label}
            </TabsTrigger>
          ))}
          {texts?.map((x) => (
            <TabsTrigger key={x.method} value={x.method}>
              {METHOD_LABELS[x.method]}
            </TabsTrigger>
          ))}
        </TabsList>
      </div>
      {/* kept mounted: switching back doesn't reload the file */}
      {viewers.map((v) => (
        <TabsContent key={v.id} value={v.id} keepMounted>
          <FileView viewer={v} src={documentUrl(doc)} name={doc.name} title={t('document.preview', { name: doc.name })} className={PANEL} />
        </TabsContent>
      ))}
      {texts?.map((x) => (
        <TabsContent key={x.method} value={x.method}>
          {!x.text.trim() ? (
            <p className='border border-dashed p-3 text-sm text-muted-foreground'>{t('document.noText')}</p>
          ) : isMarkdown(x.method) ? (
            <Markdown text={x.text} className={`${PANEL} overflow-auto p-3`} />
          ) : (
            <pre className={`${PANEL} overflow-auto p-3 font-mono text-xs/relaxed whitespace-pre-wrap`}>{x.text}</pre>
          )}
        </TabsContent>
      ))}
    </Tabs>
  )
}

/** The other documents with the same content, each linking to its page */
function Duplicates({ docs }: { docs: DmsDocument[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('nav.duplicates')}</CardTitle>
        <CardDescription>{t('document.duplicatesText', { count: docs.length })}</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className='grid gap-3'>
          {docs.map((d) => (
            <li key={d.id} className='flex items-start gap-2.5 text-sm'>
              <FileTypeIcon name={d.name} className='h-7' />
              <div className='min-w-0 leading-tight'>
                <a href={`#/dokumente/${d.id}`} className='font-medium break-all hover:underline'>
                  {titleOf(d)}
                </a>
                <div className='text-muted-foreground break-all'>{folderOf(d)}</div>
              </div>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  )
}

// a stable empty list while loading
const NONE: never[] = []

type Props = {
  doc: DmsDocument
  texts: DmsText[] | undefined
  /** the other documents with the same content hash */
  duplicates: DmsDocument[] | undefined
  types: DmsType[] | undefined
  tags: DmsTag[] | undefined
}

export function DokumentView({ doc: d, texts, duplicates, types, tags }: Props) {
  return (
    <>
      <PageHeader
        title={
          <span className='inline-flex flex-wrap items-center gap-2 break-all'>
            <FileTypeIcon name={d.name} className='h-7' />
            {titleOf(d)}
            <StatusBadge doc={d} />
          </span>
        }
        description={<span className='break-all'>{folderOf(d)}</span>}
        actions={
          <>
            <Button variant='outline' nativeButton={false} render={<a href={documentUrl(d)} target='_blank' rel='noreferrer' />}>
              <ArrowSquareOutIcon data-icon='inline-start' />
              {t('document.open')}
            </Button>
            <Button variant='outline' nativeButton={false} render={<a href={documentUrl(d, true)} />}>
              <DownloadSimpleIcon data-icon='inline-start' />
              {t('document.download')}
            </Button>
            <DeleteButton doc={d} />
          </>
        }
      />

      <div className='grid items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]'>
        <div className='grid min-w-0 gap-4'>
          <Card>
            <CardHeader>
              <CardTitle>{t('document.details')}</CardTitle>
            </CardHeader>
            <CardContent>
              <InfoForm key={d.updated_at} doc={d} types={types ?? NONE} tags={tags ?? NONE} />
            </CardContent>
          </Card>
          <TaggingCard doc={d} types={types ?? NONE} />
          <Card>
            <CardHeader>
              <CardTitle>{t('document.file')}</CardTitle>
            </CardHeader>
            <CardContent>
              <PropList
                items={[
                  [t('document.fileName'), <span className='break-all'>{d.name}</span>],
                  [t('common.pages'), d.page_count === null ? null : fmtNumber(d.page_count)],
                  [t('common.size'), d.size === null ? null : fmtSize(d.size)],
                  [t('common.modified'), fmtDateTime(d.mtime)],
                  [t('document.imported'), fmtDateTime(d.created_at)],
                  [t('document.errors'), d.error],
                  ['SHA-256', d.content_hash && <code className='text-xs break-all'>{d.content_hash}</code>],
                ]}
              />
            </CardContent>
          </Card>
          {duplicates && duplicates.length > 0 && <Duplicates docs={duplicates} />}
        </div>

        <Preview doc={d} texts={texts} />
      </div>
    </>
  )
}
