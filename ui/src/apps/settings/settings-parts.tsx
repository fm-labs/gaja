// Building blocks of the settings tabs: a section (title, description, actions) and the buttons of an ordered list's
// rows (move up / down, delete)
import type React from 'react'
import { ArrowClockwiseIcon, ArrowDownIcon, ArrowUpIcon, TrashIcon } from '@phosphor-icons/react'

import { Button } from '@/components/ui/button'
import { t } from '@/i18n'
import { errorMessage } from '@/lib/api'

export function SettingsSection({
  title,
  description,
  actions,
  children,
}: {
  title: string
  description?: React.ReactNode
  actions?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <section className='grid gap-4'>
      <div className='flex flex-wrap items-start justify-between gap-4'>
        <div className='grid max-w-3xl gap-1'>
          <h2 className='text-base font-semibold'>{title}</h2>
          {description && <div className='text-sm text-muted-foreground'>{description}</div>}
        </div>
        {actions && <div className='flex flex-wrap gap-2'>{actions}</div>}
      </div>
      {children}
    </section>
  )
}

/** A failed load, with a retry */
export function LoadError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <div className='flex flex-wrap items-center gap-2 border border-dashed p-3 text-sm'>
      <span className='text-destructive'>{errorMessage(error)}</span>
      <Button variant='outline' size='sm' className='ml-auto' onClick={onRetry}>
        <ArrowClockwiseIcon data-icon='inline-start' />
        {t('common.retry')}
      </Button>
    </div>
  )
}

/** Up / down / delete of a row of an ordered list; `name` labels the buttons */
export function RowActions({
  index,
  count,
  name,
  disabled,
  onMove,
  onDelete,
}: {
  index: number
  count: number
  name: string
  disabled?: boolean
  onMove: (by: number) => void
  onDelete: () => void
}) {
  return (
    <div className='flex justify-end gap-0.5'>
      <Button variant='ghost' size='icon-sm' aria-label={t('settings.moveUp', { name })} disabled={disabled || index === 0} onClick={() => onMove(-1)}>
        <ArrowUpIcon />
      </Button>
      <Button
        variant='ghost'
        size='icon-sm'
        aria-label={t('settings.moveDown', { name })}
        disabled={disabled || index === count - 1}
        onClick={() => onMove(1)}
      >
        <ArrowDownIcon />
      </Button>
      <Button variant='ghost' size='icon-sm' aria-label={t('settings.deleteName', { name })} disabled={disabled} onClick={onDelete}>
        <TrashIcon />
      </Button>
    </div>
  )
}
