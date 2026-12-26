import React from 'react'
import { useTheme } from 'next-themes'
import { MoonIcon, SunIcon } from '@phosphor-icons/react'

import { breadcrumbs } from '@/components/nav-items'
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { SidebarTrigger } from '@/components/ui/sidebar'
import { useRoute } from '@/features/routing/route-context.ts'

export function SiteHeader() {
  const { location } = useRoute()
  const crumbs = breadcrumbs(location.split('?')[0] || '/')
  const { resolvedTheme, setTheme } = useTheme()

  return (
    <header className='sticky top-0 z-10 flex h-12 shrink-0 items-center gap-2 border-b bg-background'>
      <div className='flex w-full items-center gap-1 px-4 lg:gap-2 lg:px-6'>
        <SidebarTrigger className='-ml-1' />
        <Separator orientation='vertical' className='mx-2 h-4 data-vertical:self-auto' />
        <Breadcrumb>
          <BreadcrumbList>
            {crumbs.map((crumb, i) => (
              <React.Fragment key={crumb.path}>
                {i > 0 && <BreadcrumbSeparator />}
                <BreadcrumbItem className={i < crumbs.length - 1 ? 'hidden md:inline-flex' : undefined}>
                  {i < crumbs.length - 1 ? (
                    <BreadcrumbLink href={'#' + crumb.path}>{crumb.label}</BreadcrumbLink>
                  ) : (
                    <BreadcrumbPage>{crumb.label}</BreadcrumbPage>
                  )}
                </BreadcrumbItem>
              </React.Fragment>
            ))}
          </BreadcrumbList>
        </Breadcrumb>
        <Button
          variant='ghost'
          size='icon'
          className='ml-auto'
          onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
        >
          {resolvedTheme === 'dark' ? <SunIcon /> : <MoonIcon />}
          <span className='sr-only'>Hell / Dunkel</span>
        </Button>
      </div>
    </header>
  )
}
