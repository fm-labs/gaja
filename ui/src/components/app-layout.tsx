import type React from 'react'

import { AppSidebar } from '@/components/app-sidebar'
import { SiteHeader } from '@/components/site-header'
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar'

/**
 * App chrome: sidebar, header with breadcrumbs, content.
 * Every route wraps its page in it; React keeps it mounted between routes, as it stays the same element type.
 */
export function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <SidebarProvider>
      <AppSidebar />
      {/* min-w-0: wide content (tables) scrolls inside the page instead of widening it */}
      <SidebarInset className='min-w-0'>
        <SiteHeader />
        <div className='flex flex-1 flex-col gap-6 p-4 lg:p-6'>{children}</div>
      </SidebarInset>
    </SidebarProvider>
  )
}
