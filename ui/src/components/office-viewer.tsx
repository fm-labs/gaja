// Office files (Word, Excel, PowerPoint, OpenDocument, RTF, CSV…) drawn in the browser by office-engine: parsed in a
// web worker, read with Range requests where the server supports them. View only; its texts in the UI language
// (its own are English)
import { useTheme } from 'next-themes'
import { DocViewer } from '@p10node/office-engine'
import { de } from '@p10node/office-engine/locales/de'

import { intlLocale, locale } from '@/i18n'
import type { ViewerProps } from '@/lib/file-viewers'
import { cn } from '@/lib/utils'

export function OfficeViewer({ src, name, title, className }: ViewerProps) {
  const { resolvedTheme } = useTheme()
  return (
    <div role='document' aria-label={title} className={cn('overflow-hidden', className)}>
      <DocViewer
        src={src}
        name={name}
        style={{ height: '100%' }}
        theme={resolvedTheme === 'dark' ? 'dark' : 'light'}
        strings={locale() === 'de' ? de : undefined}
        locale={intlLocale()}
        allowEdit={false}
        allowSave={false}
        allowOpen={false}
        fileMenu={false}
        comments={false}
        captureSelectAll={false}
      />
    </div>
  )
}
