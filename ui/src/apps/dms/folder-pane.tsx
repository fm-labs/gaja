// The folder tree beside the documents list: a click on a folder filters the list by it (with its subfolders),
// "All folders" removes the filter; the numbers count the documents in a folder and its subfolders
import React from 'react'
import { CaretRightIcon, FolderIcon, FolderOpenIcon, FoldersIcon } from '@phosphor-icons/react'

import { t } from '@/i18n'
import { fmtNumber } from '@/lib/format'
import { cn } from '@/lib/utils'
import { ancestorsOf, buildFolderTree, type DmsFolder, type FolderNode } from './folder-tree'

type Props = {
  /** undefined while loading */
  folders: DmsFolder[] | undefined
  /** the selected folder, '' = all */
  value: string
  onChange: (dir: string) => void
  className?: string
}

const rowClass = 'flex w-full min-w-0 items-center gap-1.5 px-1.5 py-1 text-left text-sm hover:bg-muted'

function Count({ n }: { n: number }) {
  return <span className='ml-auto shrink-0 pl-2 text-xs text-muted-foreground tabular-nums'>{fmtNumber(n)}</span>
}

type TreeProps = {
  nodes: FolderNode[]
  depth: number
  value: string
  isOpen: (path: string) => boolean
  onToggle: (path: string) => void
  onChange: (dir: string) => void
}

function FolderList({ nodes, depth, value, isOpen, onToggle, onChange }: TreeProps) {
  return (
    <ul role={depth === 0 ? 'tree' : 'group'} aria-label={depth === 0 ? t('documents.folders') : undefined}>
      {nodes.map((node) => {
        const open = node.children.length > 0 && isOpen(node.path)
        const selected = node.path === value
        const Icon = open ? FolderOpenIcon : FolderIcon
        return (
          <li key={node.path} role='treeitem' aria-expanded={node.children.length ? open : undefined} aria-selected={selected}>
            <div className={cn('flex items-center', selected && 'bg-muted font-medium')} style={{ paddingLeft: `${depth * 0.75}rem` }}>
              {node.children.length > 0 ? (
                <button
                  type='button'
                  className='flex size-5 shrink-0 items-center justify-center text-muted-foreground hover:text-foreground'
                  aria-label={open ? t('documents.collapseFolder', { name: node.name }) : t('documents.expandFolder', { name: node.name })}
                  onClick={() => onToggle(node.path)}
                >
                  <CaretRightIcon className={cn('size-3 transition-transform', open && 'rotate-90')} />
                </button>
              ) : (
                <span className='size-5 shrink-0' />
              )}
              <button type='button' className={cn(rowClass, 'pl-0.5')} title={node.path} onClick={() => onChange(node.path)}>
                <Icon className='size-4 shrink-0 text-muted-foreground' weight={selected ? 'fill' : 'regular'} />
                <span className='truncate'>{node.name}</span>
                <Count n={node.total} />
              </button>
            </div>
            {open && <FolderList nodes={node.children} depth={depth + 1} value={value} isOpen={isOpen} onToggle={onToggle} onChange={onChange} />}
          </li>
        )
      })}
    </ul>
  )
}

export function FolderPane({ folders, value, onChange, className }: Props) {
  const tree = React.useMemo(() => buildFolderTree(folders ?? []), [folders])
  const total = tree.reduce((n, node) => n + node.total, 0)
  // open by default: the top folders and the folders down to the selected one; a click on the caret flips that
  const defaults = React.useMemo(() => new Set([...tree.map((n) => n.path), ...ancestorsOf(tree, value).slice(0, -1)]), [tree, value])
  const [flipped, setFlipped] = React.useState<ReadonlySet<string>>(new Set())
  const isOpen = (path: string) => defaults.has(path) !== flipped.has(path)
  const toggle = (path: string) =>
    setFlipped((prev) => {
      const next = new Set(prev)
      if (!next.delete(path)) next.add(path)
      return next
    })
  return (
    <nav aria-label={t('documents.folders')} className={cn('border', className)}>
      <div className='border-b px-2.5 py-2 text-xs font-medium tracking-wide text-muted-foreground uppercase'>{t('documents.folders')}</div>
      <div className='min-h-0 flex-1 overflow-auto p-1'>
        <button
          type='button'
          className={cn(rowClass, 'pl-1.5', value === '' && 'bg-muted font-medium')}
          aria-pressed={value === ''}
          onClick={() => onChange('')}
        >
          <FoldersIcon className='size-4 shrink-0 text-muted-foreground' />
          <span className='truncate'>{t('documents.allFolders')}</span>
          {folders && <Count n={total} />}
        </button>
        {folders && tree.length === 0 && <p className='px-1.5 py-1 text-sm text-muted-foreground'>{t('documents.noFolders')}</p>}
        <FolderList nodes={tree} depth={0} value={value} isOpen={isOpen} onToggle={toggle} onChange={onChange} />
      </div>
    </nav>
  )
}
