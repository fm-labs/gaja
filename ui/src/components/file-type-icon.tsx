// A file type icon (SVG): a page with a folded corner and a colored band with the extension; the color by the kind of
// file (lib/file-types). The size comes from the className (height; the width follows, 4:5)
import { type FileKind, fileTypeOf } from '@/lib/file-types'
import { cn } from '@/lib/utils'

const COLORS: Record<FileKind, string> = {
  pdf: '#e5484d',
  text: '#3e63dd',
  sheet: '#30a46c',
  slides: '#f76b15',
  image: '#8e4ec6',
  archive: '#d69e00',
  mail: '#0090ff',
  plain: '#6b7280',
  other: '#8b8d98',
}

export function FileTypeIcon({ name, className }: { name: string; className?: string }) {
  const { kind, label } = fileTypeOf(name)
  const color = COLORS[kind]
  return (
    <svg viewBox='0 0 32 40' aria-hidden className={cn('h-8 w-auto shrink-0', className)}>
      {/* the page */}
      <path
        d='M5 .75h16.5l9.75 9.75V35A4.25 4.25 0 0 1 27 39.25H5A4.25 4.25 0 0 1 .75 35V5A4.25 4.25 0 0 1 5 .75Z'
        className='fill-background'
        stroke={color}
        strokeWidth='1.5'
      />
      {/* the folded corner */}
      <path d='M21.5.75V7a3.5 3.5 0 0 0 3.5 3.5h6.25' fill={color} fillOpacity='.25' stroke={color} strokeWidth='1.5' strokeLinejoin='round' />
      {/* text lines */}
      <path d='M6 9h10M6 13.5h18' stroke={color} strokeOpacity='.35' strokeWidth='1.5' strokeLinecap='round' />
      {label && (
        <>
          <rect x='0' y='19' width='26' height='12' rx='2' fill={color} />
          <text x='13' y='27.6' textAnchor='middle' fill='#fff' fontSize={label.length > 3 ? 7 : 8} fontWeight='700' letterSpacing='.2'>
            {label}
          </text>
        </>
      )}
    </svg>
  )
}
