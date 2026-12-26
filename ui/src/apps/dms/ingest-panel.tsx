// The ingest of the configured folders, started from the document list (POST /api/v1/ingest): the header button,
// the progress while it runs (state: use-ingest)
import { ArrowsClockwiseIcon, XIcon } from '@phosphor-icons/react'

import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { Spinner } from '@/components/ui/spinner'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { fmtDateTime } from '@/lib/format'
import { fileNameOf, ingestPercent, ingestProgressText } from './ingest'
import type { Ingest } from './use-ingest'

/** The header action: import the configured folders (disabled without one, or while an ingest runs) */
export function IngestButton({ ingest: { status, busy, start } }: { ingest: Ingest }) {
  const running = status?.running ?? false
  const dirs = status?.dirs ?? []
  const button = (
    <Button disabled={!status || busy || running || dirs.length === 0} onClick={start}>
      {busy || running ? <Spinner data-icon='inline-start' /> : <ArrowsClockwiseIcon data-icon='inline-start' />}
      Ordner importieren
    </Button>
  )
  if (!status) return button
  return (
    <Tooltip>
      {/* a disabled button gets no pointer events: the tooltip is on its wrapper */}
      <TooltipTrigger render={<span />}>{button}</TooltipTrigger>
      <TooltipContent className='max-w-sm'>
        {dirs.length === 0 ? (
          <>Kein Importordner eingerichtet (GAJA_INGEST_DIRS bzw. gaja-server --ingest-dir).</>
        ) : (
          <>
            Neue und geänderte Dateien importieren aus: {dirs.join(', ')}
            {status.finished_at && !running && <span className='block'>Letzter Import: {fmtDateTime(status.finished_at)}</span>}
          </>
        )}
      </TooltipContent>
    </Tooltip>
  )
}

/** The progress of the running ingest (nothing otherwise), with its cancel button */
export function IngestProgress({ ingest: { status, busy, cancel } }: { ingest: Ingest }) {
  if (!status?.running) return null
  return (
    <div className='flex flex-wrap items-center gap-x-4 gap-y-2 border p-3 text-sm' role='status'>
      <div className='min-w-0 flex-1 space-y-2'>
        <div className='flex flex-wrap items-baseline gap-x-2'>
          <span className='font-medium'>Import läuft</span>
          <span className='text-muted-foreground'>{ingestProgressText(status)}</span>
          {status.error_count > 0 && <span className='text-destructive'>{status.error_count.toLocaleString('de-AT')} Fehler</span>}
        </div>
        <Progress value={ingestPercent(status) ?? null} aria-label='Importfortschritt' />
        {status.current && (
          <p className='truncate text-xs text-muted-foreground' title={status.current}>
            {fileNameOf(status.current)}
          </p>
        )}
      </div>
      <Button variant='outline' size='sm' disabled={busy || status.cancelled} onClick={cancel}>
        <XIcon data-icon='inline-start' />
        Abbrechen
      </Button>
    </div>
  )
}
