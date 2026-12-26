import React from 'react'

/** Whether the route may be left for another one */
type Guard = (to: string) => boolean

let guards: Guard[] = []
// the route goAnyway() opens, past the guards
let forced: string | null = null

/** To be asked by the router before it follows a changed hash */
export const mayNavigate = (to: string) => {
  if (to === forced) {
    forced = null
    return true
  }
  return guards.every((guard) => guard(to))
}

/** Opens `to` without asking the guards, e.g. after the record of the page was deleted (its changes are moot) */
export const goAnyway = (to: string) => {
  forced = to
  window.location.hash = to
}

/**
 * Holds back navigation to routes for which `blocks` returns true, as long as `enabled` (e.g. with unsaved changes).
 * Returns the route that was held back, to ask the user about it; `leave` goes there, `stay` drops it.
 * Reloading and closing the page asks with the browser's own dialog.
 */
export const useNavigationGuard = (enabled: boolean, blocks: (to: string) => boolean) => {
  const [blocked, setBlocked] = React.useState<string | null>(null)
  const blocksRef = React.useRef(blocks)
  blocksRef.current = blocks
  const leaving = React.useRef(false)

  React.useEffect(() => {
    if (!enabled) return
    const guard: Guard = (to) => {
      if (leaving.current || !blocksRef.current(to)) return true
      setBlocked(to)
      return false
    }
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      // still needed by older browsers
      e.returnValue = true
    }
    guards.push(guard)
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => {
      guards = guards.filter((g) => g !== guard)
      window.removeEventListener('beforeunload', onBeforeUnload)
    }
  }, [enabled])

  const leave = () => {
    if (blocked === null) return
    leaving.current = true
    window.location.hash = blocked
  }

  return { blocked, leave, stay: () => setBlocked(null) }
}
