import { Button } from '@/components/ui/button'
import { t } from '@/i18n'

export function NotFoundError() {
  return (
    <div className='h-svh'>
      <div className='m-auto flex h-full w-full flex-col items-center justify-center gap-2'>
        <h1 className='text-[7rem] leading-tight font-bold'>404</h1>
        <span className='font-medium'>{t('notFound.title')}</span>
        <p className='max-w-sm text-center text-muted-foreground'>{t('notFound.text')}</p>
        <div className='mt-6 flex gap-4'>
          <Button variant='outline' onClick={() => history.go(-1)}>
            {t('notFound.back')}
          </Button>
          <Button nativeButton={false} render={<a href='#/' />}>
            {t('notFound.home')}
          </Button>
        </div>
      </div>
    </div>
  )
}
