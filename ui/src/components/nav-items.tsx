import type React from 'react'
import { CopyIcon, FilesIcon, GaugeIcon, GearIcon } from '@phosphor-icons/react'

import { ViewsNav } from '@/apps/dms/views-nav'
import { t } from '@/i18n'

export type NavItem = {
  title: string
  path: string
  icon: React.ReactNode
  /** shown below the item (sub items), e.g. the DMS views below "Documents" */
  sub?: React.ReactNode
}

export type NavGroup = {
  label?: string
  items: NavItem[]
}

/** Sidebar navigation; also gives the breadcrumbs their labels (in the UI language: a language change reloads the page) */
export const navGroups: NavGroup[] = [
  {
    items: [
      { title: t('nav.documents'), path: '/documents', icon: <FilesIcon />, sub: <ViewsNav /> },
      { title: t('nav.duplicates'), path: '/duplicates', icon: <CopyIcon /> },
    ],
  },
]

/** At the bottom of the sidebar */
export const navSecondary: NavItem[] = [
  { title: t('nav.quality'), path: '/data-quality', icon: <GaugeIcon /> },
  { title: t('settings.title'), path: '/settings', icon: <GearIcon /> },
]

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
const segmentLabels: Record<string, string> = {
  types: t('nav.types'),
  'tag-rules': t('settings.rules'),
  views: t('settings.views'),
}

export type Crumb = { label: string; path: string }

/** Breadcrumbs for a path, e.g. /documents/12 → Documents › 12 */
export const breadcrumbs = (path: string): Crumb[] => {
  if (path === '/') return [{ label: t('nav.documents'), path: '/' }]
  const segments = path.split('/').filter(Boolean)
  return segments.map((segment, i) => {
    const sub = '/' + segments.slice(0, i + 1).join('/')
    const item = allItems.find((it) => it.path === sub)
    return { label: item?.title ?? segmentLabels[segment] ?? decodeURIComponent(segment), path: sub }
  })
}
