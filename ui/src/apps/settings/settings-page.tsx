// The settings: document types, tag rules (gaja-tag) and views, one tab each; the tab is in the route
// (`/settings/tag-rules`), `/settings` shows the first
import { PageHeader } from '@/components/page-header'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useRoute } from '@/features/routing/route-context.ts'
import { t } from '@/i18n'
import { TagRulesSection } from './tag-rules-section'
import { TypesSection } from './types-section'
import { ViewsSection } from './views-section'

/** The tabs by their route segment */
const TABS = {
  types: { label: () => t('nav.types'), Section: TypesSection },
  'tag-rules': { label: () => t('settings.rules'), Section: TagRulesSection },
  views: { label: () => t('settings.views'), Section: ViewsSection },
}

type Tab = keyof typeof TABS

export const SETTINGS_PATH = '/settings'

const isTab = (v: string | undefined): v is Tab => !!v && v in TABS

export function SettingsPage() {
  const { params } = useRoute()
  const tab: Tab = isTab(params?.tab) ? params.tab : 'types'
  const { Section } = TABS[tab]
  return (
    <>
      <PageHeader title={t('settings.title')} description={t('settings.description')} />
      <Tabs value={tab} onValueChange={(v) => (window.location.hash = `${SETTINGS_PATH}/${String(v)}`)}>
        <TabsList variant='line'>
          {(Object.keys(TABS) as Tab[]).map((key) => (
            <TabsTrigger key={key} value={key}>
              {TABS[key].label()}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <Section />
    </>
  )
}
