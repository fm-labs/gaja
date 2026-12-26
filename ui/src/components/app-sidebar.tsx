import type React from 'react'

import { NavMain } from '@/components/nav-main'
import { activeNavPath, navGroups, navSecondary } from '@/components/nav-items'
import {
  Sidebar,
  SidebarContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuItem,
  SidebarRail,
} from '@/components/ui/sidebar'
import { useRoute } from '@/features/routing/route-context.ts'

export function AppSidebar({ ...props }: React.ComponentProps<typeof Sidebar>) {
  const { location } = useRoute()
  const active = activeNavPath(location.split('?')[0] || '/')

  return (
    <Sidebar collapsible='icon' {...props}>
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            {/* the app title; hidden when the sidebar is collapsed to icons */}
            <a href='#/' className='block px-2 py-1.5 text-xl font-semibold tracking-tight group-data-[collapsible=icon]:hidden'>
              Gaja
            </a>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        {navGroups.map((group, i) => (
          <NavMain key={i} label={group.label} items={group.items} active={active} />
        ))}
        <NavMain items={navSecondary} active={active} className='mt-auto' />
      </SidebarContent>
      <SidebarRail />
    </Sidebar>
  )
}
