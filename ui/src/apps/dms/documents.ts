// Documents of the DMS API (/api/v1/…), as gaja.documents.Document returns them; document types and their metadata schema
import { t } from '@/i18n'
import type { FieldSpec } from '@/lib/form'
import type { DocumentStatus, ReviewStatus } from '@/lib/labels'

export type DmsDocument = {
  id: number
  /** file name, e.g. `rechnung.pdf` */
  name: string
  /** the file's absolute path (indexed in place) */
  path: string
  dir: string
  size: number | null
  /** file modification time, ISO-8601 UTC */
  mtime: string | null
  /** sha256 of the content (hex) */
  content_hash: string | null
  page_count: number | null
  status: DocumentStatus
  /** errors of the last processing run */
  error: string | null
  /** key of the document type (DmsType), whose schema defines the metadata properties */
  type: string | null
  tags: string[]
  /** the fields edited on the detail page (title, date, notes) and the type's properties */
  metadata: (DmsInfo & Record<string, unknown>) | null
  /** set by the user: new, checked, done; the import never changes it */
  review: ReviewStatus
  created_at: string
  updated_at: string
}

/** Documents with the same content (GET /api/v1/duplicates), by path */
export type DmsDuplicateGroup = { content_hash: string; documents: DmsDocument[] }

/** The edited fields of every document, kept in its metadata (PATCH /api/v1/documents/{id}; null removes one) */
export type DmsInfo = {
  title?: string | null
  /** date of the document (e.g. invoice date), YYYY-MM-DD */
  date?: string | null
  notes?: string | null
  /** written by gaja-tag only */
  tagging?: DmsTagging
}

/**
 * The record of the automatic tagging (gaja-tag, gaja.tag.tagging_record): the values set by a rule or the LLM (by field,
 * `type` too, with the value as set), the tags added, the LLM steps that ran and the notes of the last run. A source is
 * `rule <name>` or `llm <model>`.
 */
export type DmsTagging = {
  /** when the record last changed, ISO-8601 UTC */
  at: string
  fields?: Record<string, { by: string; value: unknown }>
  tags?: Record<string, string>
  /** by step: `classify` (the type), `metadata` */
  steps?: Record<string, string>
  notes?: string[]
}

/** A tagging source as shown: `rule Hetzner` -> `Rule Hetzner` (`Regel Hetzner`), `llm gemma4:latest` -> `LLM gemma4:latest` */
export const sourceLabel = (by: string) => by.replace(/^rule /, `${t('tagging.rule')} `).replace(/^llm\b/, 'LLM')

/** The label of an LLM step of the tagging */
export const taggingStep = (step: string) =>
  step === 'classify' ? t('tagging.stepClassify') : step === 'metadata' ? t('tagging.stepMetadata') : step

/** Whether a value set by the tagging was changed since (by the user): compared as JSON, a removed value too */
export const taggingChanged = (current: unknown, set: unknown) => JSON.stringify(current ?? null) !== JSON.stringify(set ?? null)

/** A JSON schema (the parts the UI reads) */
export type JsonSchema = {
  type?: string | string[]
  title?: string
  description?: string
  format?: string
  enum?: unknown[]
  maxLength?: number
  properties?: Record<string, JsonSchema>
  required?: string[]
}

/** A document type (/api/v1/types): its schema defines the metadata properties of its documents */
export type DmsType = {
  id: number
  /** stored in the documents' `type`, e.g. `rechnung` */
  key: string
  name: string
  description: string | null
  metadata_schema: JsonSchema | null
  document_count: number
  created_at: string
  updated_at: string
}

/** A tag in use (/api/v1/tags) */
export type DmsTag = { tag: string; count: number }

/** A view's filter rule (gaja.views): all given conditions must match; glob patterns are case-insensitive */
export type DmsViewRule = {
  path?: string | string[] | null
  dir?: string | string[] | null
  /** type key(s); `-`: without a type */
  type?: string | string[] | null
  tags?: string[]
  metadata?: Record<string, unknown>
}

/** A document view (GET /api/v1/views, from the views file): the documents one of its rules matches */
export type DmsView = {
  /** the list's `view` filter, e.g. `hetzner` */
  key: string
  name: string
  description: string | null
  rules: DmsViewRule[]
  document_count: number
}

/**
 * The form fields of a type's metadata properties, in schema order: string (date / email / long text by format or
 * maxLength), string enum (select), number / integer, boolean (switch). Other properties (objects, arrays) have no field.
 */
export function schemaFields(schema: JsonSchema | null | undefined): FieldSpec[] {
  const required = new Set(schema?.required ?? [])
  return Object.entries(schema?.properties ?? {}).flatMap(([name, p]): FieldSpec[] => {
    const type = (Array.isArray(p.type) ? p.type.find((t) => t !== 'null') : p.type) ?? (p.enum ? 'string' : undefined)
    const field: FieldSpec = { name, label: p.title || name, required: required.has(name), placeholder: p.description }
    if (type === 'string' && p.enum) return [{ ...field, type: 'select', options: p.enum.map((v) => ({ value: String(v), label: String(v) })) }]
    if (type === 'boolean') return [{ ...field, type: 'switch' }]
    if (type === 'number' || type === 'integer') return [{ ...field, type: 'number' }]
    if (type !== 'string') return []
    if (p.format === 'date') return [{ ...field, type: 'date' }]
    if (p.format === 'email') return [{ ...field, type: 'email' }]
    if (p.format === 'textarea' || (p.maxLength ?? 0) > 200) return [{ ...field, type: 'textarea', wide: true }]
    return [{ ...field, type: 'text' }]
  })
}

/** The type filter value for documents without a type (as the API's) */
export const NO_TYPE = '-'

/** The type of a document, by key */
export const typeOf = (d: DmsDocument, types: DmsType[] | undefined) => (d.type ? types?.find((t) => t.key === d.type) : undefined)

/** The title to show: the edited one, else the file name */
export const titleOf = (d: DmsDocument) => d.metadata?.title || d.name

/** The PDF; `download` forces "save as" */
export const documentUrl = (d: DmsDocument, download = false) => `/api/v1/documents/${d.id}/content${download ? '?download=1' : ''}`

export const thumbnailUrl = (d: DmsDocument) => `/api/v1/documents/${d.id}/thumbnail`

/** The folder of a document (absolute; documents are indexed in place) */
export const folderOf = (d: DmsDocument) => d.dir

export type TextMethod = 'pdfplumber' | 'pypdf' | 'ocr' | 'tika'

/** How a text was extracted, as shown in the UI */
export const METHOD_LABELS: Record<TextMethod, string> = { pdfplumber: 'Text', pypdf: 'Text (pypdf)', ocr: 'OCR', tika: 'Tika' }

/** Methods whose text is Markdown (Tika), shown formatted */
export const isMarkdown = (method: TextMethod) => method === 'tika'

/** An extracted text of a document (/api/v1/documents/{id}/texts) */
export type DmsText = { method: TextMethod; text: string }

/** A result of /api/v1/search: a text hit (method, snippet) or, without them, a path match */
export type DmsSearchResult = {
  document: DmsDocument
  method: TextMethod | null
  /** text around the match; matched words between \x02 and \x03 */
  snippet: string | null
  rank: number | null
}

/** A row of the documents list: the document, with its text hit while searching */
export type DmsRow = DmsDocument & { hit?: { method: TextMethod; snippet: string } }

export const rowOf = (r: DmsSearchResult): DmsRow =>
  r.method && r.snippet !== null ? { ...r.document, hit: { method: r.method, snippet: r.snippet } } : r.document

/** A snippet as parts, `mark`: a matched word: 'a \x02b\x03 c' -> [{a }, {b, mark}, { c}] */
export function snippetParts(snippet: string) {
  const parts: { text: string; mark: boolean }[] = []
  for (const [i, chunk] of snippet.replaceAll('\x03', '\x02').split('\x02').entries()) {
    if (chunk) parts.push({ text: chunk.replace(/\s+/g, ' '), mark: i % 2 === 1 })
  }
  return parts
}
