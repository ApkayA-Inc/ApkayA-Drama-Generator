/**
 * i18n instance (module-level singleton).
 * - Lives in its own module, not in the plugin: code outside setup (useAgent,
 *   useMigrateState) imports { i18n } and calls i18n.global.t directly.
 * - ssr:false, so reading localStorage at module level is safe; the UI language
 *   is persisted under huobao:locale.
 * - legacy:false must be explicit, or global.locale is not a ref and cannot switch at runtime.
 */
import { createI18n } from 'vue-i18n'
import zh from '../locales/zh.json'
import en from '../locales/en.json'
import ja from '../locales/ja.json'
import ko from '../locales/ko.json'

export const LOCALE_STORAGE_KEY = 'huobao:locale'

export type UiLocale = 'zh' | 'en' | 'ja' | 'ko'

export const UI_LOCALES: Array<{ value: UiLocale; label: string }> = [
  { value: 'zh', label: '中文' },
  { value: 'en', label: 'English' },
  { value: 'ja', label: '日本語' },
  { value: 'ko', label: '한국어' },
]

export function readStoredLocale(): UiLocale {
  try {
    const v = localStorage.getItem(LOCALE_STORAGE_KEY)
    if (v && UI_LOCALES.some(l => l.value === v)) return v as UiLocale
  } catch { /* fall back to the default if localStorage is unavailable */ }
  return 'en'
}

export function persistLocale(locale: UiLocale) {
  try {
    localStorage.setItem(LOCALE_STORAGE_KEY, locale)
  } catch { /* ignore persistence failures */ }
}

export const i18n = createI18n({
  legacy: false,
  locale: readStoredLocale(),
  fallbackLocale: 'en',
  messages: { zh, en, ja, ko },
  missingWarn: false,
  fallbackWarn: false,
})

/** Switch and persist the UI language (used by LocaleSwitcher and init) */
export function setUiLocale(locale: UiLocale) {
  i18n.global.locale.value = locale
  persistLocale(locale)
}
