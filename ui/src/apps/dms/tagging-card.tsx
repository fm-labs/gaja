// The automatic tagging of a document (gaja-tag): which values a rule or the LLM set, the LLM steps that ran, the notes
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { fmtDateTime } from '@/lib/format'
import { type DmsDocument, type DmsTagging, type DmsType, sourceLabel, TAGGING_STEPS, taggingChanged } from './documents'

const BASE_LABELS: Record<string, string> = { type: 'Dokumenttyp', title: 'Titel', date: 'Datum', notes: 'Notizen' }

/** The label of a field: a base field, else its title in the document's type (or any type defining it) */
function labelOf(key: string, docType: DmsType | undefined, types: DmsType[]) {
  if (BASE_LABELS[key]) return BASE_LABELS[key]
  const title = (t: DmsType | undefined) => t?.metadata_schema?.properties?.[key]?.title
  return title(docType) ?? types.map(title).find(Boolean) ?? key
}

function show(key: string, value: unknown, types: DmsType[]) {
  if (key === 'type') return types.find((t) => t.key === value)?.name ?? String(value)
  if (typeof value === 'boolean') return value ? 'Ja' : 'Nein'
  if (typeof value === 'number') return value.toLocaleString('de-AT')
  return String(value ?? '')
}

/** The LLM steps that ran, by model: `Typ, Metadaten (LLM gemma4:latest)` */
function stepsOf(steps: DmsTagging['steps']) {
  const byModel = new Map<string, string[]>()
  for (const [step, by] of Object.entries(steps ?? {})) byModel.set(by, [...(byModel.get(by) ?? []), TAGGING_STEPS[step] ?? step])
  return [...byModel].map(([by, names]) => `${names.join(', ')} (${sourceLabel(by)})`).join('; ')
}

/** Shown if gaja-tag left a record in the document's metadata */
export function TaggingCard({ doc, types }: { doc: DmsDocument; types: DmsType[] }) {
  const record = doc.metadata?.tagging
  if (!record) return null
  const docType = types.find((t) => t.key === doc.type)
  const fields = Object.entries(record.fields ?? {})
  const tags = Object.entries(record.tags ?? {})
  const steps = stepsOf(record.steps)
  return (
    <Card>
      <CardHeader>
        <CardTitle>Automatische Erkennung</CardTitle>
        <CardDescription>
          Zuletzt geändert {fmtDateTime(record.at)}
          {steps && <> · LLM-Schritte: {steps}</>}
        </CardDescription>
      </CardHeader>
      <CardContent className='grid gap-4'>
        {fields.length > 0 && (
          <dl className='grid gap-2 text-sm'>
            {fields.map(([key, { by, value }]) => {
              const changed = taggingChanged(key === 'type' ? doc.type : doc.metadata?.[key], value)
              return (
                <div key={key} className='flex flex-wrap items-baseline gap-x-2 gap-y-1'>
                  <dt className='text-xs text-muted-foreground'>{labelOf(key, docType, types)}</dt>
                  <dd className={changed ? 'break-all text-muted-foreground line-through' : 'break-all'}>{show(key, value, types)}</dd>
                  <dd className='ml-auto flex gap-1'>
                    {changed && <Badge variant='outline'>geändert</Badge>}
                    <Badge variant='secondary'>{sourceLabel(by)}</Badge>
                  </dd>
                </div>
              )
            })}
          </dl>
        )}
        {tags.length > 0 && (
          <div className='grid gap-1'>
            <span className='text-xs text-muted-foreground'>Schlagwörter</span>
            <div className='flex flex-wrap gap-1'>
              {tags.map(([t, by]) => (
                <Badge key={t} variant='outline' title={sourceLabel(by)}>
                  {t}
                  <span className='text-muted-foreground'>· {sourceLabel(by)}</span>
                </Badge>
              ))}
            </div>
          </div>
        )}
        {!fields.length && !tags.length && <p className='text-sm text-muted-foreground'>Nichts erkannt.</p>}
        {record.notes && record.notes.length > 0 && (
          <ul className='grid gap-1 text-xs text-muted-foreground'>
            {record.notes.map((n) => (
              <li key={n} className='break-words'>
                {n}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}
