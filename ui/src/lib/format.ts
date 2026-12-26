// Formatting for the UI (de-AT) and day keys (YYYY-MM-DD, local dates as the API stores them)

const dateFmt = new Intl.DateTimeFormat('de-AT', { day: '2-digit', month: '2-digit', year: 'numeric' })
const timeFmt = new Intl.DateTimeFormat('de-AT', { hour: '2-digit', minute: '2-digit' })
const shortDayFmt = new Intl.DateTimeFormat('de-AT', { weekday: 'short', day: '2-digit', month: '2-digit' })
const todayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Vienna' })

/** A date (`2026-11-18`) as local midnight, a timestamp (`…T09:30:00Z`) as is; null if empty or invalid */
export function parseDate(v: string | null | undefined) {
  if (!v) return null
  const d = /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T00:00:00`) : new Date(v)
  return Number.isNaN(d.getTime()) ? null : d
}

/** 18.11.2026 */
export const fmtDate = (v: string | null | undefined) => {
  const d = parseDate(v)
  return d ? dateFmt.format(d) : ''
}

/** 18.11.2026 09:30 */
export const fmtDateTime = (v: string | null | undefined) => {
  const d = parseDate(v)
  return d ? `${dateFmt.format(d)} ${timeFmt.format(d)}` : ''
}

/** Mi., 18.11. */
export const fmtShortDay = (v: string) => {
  const d = parseDate(v)
  return d ? shortDayFmt.format(d) : v
}

const longDayFmt = new Intl.DateTimeFormat('de-AT', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })

/** 09:30 */
export const fmtTime = (v: string | null | undefined) => {
  const d = parseDate(v)
  return d ? timeFmt.format(d) : ''
}

/** Mittwoch, 18. November 2026 */
export const fmtLongDay = (v: string | null | undefined) => {
  const d = parseDate(v)
  return d ? longDayFmt.format(d) : ''
}

/** 1,4 MB */
export function fmtSize(n: number) {
  if (n < 1024) return `${n} B`
  const units = ['KB', 'MB', 'GB']
  let v = n / 1024
  let i = 0
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return `${v.toLocaleString('de-AT', { maximumFractionDigits: v < 10 ? 1 : 0 })} ${units[i]}`
}

/** "1 Eintrag" / "3 Einträge" */
export const count = (n: number, one: string, many: string) => `${n.toLocaleString('de-AT')} ${n === 1 ? one : many}`

/** Street, zip city of a record (fields with an optional prefix, e.g. `object_`) */
export function address(r: object, prefix = '') {
  const get = (k: string) => (r as Record<string, unknown>)[`${prefix}${k}`] as string | null | undefined
  return [get('street'), [get('zip'), get('city')].filter(Boolean).join(' ')].filter(Boolean).join(', ')
}

/** "Von – Bis" of two dates, with … for an open end; empty if both are empty */
export function period(from: string | null | undefined, to: string | null | undefined) {
  const a = fmtDate(from)
  const b = fmtDate(to)
  return a || b ? `${a || '…'} – ${b || '…'}` : ''
}

const pad = (n: number) => String(n).padStart(2, '0')
const dayKeyOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

/** The local day (YYYY-MM-DD) of a date or timestamp; '' if empty */
export const dayOf = (v: string | null | undefined) => {
  const d = parseDate(v)
  return d ? dayKeyOf(d) : ''
}

const localInputOf = (d: Date) => `${dayKeyOf(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`

/** A timestamp as the value of a datetime-local input (`2026-11-18T09:30`, local time); '' if empty */
export const toLocalInput = (v: string | null | undefined) => {
  const d = parseDate(v)
  return d ? localInputOf(d) : ''
}

/** Now as the value of a datetime-local input */
export const nowLocal = () => localInputOf(new Date())

/** Today in Vienna as YYYY-MM-DD */
export const todayKey = () => todayFmt.format(new Date())

export const addDays = (key: string, n: number) => {
  const d = parseDate(key)!
  d.setDate(d.getDate() + n)
  return dayKeyOf(d)
}

export const isWeekend = (key: string) => [0, 6].includes(parseDate(key)!.getDay())

/** Working days (Mon–Fri, public holidays not considered) from `start` to `end` inclusive, optionally only in `year` */
export function workdays(start: string, end: string, year?: string) {
  let n = 0
  for (let d = start; d <= end; d = addDays(d, 1)) {
    if (!isWeekend(d) && (!year || d.startsWith(year))) n++
  }
  return n
}

/** OpenStreetMap link: at the coordinates, else a search for the address */
export function mapUrl(r: { lat?: number | null; lng?: number | null; country?: string | null }) {
  if (r.lat != null && r.lng != null) return `https://www.openstreetmap.org/?mlat=${r.lat}&mlon=${r.lng}#map=17/${r.lat}/${r.lng}`
  const query = [address(r), r.country].filter(Boolean).join(', ')
  return `https://www.openstreetmap.org/search?query=${encodeURIComponent(query)}`
}
