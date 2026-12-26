// List tables of the HQ: sortable columns, a row opens its record, skeleton while loading; toolbar with search & filters
import React from 'react'
import { CaretDownIcon, CaretUpIcon, MagnifyingGlassIcon } from '@phosphor-icons/react'

import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { intlLocale, t } from '@/i18n'
import type { Option } from '@/lib/form'
import { cn } from '@/lib/utils'

export type Column<T> = {
  key: string
  header: string
  cell: (row: T) => React.ReactNode
  /** sort key; columns without one can't be sorted */
  sort?: (row: T) => string | number | null | undefined
  align?: 'right'
  /** for head and cells, e.g. `hidden md:table-cell` */
  className?: string
}

type Sort = { key: string; desc: boolean }

const collators = new Map<string, Intl.Collator>()

/** Sorts text in the UI language's order */
function collator() {
  let c = collators.get(intlLocale())
  if (!c) collators.set(intlLocale(), (c = new Intl.Collator(intlLocale(), { numeric: true, sensitivity: 'base' })))
  return c
}

function compare(a: string | number | null | undefined, b: string | number | null | undefined) {
  // empty values last
  if (a == null || a === '') return b == null || b === '' ? 0 : 1
  if (b == null || b === '') return -1
  return typeof a === 'number' && typeof b === 'number' ? a - b : collator().compare(String(a), String(b))
}

export function DataTable<T>({
  rows,
  columns,
  rowKey,
  rowHref,
  onRowClick,
  empty = t('table.empty'),
  pageSize = 100,
  selected,
  onSelectedChange,
  className,
}: {
  /** undefined while loading */
  rows: T[] | undefined
  columns: Column<T>[]
  rowKey: (row: T) => string | number
  /** route a row opens (without #) */
  rowHref?: (row: T) => string
  /** instead of a route, e.g. open a dialog */
  onRowClick?: (row: T) => void
  empty?: React.ReactNode
  /** rows shown at first and added by "Show more" */
  pageSize?: number
  /** row selection (keys): a checkbox column first, the header's selects all rows */
  selected?: ReadonlySet<string | number>
  onSelectedChange?: (selected: Set<string | number>) => void
  className?: string
}) {
  const [sort, setSort] = React.useState<Sort | null>(null)
  const [shown, setShown] = React.useState(pageSize)

  const sorted = React.useMemo(() => {
    const col = sort && columns.find((c) => c.key === sort.key)
    if (!rows || !sort || !col?.sort) return rows
    const key = col.sort
    const out = [...rows].sort((a, b) => compare(key(a), key(b)))
    return sort.desc ? out.reverse() : out
  }, [rows, columns, sort])

  const toggleSort = (key: string) => setSort((s) => (s?.key !== key ? { key, desc: false } : s.desc ? null : { key, desc: true }))

  const selectable = selected !== undefined && onSelectedChange !== undefined
  const allKeys = (rows ?? []).map(rowKey)
  const selectedCount = allKeys.filter((k) => selected?.has(k)).length
  const toggle = (key: string | number, on: boolean) => {
    const next = new Set(selected)
    if (on) next.add(key)
    else next.delete(key)
    onSelectedChange?.(next)
  }

  if (sorted && !sorted.length) return <p className='py-6 text-sm text-muted-foreground'>{empty}</p>

  return (
    <div className={cn('border', className)}>
      <Table>
        <TableHeader>
          <TableRow>
            {selectable && (
              <TableHead className='w-8'>
                <Checkbox
                  aria-label={t('table.selectAll')}
                  checked={allKeys.length > 0 && selectedCount === allKeys.length}
                  indeterminate={selectedCount > 0 && selectedCount < allKeys.length}
                  disabled={!allKeys.length}
                  onCheckedChange={(on) => onSelectedChange(new Set(on ? allKeys : []))}
                />
              </TableHead>
            )}
            {columns.map((c) => (
              <TableHead key={c.key} className={cn(c.align === 'right' && 'text-right', c.className)}>
                {c.sort ? (
                  <button
                    type='button'
                    className={cn('inline-flex items-center gap-1 hover:text-foreground', c.align === 'right' && 'flex-row-reverse')}
                    onClick={() => toggleSort(c.key)}
                  >
                    {c.header}
                    {sort?.key === c.key && (sort.desc ? <CaretDownIcon className='size-3' /> : <CaretUpIcon className='size-3' />)}
                  </button>
                ) : (
                  c.header
                )}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {!sorted
            ? Array.from({ length: 6 }, (_, r) => (
                <TableRow key={r}>
                  {selectable && <TableCell />}
                  {columns.map((c, i) => (
                    <TableCell key={c.key} className={c.className}>
                      <Skeleton className={cn('h-4', i === 0 ? 'w-40' : 'w-20')} />
                    </TableCell>
                  ))}
                </TableRow>
              ))
            : sorted.slice(0, shown).map((row) => {
                const href = rowHref?.(row)
                const key = rowKey(row)
                return (
                  <TableRow
                    key={key}
                    data-state={selected?.has(key) ? 'selected' : undefined}
                    className={cn((href || onRowClick) && 'cursor-pointer')}
                    onClick={(e) => {
                      // links and buttons in the row do their own thing
                      if ((e.target as HTMLElement).closest('a,button,[data-select]')) return
                      if (onRowClick) onRowClick(row)
                      else if (href) window.location.hash = href
                    }}
                  >
                    {selectable && (
                      // the whole cell toggles, not only the small box
                      <TableCell data-select className='cursor-default' onClick={() => toggle(key, !selected.has(key))}>
                        <Checkbox
                          aria-label={t('table.select')}
                          checked={selected.has(key)}
                          onClick={(e) => e.stopPropagation()}
                          onCheckedChange={(on) => toggle(key, on)}
                        />
                      </TableCell>
                    )}
                    {columns.map((c) => (
                      <TableCell key={c.key} className={cn(c.align === 'right' && 'text-right tabular-nums', c.className)}>
                        {c.cell(row)}
                      </TableCell>
                    ))}
                  </TableRow>
                )
              })}
        </TableBody>
      </Table>
      {sorted && sorted.length > shown && (
        <div className='flex items-center justify-between gap-2 border-t px-3 py-2 text-xs text-muted-foreground'>
          <span>{t('table.shown', { shown, total: sorted.length })}</span>
          <Button variant='outline' size='sm' onClick={() => setShown((n) => n + pageSize)}>
            {t('table.showMore')}
          </Button>
        </div>
      )}
    </div>
  )
}

/** Search field (debounced), filters, "Show archive" and the number of results above a DataTable */
export function DataTableToolbar({
  search,
  onSearchChange,
  placeholder = t('common.searchPlaceholder'),
  archived,
  onArchivedChange,
  count,
  children,
}: {
  search: string
  onSearchChange: (q: string) => void
  placeholder?: string
  /** shows the archive switch */
  archived?: boolean
  onArchivedChange?: (archived: boolean) => void
  /** e.g. "12 Kunden" */
  count?: React.ReactNode
  /** filters */
  children?: React.ReactNode
}) {
  return (
    <div className='flex flex-wrap items-center gap-x-4 gap-y-2'>
      <SearchInput value={search} onChange={onSearchChange} placeholder={placeholder} />
      {children}
      {onArchivedChange && (
        <div className='flex items-center gap-2'>
          <Switch id='list-archived' size='sm' checked={archived} onCheckedChange={onArchivedChange} />
          <Label htmlFor='list-archived' className='text-xs font-normal'>
            {t('table.showArchive')}
          </Label>
        </div>
      )}
      {count !== undefined && <span className='ml-auto text-xs text-muted-foreground'>{count}</span>}
    </div>
  )
}

function SearchInput({ value, onChange, placeholder }: { value: string; onChange: (q: string) => void; placeholder: string }) {
  const [text, setText] = React.useState(value)
  // the URL changed from outside (back button, link): show its search
  const [prev, setPrev] = React.useState(value)
  if (value !== prev) {
    setPrev(value)
    setText(value)
  }
  const onChangeRef = React.useRef(onChange)
  React.useEffect(() => {
    onChangeRef.current = onChange
  })
  React.useEffect(() => {
    if (text === value) return
    const timer = setTimeout(() => onChangeRef.current(text), 250)
    return () => clearTimeout(timer)
  }, [text, value])

  return (
    <div className='relative w-full max-w-sm'>
      <MagnifyingGlassIcon className='pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground' />
      <Input type='search' value={text} placeholder={placeholder} aria-label={t('common.search')} className='pl-8' onChange={(e) => setText(e.target.value)} />
    </div>
  )
}

/** One-of filter for the toolbar; '' = all */
export function FilterSelect({
  value,
  onChange,
  options,
  all,
  label,
}: {
  value: string
  onChange: (value: string) => void
  options: Option[]
  /** label of "no filter", e.g. "Alle Arten" */
  all: string
  label: string
}) {
  const items = [{ value: '', label: all }, ...options]
  return (
    <Select items={items} value={value} onValueChange={(v) => onChange(v ?? '')}>
      <SelectTrigger aria-label={label} className='min-w-36'>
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
