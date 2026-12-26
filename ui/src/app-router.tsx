import React from 'react'
import { mayNavigate } from '@/features/routing/navigation-guard.ts'
import {type Route, RouteContext, type RouteMatch } from '@/features/routing/route-context.ts'
import {NotFoundError} from "@/features/errors/not-found-error.tsx";
import { AppLayout } from '@/components/app-layout'
import { DokumentePage } from '@/apps/dms/dokumente-page'
import { DokumentPage } from '@/apps/dms/dokument-page'
import { DokumenttypenPage } from '@/apps/dms/dokumenttypen-page'
import { DatenqualitaetPage } from '@/apps/dms/datenqualitaet-page'
import { DuplikatePage } from '@/apps/dms/duplikate-page'

/** A page inside the app chrome (sidebar, header) */
const shell = (page: React.ReactNode) => <AppLayout>{page}</AppLayout>



const AppRouter = () => {

  //const queryParams = new URLSearchParams(window.location.search);
  //const routeQueryPath = queryParams.get('route');
  const [routePath, setRoutePath] = React.useState<string>(window.location.hash.replace('#', '') || '/')
  //const [routeMatch, setRouteMatch] = React.useState<Route | null>(null)

  console.log('>> AppRouter: current URL', window.location.href)
  //const routePath = window.location.hash.replace('#', '')
  console.log('>> AppRouter: current route path', routePath)

  // the route shown, to return to if it must not be left
  const currentPath = React.useRef(routePath)

  React.useEffect(() => {
    const handleHashChange = () => {
      const newPath = window.location.hash.replace('#', '')
      console.log('>> Hash changed to:', newPath)
      if (newPath === currentPath.current) return
      if (!mayNavigate(newPath)) {
        // not history.back(): it may have been the back button. Doesn't trigger a hashchange
        window.history.pushState(null, '', `#${currentPath.current}`)
        return
      }
      currentPath.current = newPath
      setRoutePath(newPath)
    }

    // Listen for hash changes
    window.addEventListener('hashchange', handleHashChange)

    // Cleanup listener on unmount
    return () => {
      window.removeEventListener('hashchange', handleHashChange)
    }
  }, [])

  const routes = React.useMemo(() => {
    const routes: Route[] = [
      // {
      //   path: '/',
      //   element: <LauncherPage />,
      // },
      { path: '/', element: shell(<DokumentePage />) },
      { path: '/dokumente', element: shell(<DokumentePage />) },
      { path: '/dokumente/:id', element: shell(<DokumentPage />) },
      { path: '/dokumenttypen', element: shell(<DokumenttypenPage />) },
      { path: '/duplikate', element: shell(<DuplikatePage />) },
      { path: '/datenqualitaet', element: shell(<DatenqualitaetPage />) },
    ]
    return routes
  }, [])

  const parseUrl = (url: string) => {
    const [path, queryString] = url.split('?')
    const queryParams = new URLSearchParams(queryString || '')
    return { path, queryParams }
  }

  const pathToRegex = (path: string) => {
    // split path, replace dynamic segments with regex groups, and join back
    const segments = path.split('/').map(segment => {
      if (segment.startsWith(':')) {
        return '([^/]+)' // capture group for dynamic segment
      }
      return segment
    })
    return new RegExp(`^${segments.join('/')}$`)
  }

  const match: RouteMatch | null = React.useMemo(() => {
    // parse the routePath to handle query parameters if needed
    const [basePath] = routePath.split('?')
    const routePathToMatch = basePath || routePath
    // Find the first route that matches the current path and map dynamic segments
    for (const route of routes) {
      const regex = pathToRegex(route.path)
      const matchResult = regex.exec(routePathToMatch)
      if (matchResult) {
        const paramValues = matchResult.slice(1) // first element is the full match
        const paramNames = (route.path.match(/:([^/]+)/g) || []).map(name => name.substring(1)) // extract param names
        const params: Record<string, string> = {}
        paramNames.forEach((name, index) => {
          params[name] = paramValues[index]
        })
        console.log('>> Matched route:', route.path, 'with params:', params)

        return {
          location: routePath,
          route: route,
          params: params,
        }
      }
    }
    //return routes.find(v => v.path===routePathToMatch)
    return null
  }, [routePath, routes])

  const currentView: Route | null = React.useMemo(() => {
    if (match) {
      return match.route
    }
    // Fallback to the first route if no match is found
    //return routes[0];
    return {
      path: 'not-found',
      element: <NotFoundError />,
    }
  }, [match])

  // const currentRoute = React.useMemo(() => {
  //   return {
  //     location: routePath,
  //     route: match
  //   }
  // }, [routePath, match])

  if (!currentView) {
    return <div className="text-center text-red-500">View not found: {routePath}</div>
  }

  return <RouteContext.Provider value={match}>
    {currentView.element}
  </RouteContext.Provider>
}

export default AppRouter
