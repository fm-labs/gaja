import type React from 'react'
import { CopyIcon, FilesIcon, GaugeIcon, ShapesIcon } from '@phosphor-icons/react'

import { ViewsNav } from '@/apps/dms/views-nav'

export type NavItem = {
  title: string
  path: string
  icon: React.ReactNode
  /** shown below the item (sub items), e.g. the DMS views below "Dokumente" */
  sub?: React.ReactNode
}

export type NavGroup = {
  label?: string
  items: NavItem[]
}

/** Sidebar navigation; also gives the breadcrumbs their labels */
export const navGroups: NavGroup[] = [
  {
    items: [
      { title: 'Dokumente', path: '/dokumente', icon: <FilesIcon />, sub: <ViewsNav /> },
      { title: 'Dokumenttypen', path: '/dokumenttypen', icon: <ShapesIcon /> },
      { title: 'Duplikate', path: '/duplikate', icon: <CopyIcon /> },
      { title: 'Datenqualität', path: '/datenqualitaet', icon: <GaugeIcon /> },
    ],
  },
]

export const navSecondary: NavItem[] = []

const allItems = [...navGroups.flatMap((g) => g.items), ...navSecondary]

/** The nav item a path belongs to: the longest matching prefix */
export const activeNavPath = (path: string) => {
  let best: string | null = null
  for (const item of allItems) {
    const hit = item.path === '/' ? path === '/' : path === item.path || path.startsWith(item.path + '/')
    if (hit && (best === null || item.path.length > best.length)) best = item.path
  }
  return best
}

/** Labels of path segments that are not nav items (tabs, sub pages) */
const segmentLabels: Record<string, string> = {}

export type Crumb = { label: string; path: string }

/** Breadcrumbs for a path, e.g. /dokumente/12 → Dokumente › 12 */
export const breadcrumbs = (path: string): Crumb[] => {
  if (path === '/') return [{ label: 'Dokumente', path: '/' }]
  const segments = path.split('/').filter(Boolean)
  return segments.map((segment, i) => {
    const sub = '/' + segments.slice(0, i + 1).join('/')
    const item = allItems.find((it) => it.path === sub)
    return { label: item?.title ?? segmentLabels[segment] ?? decodeURIComponent(segment), path: sub }
  })
}
