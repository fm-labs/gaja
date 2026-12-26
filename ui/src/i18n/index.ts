// The UI language: the messages of `en` (the source; every other language has the same keys), the locale chosen in the
// header (kept in localStorage), else the browser's, else English. Changing it reloads the page, so texts built once
// (column definitions, labels) are built anew. Numbers and dates use the browser's region of that language (de-AT…).
import React from 'react'

import { load, save } from '@/lib/storage'
import { de } from './de'
import { en, type Messages } from './en'

export const LOCALES = { en: 'English', de: 'Deutsch' } as const
export type Locale = keyof typeof LOCALES
export type MessageKey = keyof Messages
/** A message, or one with a singular and plural form (by `count`) */
export type Message = string | { one: string; other: string }
export type Params = Record<string, string | number>

const MESSAGES: Record<Locale, Messages> = { en, de }
/** The region used for numbers and dates when the browser names none of the language */
const DEFAULT_REGION: Record<Locale, string> = { en: 'en-GB', de: 'de-AT' }

const isLocale = (v: string | null | undefined): v is Locale => !!v && v in LOCALES
const browserLanguages = () => (typeof navigator === 'undefined' ? [] : (navigator.languages ?? [navigator.language]))

function detect(): Locale {
  // outside a browser (tests): no saved choice
  const saved = typeof window === 'undefined' ? null : load('locale')
  if (isLocale(saved)) return saved
  for (const lang of browserLanguages()) {
    const base = lang.slice(0, 2).toLowerCase()
    if (isLocale(base)) return base
  }
  return 'en'
}

/** The browser's region of `locale` (`de-DE` for a German browser), else its default */
const regionOf = (locale: Locale) => browserLanguages().find((l) => l.toLowerCase().startsWith(`${locale}-`)) ?? DEFAULT_REGION[locale]

let current: Locale = 'en'
let region = DEFAULT_REGION.en
let plurals = new Intl.PluralRules(region)
let numbers = new Intl.NumberFormat(region)

/** Use `locale` (and `intl`, the region for numbers and dates) from now on, without saving it; tests use it too */
export function applyLocale(locale: Locale, intl = regionOf(locale)) {
  current = locale
  region = intl
  plurals = new Intl.PluralRules(intl)
  numbers = new Intl.NumberFormat(intl)
  if (typeof document !== 'undefined') document.documentElement.lang = locale
}

applyLocale(detect())

/** The UI language */
export const locale = () => current

/** The locale for Intl formatting (numbers, dates, sorting), e.g. `de-AT` */
export const intlLocale = () => region

/** Save the chosen language and reload the page in it */
export function changeLocale(next: Locale) {
  if (next === current) return
  save('locale', next)
  window.location.reload()
}

/** 1.234 / 1,234 */
export const fmtNumber = (n: number) => numbers.format(n)

function resolve(key: MessageKey, params?: Params) {
  const msg: Message = MESSAGES[current][key] ?? en[key] ?? key
  if (typeof msg === 'string') return msg
  const n = Number(params?.count ?? 0)
  return plurals.select(n) === 'one' ? msg.one : msg.other
}

const PLACEHOLDER = /\{(\w+)\}/g

const show = (v: string | number) => (typeof v === 'number' ? fmtNumber(v) : v)

/** The message of `key` in the UI language, `{name}` replaced by `params.name` (numbers formatted); plural by `count` */
export function t(key: MessageKey, params?: Params) {
  const msg = resolve(key, params)
  return params ? msg.replace(PLACEHOLDER, (m, name: string) => (name in params ? show(params[name]) : m)) : msg
}

/** Like t, but a parameter may be an element (a link, <code>…): for messages with markup inside */
export function tx(key: MessageKey, params: Record<string, React.ReactNode>): React.ReactNode {
  const parts = resolve(key, params as Params).split(PLACEHOLDER)
  // split with a capture group: odd parts are the placeholder names
  return React.createElement(
    React.Fragment,
    null,
    ...parts.map((part, i) => {
      if (i % 2 === 0) return part
      const v = params[part]
      return React.createElement(React.Fragment, { key: i }, typeof v === 'number' ? fmtNumber(v) : v)
    }),
  )
}
