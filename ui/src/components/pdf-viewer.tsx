// A PDF drawn with pdf.js: its pages one below the other, fit to the width, each drawn when it scrolls near the view.
// Unlike the browser's own viewer (a plugin) it also works in a sandboxed frame, e.g. the app embedded in the Tauri shell.
import React from 'react'
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'

import { Spinner } from '@/components/ui/spinner'
import { t } from '@/i18n'
import { cn } from '@/lib/utils'

/** pdf.js and its worker, loaded on first use (own chunks) */
let pdfjsLoad: Promise<typeof import('pdfjs-dist')> | undefined
const loadPdfjs = () =>
  (pdfjsLoad ??= Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]).then(([pdfjs, worker]) => {
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default
    return pdfjs
  }))

/** The width of the element's content box; 0 while hidden (e.g. in an inactive tab) */
function useWidth(ref: React.RefObject<HTMLElement | null>) {
  const [width, setWidth] = React.useState(0)
  React.useEffect(() => {
    if (!ref.current) return
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)))
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [ref])
  return width
}

export function PdfViewer({ src, title, className }: { src: string; title: string; className?: string }) {
  const scroller = React.useRef<HTMLDivElement>(null)
  const pages = React.useRef<HTMLDivElement>(null)
  const width = useWidth(pages)
  // the loaded document or the failure, for the src it was loaded from (a new src shows the spinner again)
  const [loaded, setLoaded] = React.useState<{ src: string; pdf?: PDFDocumentProxy; error?: boolean }>()
  const pdf = loaded?.src === src ? loaded.pdf : undefined
  const error = loaded?.src === src && loaded.error

  React.useEffect(() => {
    let cancelled = false
    let destroy: (() => Promise<void>) | undefined
    loadPdfjs()
      .then((pdfjs) => {
        if (cancelled) return
        const task = pdfjs.getDocument({ url: src })
        destroy = () => task.destroy()
        return task.promise
      })
      .then((doc) => !cancelled && doc && setLoaded({ src, pdf: doc }))
      .catch(() => !cancelled && setLoaded({ src, error: true }))
    return () => {
      cancelled = true
      void destroy?.()
    }
  }, [src])

  return (
    <div ref={scroller} role='document' aria-label={title} className={cn('overflow-auto bg-muted', className)}>
      <div ref={pages} className='flex min-h-full flex-col gap-2 p-2'>
        {error ? (
          <p className='m-auto text-sm text-muted-foreground'>PDF konnte nicht geladen werden.</p>
        ) : !pdf ? (
          <Spinner className='m-auto' />
        ) : (
          Array.from({ length: pdf.numPages }, (_, i) => <PdfPage key={i} pdf={pdf} number={i + 1} width={width} root={scroller} />)
        )}
      </div>
    </div>
  )
}

/** One page: a placeholder of its size until it comes near the view, then drawn (again when the width changes) */
function PdfPage({ pdf, number, width, root }: { pdf: PDFDocumentProxy; number: number; width: number; root: React.RefObject<HTMLDivElement | null> }) {
  const canvas = React.useRef<HTMLCanvasElement>(null)
  const [page, setPage] = React.useState<PDFPageProxy | null>(null)
  const [visible, setVisible] = React.useState(false)

  React.useEffect(() => {
    let cancelled = false
    pdf.getPage(number).then(
      (p) => !cancelled && setPage(p),
      () => {},
    )
    return () => {
      cancelled = true
    }
  }, [pdf, number])

  // drawn once it comes within a view's height, kept afterwards
  React.useEffect(() => {
    const el = canvas.current
    if (!el || visible) return
    const observer = new IntersectionObserver(([entry]) => entry.isIntersecting && setVisible(true), { root: root.current, rootMargin: '100% 0px' })
    observer.observe(el)
    return () => observer.disconnect()
  }, [root, visible])

  const base = React.useMemo(() => page?.getViewport({ scale: 1 }), [page])

  React.useEffect(() => {
    if (!page || !base || !visible || !width || !canvas.current) return
    const ratio = window.devicePixelRatio || 1
    const viewport = page.getViewport({ scale: (width / base.width) * ratio })
    canvas.current.width = Math.floor(viewport.width)
    canvas.current.height = Math.floor(viewport.height)
    const task = page.render({ canvas: canvas.current, viewport })
    // a cancelled render (new width, unmount) rejects: nothing to show
    task.promise.catch(() => {})
    return () => task.cancel()
  }, [page, base, visible, width])

  return (
    <canvas
      ref={canvas}
      aria-label={t('viewer.page', { number })}
      className='w-full bg-white shadow-sm'
      style={{ aspectRatio: base ? `${base.width} / ${base.height}` : '1 / 1.414' }}
    />
  )
}
