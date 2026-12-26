import React from 'react'
import { useTheme } from 'next-themes'
import { GlobeIcon, MoonIcon, SunIcon } from '@phosphor-icons/react'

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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Separator } from '@/components/ui/separator'
import { SidebarTrigger } from '@/components/ui/sidebar'
import { useRoute } from '@/features/routing/route-context.ts'
import { changeLocale, type Locale, locale, LOCALES, t } from '@/i18n'

/** The UI language: a choice reloads the page in it */
function LanguageMenu() {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant='ghost' size='icon' title={t('header.language')} />}>
        <GlobeIcon />
        <span className='sr-only'>{t('header.language')}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align='end'>
        <DropdownMenuRadioGroup value={locale()} onValueChange={(v) => changeLocale(v as Locale)}>
          {(Object.entries(LOCALES) as [Locale, string][]).map(([value, name]) => (
            <DropdownMenuRadioItem key={value} value={value} lang={value}>
              {name}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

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
        <div className='ml-auto' />
        <LanguageMenu />
        <Button
          variant='ghost'
          size='icon'
          onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
        >
          {resolvedTheme === 'dark' ? <SunIcon /> : <MoonIcon />}
          <span className='sr-only'>{t('header.theme')}</span>
        </Button>
      </div>
    </header>
  )
}
