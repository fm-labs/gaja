import { ThemeProvider } from 'next-themes'

import AppRouter from '@/app-router'
import { Toaster } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'

function App() {
  return (
    <ThemeProvider attribute='class' defaultTheme='system' enableSystem disableTransitionOnChange>
      <TooltipProvider>
        <AppRouter />
        <Toaster />
      </TooltipProvider>
    </ThemeProvider>
  )
}

export default App
