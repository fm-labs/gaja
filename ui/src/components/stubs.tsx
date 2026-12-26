// Temporary: placeholder content for pages not implemented yet. Remove once all pages are ported.
import type React from 'react'
import { HammerIcon, MagnifyingGlassIcon } from '@phosphor-icons/react'

import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { cn } from '@/lib/utils'

/** "Coming in phase x" box */
export function Placeholder({ phase, children, className }: { phase: string; children?: React.ReactNode; className?: string }) {
  return (
    <Empty className={cn('border border-dashed', className)}>
      <EmptyHeader>
        <EmptyMedia variant='icon'>
          <HammerIcon />
        </EmptyMedia>
        <EmptyTitle>Noch nicht umgesetzt</EmptyTitle>
        <EmptyDescription>
          {children ?? 'Diese Seite'} kommt in Phase {phase}.
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  )
}

/** Search field + table with skeleton rows */
export function ListStub({ columns, rows = 8, search = 'Suchen…' }: { columns: string[]; rows?: number; search?: string }) {
  return (
    <div className='space-y-3'>
      <div className='relative max-w-sm'>
        <MagnifyingGlassIcon className='absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground' />
        <Input placeholder={search} className='pl-8' />
      </div>
      <div className='border'>
        <Table>
          <TableHeader>
            <TableRow>
              {columns.map((c) => (
                <TableHead key={c}>{c}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {Array.from({ length: rows }, (_, r) => (
              <TableRow key={r}>
                {columns.map((c, i) => (
                  <TableCell key={c}>
                    <Skeleton className={cn('h-4', i === 0 ? 'w-40' : 'w-20')} />
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  )
}

/** Label / value pairs with skeleton values */
export function FieldsStub({ labels }: { labels: string[] }) {
  return (
    <dl className='grid gap-x-6 gap-y-4 sm:grid-cols-2'>
      {labels.map((l) => (
        <div key={l} className='space-y-1.5'>
          <dt className='text-xs text-muted-foreground'>{l}</dt>
          <dd>
            <Skeleton className='h-4 w-3/4' />
          </dd>
        </div>
      ))}
    </dl>
  )
}
