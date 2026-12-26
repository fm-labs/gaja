// Markdown (with GitHub tables, task lists, strikethrough) as React elements in the app's type styles; raw HTML in the
// text is not rendered, so text of unknown origin (e.g. extracted from documents) is safe to show
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { cn } from '@/lib/utils'

/** The props for the element: without the syntax tree node (not a DOM attribute), with the classes merged */
function own<P extends { node?: unknown; className?: string }>({ node, ...props }: P, className?: string) {
  void node
  return { ...props, className: cn(className, props.className) }
}

const COMPONENTS: Components = {
  h1: (p) => <h1 {...own(p, 'mt-6 text-lg font-semibold first:mt-0')} />,
  h2: (p) => <h2 {...own(p, 'mt-5 text-base font-semibold first:mt-0')} />,
  h3: (p) => <h3 {...own(p, 'mt-4 font-semibold first:mt-0')} />,
  h4: (p) => <h4 {...own(p, 'mt-4 font-medium first:mt-0')} />,
  p: (p) => <p {...own(p, 'mt-2 first:mt-0')} />,
  ul: (p) => <ul {...own(p, 'mt-2 list-disc pl-5')} />,
  ol: (p) => <ol {...own(p, 'mt-2 list-decimal pl-5')} />,
  li: (p) => <li {...own(p, 'mt-0.5')} />,
  a: (p) => <a {...own(p, 'underline underline-offset-2')} target='_blank' rel='noopener noreferrer' />,
  blockquote: (p) => <blockquote {...own(p, 'mt-2 border-l-2 pl-3 text-muted-foreground')} />,
  hr: () => <hr className='my-4' />,
  code: (p) => <code {...own(p, 'bg-muted px-1 font-mono text-xs')} />,
  pre: (p) => <pre {...own(p, 'mt-2 overflow-x-auto bg-muted p-2 [&_code]:p-0')} />,
  // images would be fetched from wherever the text points: shown as their description only
  img: ({ alt }) => (alt ? <span className='text-muted-foreground'>[{alt}]</span> : null),
  table: (p) => <Table {...own(p, 'mt-2 border')} />,
  thead: (p) => <TableHeader {...own(p)} />,
  tbody: (p) => <TableBody {...own(p)} />,
  tr: (p) => <TableRow {...own(p)} />,
  th: (p) => <TableHead {...own(p, 'border-r last:border-r-0')} />,
  td: (p) => <TableCell {...own(p, 'border-r align-top whitespace-normal last:border-r-0')} />,
}

export function Markdown({ text, className }: { text: string; className?: string }) {
  return (
    <div className={cn('text-sm/relaxed break-words', className)}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={COMPONENTS}>
        {text}
      </ReactMarkdown>
    </div>
  )
}
