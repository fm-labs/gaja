// A file in one of its viewers (lib/file-viewers), with a spinner while the viewer's code loads
import React from 'react'

import { Spinner } from '@/components/ui/spinner'
import type { FileViewer, ViewerProps } from '@/lib/file-viewers'
import { cn } from '@/lib/utils'

export function FileView({ viewer, ...props }: ViewerProps & { viewer: FileViewer }) {
  const { Component } = viewer
  return (
    <React.Suspense
      fallback={
        <div className={cn('flex bg-muted', props.className)}>
          <Spinner className='m-auto' />
        </div>
      }
    >
      <Component {...props} />
    </React.Suspense>
  )
}
