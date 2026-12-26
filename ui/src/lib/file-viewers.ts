// The viewers a file can be shown with, by its extension: a file may have several (e.g. a PDF in the PDF viewer and,
// later, in an annotator); the first one is the default. The viewers are loaded on first use (own chunks); shown with
// components/file-view
import React from 'react'

import { extOf } from '@/lib/file-types'

export type ViewerProps = {
  /** URL of the file's content */
  src: string
  /** file name; its extension tells the format (the URL has none) */
  name: string
  /** accessible name of the view */
  title: string
  /** sizes the view: it needs a height */
  className?: string
}

export type FileViewer = {
  id: string
  /** tab label */
  label: string
  /** extensions it shows, lower case, without the dot */
  exts: readonly string[]
  Component: React.ComponentType<ViewerProps>
}

const PdfViewer = React.lazy(() => import('@/components/pdf-viewer').then((m) => ({ default: m.PdfViewer })))
const OfficeViewer = React.lazy(() => import('@/components/office-viewer').then((m) => ({ default: m.OfficeViewer })))

export const VIEWERS: readonly FileViewer[] = [
  { id: 'pdf', label: 'PDF', exts: ['pdf'], Component: PdfViewer },
  {
    id: 'office',
    label: 'Office',
    exts: [
      ...['doc', 'docx', 'odt', 'rtf', 'pages'],
      ...['xls', 'xlsx', 'ods', 'csv', 'tsv', 'numbers'],
      ...['ppt', 'pptx', 'odp', 'key'],
      ...['vsdx', 'eml', 'msg', 'txt', 'md'],
    ],
    Component: OfficeViewer,
  },
]

/** The viewers of a file name, the default first; none for a format no viewer shows */
export const viewersFor = (name: string): FileViewer[] => {
  const ext = extOf(name)
  return VIEWERS.filter((v) => v.exts.includes(ext))
}
