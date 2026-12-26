// The ingest of the configured folders (GET / POST /api/v1/ingest): its status, polled while it runs; start / cancel;
// the result as a toast, then the lists reload
import React from 'react'
import { toast } from 'sonner'

import { api, errorMessage, invalidate, useApi } from '@/lib/api'
import { INGEST_POLL_MS, ingestResult, type IngestStatus } from './ingest'

const PATH = '/api/v1/ingest'

/** The ingest status, polled while it runs; start / cancel it; the result as a toast (also of one started elsewhere) */
export function useIngest() {
  const { data: status, reload } = useApi<IngestStatus>(PATH)
  const [busy, setBusy] = React.useState(false)
  // a running ingest seen (or started here): its result is shown when it is done
  const watching = React.useRef(false)
  // reload is a new function on every render: polled through the ref, so only a new status restarts the timer
  const reloadRef = React.useRef(reload)
  React.useEffect(() => {
    reloadRef.current = reload
  })

  React.useEffect(() => {
    if (!status) return
    if (status.running) {
      watching.current = true
      const timer = setTimeout(() => reloadRef.current(), INGEST_POLL_MS)
      return () => clearTimeout(timer)
    }
    if (watching.current) {
      watching.current = false
      const { level, message } = ingestResult(status)
      toast[level](message)
      invalidate() // the lists, the tags, …
    }
  }, [status])

  const run = async (path: string) => {
    setBusy(true)
    try {
      await api<IngestStatus>(path, { method: 'POST' })
      if (path === PATH) watching.current = true
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusy(false)
      reload()
    }
  }
  return { status, busy, start: () => run(PATH), cancel: () => run(`${PATH}/cancel`) }
}

export type Ingest = ReturnType<typeof useIngest>
