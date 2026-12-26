import type React from 'react'

import type { NavItem } from '@/components/nav-items'
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from '@/components/ui/sidebar'

export function NavMain({
  label,
  items,
  active,
  ...props
}: {
  label?: string
  items: NavItem[]
  active: string | null
} & React.ComponentProps<typeof SidebarGroup>) {
  const { isMobile, setOpenMobile } = useSidebar()

  return (
    <SidebarGroup {...props}>
      {label && <SidebarGroupLabel>{label}</SidebarGroupLabel>}
      <SidebarGroupContent>
        <SidebarMenu>
          {items.map((item) => (
            <SidebarMenuItem key={item.path}>
              <SidebarMenuButton
                tooltip={item.title}
                isActive={item.path === active}
                // the mobile sheet closes once a page is picked
                render={<a href={'#' + item.path} onClick={() => isMobile && setOpenMobile(false)} />}
              >
                {item.icon}
                <span>{item.title}</span>
              </SidebarMenuButton>
              {item.sub}
            </SidebarMenuItem>
          ))}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  )
}
