// The DMS views (GET /api/v1/views) in the sidebar, below "Documents": each opens the document list filtered by it
import { SidebarMenuBadge, SidebarMenuSub, SidebarMenuSubButton, SidebarMenuSubItem, useSidebar } from '@/components/ui/sidebar'
import { useQueryParams } from '@/hooks/use-query-params'
import { useApi } from '@/lib/api'
import { fmtNumber } from '@/lib/format'
import { useRoute } from '@/features/routing/route-context.ts'
import type { DmsView } from './documents'

/** The route of the document list in a view */
const viewPath = (view: DmsView) => `/dokumente?ansicht=${encodeURIComponent(view.key)}`

export function ViewsNav() {
  const { location } = useRoute()
  const params = useQueryParams()
  const { isMobile, setOpenMobile } = useSidebar()
  // no views file (or an invalid one): no entries
  const views = useApi<DmsView[]>('/api/v1/views', { keep: true })
  if (!views.data?.length) return null
  const active = location.split('?')[0] === '/dokumente' ? params.get('ansicht') : null
  return (
    <SidebarMenuSub>
      {views.data.map((v) => (
        <SidebarMenuSubItem key={v.key}>
          <SidebarMenuSubButton
            isActive={v.key === active}
            title={v.description ?? v.name}
            className='pr-8'
            render={<a href={'#' + viewPath(v)} onClick={() => isMobile && setOpenMobile(false)} />}
          >
            <span>{v.name}</span>
          </SidebarMenuSubButton>
          <SidebarMenuBadge className='top-1'>{fmtNumber(v.document_count)}</SidebarMenuBadge>
        </SidebarMenuSubItem>
      ))}
    </SidebarMenuSub>
  )
}
