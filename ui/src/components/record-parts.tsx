// Building blocks of a record's page: loading / error / not-found handling and a list of label / value pairs
import type React from 'react'
import { ArrowClockwiseIcon, ArrowLeftIcon } from '@phosphor-icons/react'

import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { t } from '@/i18n'
import { ApiError, type ApiState, errorMessage } from '@/lib/api'

type GateProps<T> = {
  state: ApiState<T>
  /** shown for a 404 */
  notFound: string
  /** link back to the list: [path, label] */
  back: [string, string]
  children: (data: T) => React.ReactNode
}

/** Renders the record once it is loaded; a placeholder while it loads, the error (with a retry) if it fails */
export function RecordGate<T>({ state: { data, error, reload }, notFound, back: [backPath, backLabel], children }: GateProps<T>) {
  if (data !== undefined) return <>{children(data)}</>
  if (error) {
    const missing = error instanceof ApiError && error.status === 404
    return (
      <div className='flex flex-wrap items-center gap-2 border border-dashed p-3 text-sm'>
        <span className={missing ? undefined : 'text-destructive'}>{missing ? notFound : errorMessage(error)}</span>
        <div className='ml-auto flex gap-2'>
          {!missing && (
            <Button variant='outline' size='sm' onClick={reload}>
              <ArrowClockwiseIcon data-icon='inline-start' />
              {t('common.retry')}
            </Button>
          )}
          <Button variant='outline' size='sm' nativeButton={false} render={<a href={`#${backPath}`} />}>
            <ArrowLeftIcon data-icon='inline-start' />
            {backLabel}
          </Button>
        </div>
      </div>
    )
  }
  return (
    <div className='space-y-4'>
      <Skeleton className='h-10 w-1/3' />
      <Skeleton className='h-64' />
    </div>
  )
}

/** Label / value pairs; pairs without a value (null, undefined, '') are left out */
export function PropList({ items }: { items: [string, React.ReactNode][] }) {
  const shown = items.filter(([, value]) => value !== null && value !== undefined && value !== '' && value !== false)
  return (
    <dl className='grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm'>
      {shown.map(([label, value]) => (
        <div key={label} className='contents'>
          <dt className='text-muted-foreground'>{label}</dt>
          <dd className='min-w-0'>{value}</dd>
        </div>
      ))}
    </dl>
  )
}
