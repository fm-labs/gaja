import React from 'react'

import { useRoute } from '@/features/routing/route-context.ts'

/** The query part of the route (`#/protokolle?q=…`) as URLSearchParams */
export const useQueryParams = () => {
  const { location } = useRoute()
  return React.useMemo(() => new URLSearchParams(location.split('?')[1] ?? ''), [location])
}
