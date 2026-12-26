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
            {/* JPEG without transparency: on a light background in dark mode; hidden when collapsed */}
            <a
              href='#/'
              className='block rounded-md px-2 py-1.5 group-data-[collapsible=icon]:hidden _dark:bg-white'
            >
              <img src='/logo.png' alt='Gaja' className='h-8 w-auto' />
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
