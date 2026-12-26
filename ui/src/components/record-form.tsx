// Create / edit a record in a dialog: fields from FieldSpecs, inline errors, Ctrl/Cmd+S, asks before dropping changes
import React from 'react'
import { XIcon } from '@phosphor-icons/react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Combobox,
  ComboboxChip,
  ComboboxChips,
  ComboboxChipsInput,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxValue,
  useComboboxAnchor,
} from '@/components/ui/combobox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { useNavigationGuard } from '@/features/routing/navigation-guard'
import { t } from '@/i18n'
import { type FieldSpec, type Option, useForm } from '@/lib/form'
import { cn } from '@/lib/utils'

type Props<T> = {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: string
  fields: FieldSpec[]
  /** the record to edit; null for a new one (with `defaults`) */
  record: object | null
  defaults?: object
  submitLabel?: string
  /** sends the payload (only the changed fields of an existing record); errors are shown in the form */
  onSubmit: (payload: Record<string, unknown>) => Promise<T>
  /** after a successful submit, e.g. close, toast, navigate */
  onSaved: (result: T) => void
}

export function RecordFormDialog<T>({ open, onOpenChange, title, description, ...form }: Props<T>) {
  const dirty = React.useRef(false)
  // closing was requested while the form has changes
  const [discard, setDiscard] = React.useState(false)

  const changeOpen = (next: boolean) => {
    if (!next && dirty.current) {
      setDiscard(true)
      return
    }
    setDiscard(false)
    onOpenChange(next)
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogContent className='max-h-[90svh] overflow-y-auto sm:max-w-xl'>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <RecordForm
          {...form}
          open={open}
          onDirtyChange={(d) => {
            dirty.current = d
          }}
          discard={discard}
          onDiscard={() => {
            dirty.current = false
            setDiscard(false)
            onOpenChange(false)
          }}
          onKeep={() => setDiscard(false)}
          onCancel={() => changeOpen(false)}
        />
      </DialogContent>
    </Dialog>
  )
}

function RecordForm<T>({
  fields,
  record,
  defaults,
  submitLabel = t('common.save'),
  onSubmit,
  onSaved,
  open,
  onDirtyChange,
  discard,
  onDiscard,
  onKeep,
  onCancel,
}: Omit<Props<T>, 'onOpenChange' | 'title' | 'description'> & {
  onDirtyChange: (dirty: boolean) => void
  discard: boolean
  onDiscard: () => void
  onKeep: () => void
  onCancel: () => void
}) {
  // saved: navigating away (e.g. to the new record) must not be held back
  const done = React.useRef(false)
  const { values, set, dirty, errors, error, saving, submit } = useForm(
    fields,
    record,
    async (payload) => {
      const result = await onSubmit(payload)
      done.current = true
      onSaved(result)
    },
    defaults,
  )
  const isNew = record === null
  const guard = useNavigationGuard(open && dirty, () => !done.current)

  React.useEffect(() => {
    onDirtyChange(dirty && !done.current)
  }, [dirty, onDirtyChange])

  const send = () => void submit()
  const asking = discard || guard.blocked !== null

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
        {fields.map((f) => (
          <FormField key={f.name} field={f} value={values[f.name]} error={errors[f.name]} onChange={(v) => set(f.name, v)} />
        ))}
      </FieldGroup>

      {error && (
        <p role='alert' className='text-xs text-destructive'>
          {error}
        </p>
      )}

      {asking ? (
        <div className='flex flex-wrap items-center justify-end gap-2 border border-dashed p-2'>
          <span className='mr-auto text-xs'>{t('common.discardQuestion')}</span>
          <Button
            type='button'
            variant='outline'
            onClick={() => {
              guard.stay()
              onKeep()
            }}
          >
            {t('common.keepEditing')}
          </Button>
          <Button
            type='button'
            variant='destructive'
            onClick={() => {
              if (guard.blocked !== null) guard.leave()
              onDiscard()
            }}
          >
            {t('common.discard')}
          </Button>
        </div>
      ) : (
        <DialogFooter>
          <Button type='button' variant='outline' onClick={onCancel}>
            {t('common.cancel')}
          </Button>
          <Button type='submit' disabled={saving || (!isNew && !dirty)}>
            {saving && <Spinner data-icon='inline-start' />}
            {submitLabel}
          </Button>
        </DialogFooter>
      )}
    </form>
  )
}

export function FormField({
  field: f,
  value,
  error,
  onChange,
}: {
  field: FieldSpec
  value: string | boolean
  error?: string
  onChange: (value: string | boolean) => void
}) {
  const id = `field-${f.name}`
  const invalid = error ? true : undefined
  const wide = cn(f.wide && 'sm:col-span-2')

  if (f.type === 'switch') {
    return (
      <Field orientation='horizontal' className={wide}>
        <Switch id={id} checked={value === true} onCheckedChange={onChange} />
        <FieldLabel htmlFor={id}>{f.label}</FieldLabel>
      </Field>
    )
  }

  const text = typeof value === 'string' ? value : ''
  let control: React.ReactNode
  switch (f.type) {
    case 'textarea':
      control = (
        <Textarea
          id={id}
          rows={f.rows ?? 3}
          value={text}
          placeholder={f.placeholder}
          aria-invalid={invalid}
          spellCheck={f.code ? false : undefined}
          className={cn(f.code && 'font-mono text-xs')}
          onChange={(e) => onChange(e.target.value)}
        />
      )
      break
    case 'tags':
      control = <TagsField id={id} field={f} value={text} invalid={invalid} onChange={onChange} />
      break
    case 'select':
      control = <SelectField id={id} field={f} value={text} invalid={invalid} onChange={onChange} />
      break
    case 'combobox':
      control = <ComboField id={id} field={f} value={text} invalid={invalid} onChange={onChange} />
      break
    case 'multi':
      control = <MultiField id={id} field={f} value={text} invalid={invalid} onChange={onChange} />
      break
    default:
      control = (
        <Input
          id={id}
          type={f.type === 'number' ? 'text' : f.type === 'datetime' ? 'datetime-local' : (f.type ?? 'text')}
          inputMode={f.type === 'number' ? 'decimal' : undefined}
          value={text}
          placeholder={f.placeholder}
          aria-invalid={invalid}
          onChange={(e) => onChange(e.target.value)}
        />
      )
  }

  return (
    <Field data-invalid={invalid} className={wide}>
      <FieldLabel htmlFor={id}>
        {f.label}
        {f.required && <span className='text-muted-foreground'>*</span>}
      </FieldLabel>
      {control}
      {error && <FieldError>{error}</FieldError>}
    </Field>
  )
}

const NONE: Option = { value: '', label: '–' }

function SelectField({
  id,
  field: f,
  value,
  invalid,
  onChange,
}: {
  id: string
  field: FieldSpec
  value: string
  invalid?: boolean
  onChange: (value: string) => void
}) {
  const items = f.required || f.default ? (f.options ?? []) : [NONE, ...(f.options ?? [])]
  return (
    <Select items={items} value={value} onValueChange={(v) => onChange(v ?? '')}>
      <SelectTrigger id={id} className='w-full' aria-invalid={invalid}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {items.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/** Searchable choice for long lists (clients, users) */
export function ComboField({
  id,
  field: f,
  value,
  invalid,
  onChange,
}: {
  id: string
  field: FieldSpec
  value: string
  invalid?: boolean
  onChange: (value: string) => void
}) {
  const options = f.options ?? []
  const selected = options.find((o) => o.value === value) ?? null
  return (
    <Combobox
      items={options}
      value={selected}
      onValueChange={(o: Option | null) => onChange(o?.value ?? '')}
      itemToStringLabel={(o: Option) => o.label}
      isItemEqualToValue={(a: Option, b: Option) => a.value === b.value}
      limit={100}
    >
      <ComboboxInput
        id={id}
        className='w-full'
        placeholder={f.placeholder ?? t('common.searchPlaceholder')}
        showClear={selected !== null}
        aria-invalid={invalid}
      />
      <ComboboxContent>
        <ComboboxEmpty>{t('common.nothingFound')}</ComboboxEmpty>
        <ComboboxList>
          {(o: Option) => (
            <ComboboxItem key={o.value} value={o}>
              {o.label}
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  )
}

/** Several choices in order (e.g. the objects of a project, main object first), as chips */
function MultiField({
  id,
  field: f,
  value,
  invalid,
  onChange,
}: {
  id: string
  field: FieldSpec
  value: string
  invalid?: boolean
  onChange: (value: string) => void
}) {
  const options = f.options ?? []
  const anchor = useComboboxAnchor()
  const selected = value ? value.split(',').map((v) => options.find((o) => o.value === v) ?? { value: v, label: `#${v}` }) : []
  return (
    <Combobox
      multiple
      items={options}
      value={selected}
      onValueChange={(list: Option[]) => onChange(list.map((o) => o.value).join(','))}
      itemToStringLabel={(o: Option) => o.label}
      isItemEqualToValue={(a: Option, b: Option) => a.value === b.value}
      limit={100}
    >
      <ComboboxChips ref={anchor} className='w-full'>
        <ComboboxValue>
          {(list: Option[]) => (
            <>
              {list.map((o) => (
                <ComboboxChip key={o.value} aria-label={o.label}>
                  {o.label}
                </ComboboxChip>
              ))}
              <ComboboxChipsInput id={id} placeholder={list.length ? '' : (f.placeholder ?? t('common.searchPlaceholder'))} aria-invalid={invalid} />
            </>
          )}
        </ComboboxValue>
      </ComboboxChips>
      <ComboboxContent anchor={anchor}>
        <ComboboxEmpty>{t('common.nothingFound')}</ComboboxEmpty>
        <ComboboxList>
          {(o: Option) => (
            <ComboboxItem key={o.value} value={o}>
              {o.label}
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  )
}

/** Free text tags as chips: Enter or comma adds the typed one, Backspace in the empty input removes the last; the
 * field's options are suggested. The value has one tag per line. */
function TagsField({
  id,
  field: f,
  value,
  invalid,
  onChange,
}: {
  id: string
  field: FieldSpec
  value: string
  invalid?: boolean
  onChange: (value: string) => void
}) {
  const [input, setInput] = React.useState('')
  const tags = value ? value.split('\n') : []
  const listId = `${id}-suggestions`
  const add = (text: string) => {
    const tag = text.trim()
    if (tag && !tags.includes(tag)) onChange([...tags, tag].join('\n'))
    setInput('')
  }
  const remove = (tag: string) => onChange(tags.filter((x) => x !== tag).join('\n'))

  return (
    <div
      className={cn(
        'flex min-h-8 w-full flex-wrap items-center gap-1 border border-input bg-transparent px-1.5 py-1 focus-within:border-ring focus-within:ring-1 focus-within:ring-ring/50 dark:bg-input/30',
        invalid && 'border-destructive',
      )}
    >
      {tags.map((tag) => (
        <Badge key={tag} variant='secondary' className='gap-1'>
          {tag}
          <button type='button' className='-mr-0.5 opacity-60 hover:opacity-100' aria-label={t('form.removeTag', { tag })} onClick={() => remove(tag)}>
            <XIcon className='size-3' />
          </button>
        </Badge>
      ))}
      <input
        id={id}
        list={listId}
        value={input}
        placeholder={tags.length ? '' : (f.placeholder ?? t('form.tagPlaceholder'))}
        aria-invalid={invalid}
        className='h-6 min-w-24 flex-1 bg-transparent px-1 text-xs outline-none placeholder:text-muted-foreground'
        onChange={(e) => {
          const v = e.target.value
          const native = e.nativeEvent
          // a suggestion picked from the list (not typed), or a comma typed
          const picked = (!(native instanceof InputEvent) || native.inputType === 'insertReplacementText') && f.options?.some((o) => o.value === v)
          if (picked || v.endsWith(',')) add(v.replace(/,$/, ''))
          else setInput(v)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && input.trim()) {
            e.preventDefault()
            add(input)
          } else if (e.key === 'Backspace' && !input && tags.length) {
            remove(tags[tags.length - 1])
          }
        }}
        onBlur={() => input.trim() && add(input)}
      />
      <datalist id={listId}>
        {f.options
          ?.filter((o) => !tags.includes(o.value))
          .map((o) => (
            <option key={o.value} value={o.value} />
          ))}
      </datalist>
    </div>
  )
}
