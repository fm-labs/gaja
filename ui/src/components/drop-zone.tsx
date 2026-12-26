// An area that takes files dropped onto it (from the desktop), with a dashed outline while dragging over it
import React from 'react'

import { t } from '@/i18n'
import { cn } from '@/lib/utils'

const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files')

export function DropZone({
  onFiles,
  disabled = false,
  hint = t('dropZone.hint'),
  className,
  children,
}: {
  onFiles: (files: File[]) => void
  disabled?: boolean
  /** shown while dragging over the area */
  hint?: string
  className?: string
  children: React.ReactNode
}) {
  const [over, setOver] = React.useState(false)
  // dragenter / dragleave fire for every child: count them
  const depth = React.useRef(0)

  if (disabled) return <div className={className}>{children}</div>
  return (
    <div
      className={cn('relative', className)}
      onDragEnter={(e) => {
        if (!hasFiles(e)) return
        e.preventDefault()
        depth.current++
        setOver(true)
      }}
      onDragOver={(e) => {
        if (hasFiles(e)) e.preventDefault()
      }}
      onDragLeave={() => {
        depth.current = Math.max(0, depth.current - 1)
        if (depth.current === 0) setOver(false)
      }}
      onDrop={(e) => {
        if (!hasFiles(e)) return
        e.preventDefault()
        depth.current = 0
        setOver(false)
        onFiles(Array.from(e.dataTransfer.files))
      }}
    >
      {children}
      {over && (
        <div className='pointer-events-none absolute inset-0 z-10 flex items-center justify-center border-2 border-dashed border-primary bg-background/80 text-sm font-medium'>
          {hint}
        </div>
      )}
    </div>
  )
}
